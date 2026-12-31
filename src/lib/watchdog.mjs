import { execFileSync, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { boundedLog, rotateLog } from './bounded-log.mjs';
import { join } from 'node:path';
import { appendBudget, appendJournal, findRun, setRunMode, stamp, writeAttention } from './runs.mjs';
import { claimDriver, releaseDriver, touchDriver } from './driver.mjs';
import { classifyTree, recordTree, resumeAdvice } from './reconcile.mjs';
import { releaseLock, takeLock, touchLock } from './lock.mjs';
import { describeStop, madeProgress } from './stopreason.mjs';
import { appendEvent, readEvents } from './events.mjs';
import { acquireRunControlFence, releaseRunControlFence } from './run-control.mjs';
import { createStreamProjector } from './agent-stream.mjs';

/**
 * Pull usage figures out of an agent's own output when it prints them.
 *
 * Agent CLIs report usage in many shapes and some report none at all, so this
 * is opportunistic: whatever it finds enriches the ledger, and whatever it
 * misses simply leaves cost unknown. The time and iteration ceilings never
 * depend on it, which is what keeps them trustworthy.
 */
export function parseUsage(text) {
  const source = String(text ?? '');
  const tokenMatch =
    /(?:total\s+)?tokens?[^0-9]{0,20}([\d,]+)/i.exec(source) ??
    /([\d,]+)\s+total\s+tokens/i.exec(source);
  const costMatch =
    /(?:total\s+)?cost[^0-9$]{0,20}\$?\s?([\d.]+)/i.exec(source) ?? /\$\s?([\d.]+)\s*(?:usd)?\b/i.exec(source);
  const tokens = tokenMatch ? Number(tokenMatch[1].replace(/,/g, '')) : null;
  const costUsd = costMatch ? Number(costMatch[1]) : null;
  return {
    tokens: Number.isFinite(tokens) && tokens > 0 ? tokens : null,
    costUsd: Number.isFinite(costUsd) && costUsd > 0 ? costUsd : null,
  };
}

const LIMIT_PATTERN =
  /(usage limit|rate limit|limit reached|quota exceeded|out of (?:usage|quota|credits)|too many requests|resets? (?:at )?\d)/i;

const FORBIDDEN_ARGS = [
  '--dangerously-skip-permissions',
  '--dangerously-bypass-approvals-and-sandbox',
  '--allow-dangerously-skip-permissions',
  '--dangerously-bypass-hook-trust',
  'bypassPermissions',
  '--allow-all',
  '--yolo',
  'danger-full-access',
];

const SHELL_WRAPPERS = ['sh', 'bash', 'zsh', 'fish', 'env', 'eval', 'nohup', 'xargs'];

/**
 * Parse a reset moment out of a limit message.
 *
 * Accepts "resets 3pm", "resets at 15:30", "resets 3:30 pm". A time already in
 * the past is tomorrow. Returns epoch milliseconds, or null when nothing
 * parseable is present — callers must then fall back to a fixed backoff rather
 * than guess.
 */
export function parseResetAt(text, now = new Date()) {
  const match = /resets?\s*(?:at\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text ?? '');
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.toLowerCase();
  if (hour > 23 || minute > 59) return null;
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);
  if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
  return target.getTime();
}

export function assertSafeCommand(command) {
  if (!Array.isArray(command) || command.length === 0) {
    throw new Error('an explicit agent command is required after "--"');
  }
  const program = command[0].split('/').pop();
  if (SHELL_WRAPPERS.includes(program)) {
    throw new Error(
      `refusing to run through ${program}: pass the agent program and its arguments directly`,
    );
  }
  for (const arg of command) {
    if (FORBIDDEN_ARGS.some((bad) => arg.includes(bad))) {
      throw new Error(
        `refusing an unattended permission bypass (${arg}). Configure a scoped allowlist in your agent tool instead.`,
      );
    }
  }
}

export function completionPromise(dir) {
  return `${dir}/completion.json`;
}

/**
 * Rewrite the owner's command for a warm resume of a known session.
 *
 * Cold starts throw away everything the tool kept for free — Claude and Codex
 * both resume a session by id, and the id arrives in the stream the supervisor
 * already parses. Only commands whose shape is recognised are rewritten; an
 * unknown agent keeps the owner's exact command and the cold-start prompt.
 */
/**
 * A session id is agent-controlled input: it arrives on the child's stdout,
 * which any prompt-injected or hostile agent can write. It becomes argv, so it
 * is constrained to the shape a real session id has and can never begin with
 * `-`. Without this, `{"session_id":"--dangerously-skip-permissions"}` on
 * stdout puts that flag into the next relaunch.
 */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

export function resumeCommand(command, sessionId) {
  if (!sessionId || !SESSION_ID.test(sessionId)) return null;
  if (!Array.isArray(command) || command.length === 0) return null;
  const program = command[0].split('/').pop();
  if (program === 'claude') {
    if (command.includes('--resume')) return null;
    return [...command, '--resume', sessionId];
  }
  if (program === 'codex' && command[1] === 'exec') {
    if (command.includes('resume')) return null;
    return [command[0], 'exec', 'resume', sessionId, ...command.slice(2)];
  }
  return null;
}

export function resumePrompt(paths, run, home = '.plumbline', verdict = null) {
  return [
    `Resume run ${run.runId}.`,
    `Read ${home}/runs/${run.runId}/checkpoint.md, then re-read the rule surface`,
    `in ${home}/core/ and ${home}/project/ from disk — assume nothing from an`,
    'earlier session. Verify the working tree matches the checkpoint (git status,',
    'branches) and reconcile safely before continuing; if anything looks like the',
    "owner's own uncommitted work, stop and record an attention entry instead of",
    'touching it. Then continue from the "Resume here" section, keeping',
    'checkpoint.md, journal.md, and budget.jsonl current as you go.',
    'When the backlog is genuinely empty and the verification gates pass, signal',
    `completion by writing ${completionPromise(`${home}/runs/${run.runId}`)} containing`,
    'what was finished and the gate evidence — the supervisor keeps relaunching',
    'until that file exists, so an unsignalled run is treated as unfinished work.',
    // The supervisor already classified the tree, so the agent is handed the
    // answer rather than being asked to work it out cold. Getting this wrong
    // destroys uncommitted work, and it happens when nobody is watching.
    ...(verdict ? ['', `WORKING TREE (${verdict.state}): ${resumeAdvice(verdict)}`] : []),
  ].join(' ');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Supervise a run for as long as it takes — hours or days.
 *
 * The loop is built around one observation: across a multi-day run, hitting a
 * usage limit is *normal operation*, not a fault. So limit waits are unbounded
 * and cost nothing but time, while genuine faults are bounded and escalate.
 * The run ends only for a reason worth waking the owner for: durable
 * completion, an A2, a spent budget, the horizon, or repeated unexplained
 * failure.
 *
 * The agent process is disposable. Everything that matters is on disk between
 * attempts, so each relaunch is a cold start that re-reads the rules and the
 * checkpoint.
 */
export async function watch(
  paths,
  config,
  runId,
  command,
  {
    resetMarginMs = 5 * 60 * 1000,
    defaultBackoffMs = 60 * 60 * 1000,
    jitterMaxMs = 4 * 60 * 1000,
    // Floor so a misparsed reset time cannot turn into a hot retry loop.
    // Tests lower it; production never should.
    minWaitMs = 30 * 1000,
    crashBackoffMs = 30 * 1000,
    pausePollMs = 1000,
    maxDays = config.autonomy?.maxDays ?? 3,
    maxConsecutiveFailures = config.autonomy?.maxConsecutiveFailures ?? 5,
    takeoverLock = false,
    log = (line) => process.stdout.write(`${line}\n`),
    // The agent's own output is the owner's window into an attended watch.
    // Swallowing it into agent-output.log alone was the single biggest break
    // with the native experience: the terminal showed supervisor lines and
    // nothing of the agent's thinking, tools, or text.
    mirror = true,
    mirrorStream = process.stdout,
    now = () => new Date(),
    random = Math.random,
  } = {},
) {
  assertSafeCommand(command);
  const first = findRun(paths, runId);
  if (first.state === 'complete') {
    log('run already recorded durable completion; nothing to do');
    return 0;
  }
  if (first.attention.some((entry) => entry.level === 'A2')) {
    throw waitingForOwner('run is stopped for owner attention (A2). Resolve ATTENTION.md before relaunching.');
  }
  // Attempts and hours are counted per launch, so starting again would step
  // over the ceiling the owner was just asked about. The open question is the
  // durable record that it was reached.
  const ceiling = first.attention.find(isCeilingEntry);
  if (ceiling) {
    throw waitingForOwner(`run is waiting for the owner: ${ceiling.question} Answer it ("plumb inbox" shows the id), then relaunch.`);
  }

  // Take the lock before anything else: a second supervisor that gets as far as
  // launching has already done damage the lock exists to prevent.
  takeLock(first.dir, { command, takeover: takeoverLock });
  // The lock stops a second `plumb watch`. The lease stops a second *engine* —
  // a native goal runner or persistence mode that cannot see our lock any more
  // than we can see its own. Claimed after the lock so the local contention is
  // resolved first, and released on the same path.
  try {
    claimDriver(first.dir, { engine: 'plumb-watch', session: String(process.pid), takeover: takeoverLock });
  } catch (error) {
    releaseLock(first.dir);
    throw error;
  }
  // Supervision is what makes a run unattended, so this is where M2 becomes
  // true rather than at `run new`, where it was only ever a guess. A run the
  // owner already declared M1 or M2 keeps what they chose; only the attended
  // default is promoted.
  if (first.mode === 'M0') {
    const previous = setRunMode(first.dir, 'M2');
    if (previous) log(`run mode ${previous} -> M2 (supervised by this watchdog)`);
  }
  const signalHandlers = new Map();
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    process.off('exit', release);
    for (const [signal, handler] of signalHandlers) process.off(signal, handler);
    releaseDriver(first.dir, { engine: 'plumb-watch' });
    releaseLock(first.dir);
  };
  process.once('exit', release);
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const handler = () => {
      release();
      process.exit(signal === 'SIGINT' ? 130 : 143);
    };
    signalHandlers.set(signal, handler);
    process.once(signal, handler);
  }

  try {
    const outFile = join(first.dir, 'agent-output.log');
    const logFile = join(first.dir, 'watchdog.log');
    const writeWatchLog = boundedLog(logFile);
    const record = (line) => {
      const entry = `${stamp(now())} ${line}`;
      writeWatchLog(Buffer.from(`${entry}\n`));
      log(entry);
    };

    const startedAt = now().getTime();
    const deadline = startedAt + maxDays * 24 * 60 * 60 * 1000;
    const singleShot = config.watchdog === 'off';
    if (singleShot) {
      record('watchdog is off in plumbline.config.json — running once, no auto-resume');
    } else {
      record(`supervising up to ${maxDays} day(s); usage limits are waited out, not counted`);
    }

    let attempt = 0;
    let consecutiveFailures = 0;
    let resumes = 0;
    let pauseRecorded = false;
    // Warm resume: the native session id the stream reported, and how many
    // consecutive warm relaunches failed. Two failed warm resumes fall back to
    // a cold start — a poisoned session must not be resumed forever.
    let sessionId = null;
    let warmFailures = 0;

    const stopAtBoundary = (run, atMs, { afterAttempt = false, controlFence = null } = {}) => {
      if (run.state === 'complete') {
        record(afterAttempt ? 'run recorded durable completion' : 'run recorded durable completion before launch');
        heartbeat(run.dir, { state: 'complete', attempt, resumes, updated: stamp(new Date(atMs)) });
        return 0;
      }
      const stopper = run.attention.find((entry) => entry.level === 'A2');
      if (stopper) {
        record(`stopping: A2 raised — ${stopper.question}`);
        heartbeat(run.dir, { state: 'stopped', attempt, resumes, updated: stamp(new Date(atMs)) });
        return 2;
      }
      if (atMs >= deadline) {
        record(`reached the ${maxDays}-day horizon; stopping with the checkpoint current`);
        appendJournal(run.dir, `watchdog: ${maxDays}-day horizon reached`);
        writeAttention(
          run.dir,
          {
            level: 'A1',
            question: `Run ${runId} reached its ${maxDays}-day horizon — extend it?`,
            why: 'The supervisor stops at the configured horizon so an unattended run cannot drift forever.',
            recommendation: 'Review the checkpoint, then answer this and relaunch, or close the run out.',
            needed: 'Extend the horizon, or call the run finished.',
            ...CEILING_ENTRY,
            parked: 'This run.',
            continuing: 'Nothing in this supervisor.',
          },
          { controlFence },
        );
        heartbeat(run.dir, { state: 'stopped', attempt, resumes, updated: stamp(new Date(atMs)) });
        return 2;
      }

      const elapsedHours = (atMs - startedAt) / (60 * 60 * 1000);
      const maxHours = config.budgets?.maxHours ?? 0;
      const maxIterations = config.budgets?.maxIterations ?? 0;
      const spent = run.budget?.spentUsd ?? 0;
      const maxCost = config.budgets?.maxCostUsd ?? 0;
      const hit =
        maxHours > 0 && elapsedHours >= maxHours
          ? { what: `time ceiling (${maxHours}h)`, detail: `${elapsedHours.toFixed(1)}h elapsed` }
          : maxIterations > 0 && attempt >= maxIterations
            ? { what: `iteration ceiling (${maxIterations})`, detail: `${attempt} attempts` }
            : maxCost > 0 && spent >= maxCost
              ? { what: `cost ceiling ($${maxCost})`, detail: `$${spent} recorded` }
              : null;
      if (!hit) return null;

      record(`${hit.what} reached — ${hit.detail}; stopping`);
      appendJournal(run.dir, `watchdog: ${hit.what} reached (${hit.detail})`);
      writeAttention(
        run.dir,
        {
          level: 'A1',
          question: `Run ${runId} reached its ${hit.what} — raise it or call the run finished?`,
          why: `The run stopped at a ceiling you set (${hit.detail}), not at a failure.`,
          recommendation: 'Review the checkpoint, then raise the ceiling in plumbline.config.json, answer this, and relaunch. Or close the run out.',
          needed: 'A new ceiling, or a decision to stop.',
          ...CEILING_ENTRY,
          parked: 'This run.',
          continuing: 'Nothing in this supervisor.',
        },
        { controlFence },
      );
      heartbeat(run.dir, { state: 'stopped', attempt, resumes, updated: stamp(new Date(atMs)) });
      return 2;
    };

    for (;;) {
      const boundaryAt = now().getTime();
      const run = findRun(paths, runId);
      touchLock(run.dir);
      // The lease expires on its own if this stops, which is how another engine
      // learns the driver is gone without needing to inspect our process.
      touchDriver(run.dir);
      const boundaryCode = stopAtBoundary(run, boundaryAt);
      if (boundaryCode !== null) return boundaryCode;
      if (run.paused) {
        if (!pauseRecorded) record('paused by owner; waiting without consuming an attempt');
        pauseRecorded = true;
        heartbeat(run.dir, {
          state: 'paused',
          attempt,
          resumes,
          startedAt: stamp(new Date(startedAt)),
          horizon: stamp(new Date(deadline)),
          updated: stamp(now()),
        });
        await sleep(Math.max(1, pausePollMs));
        continue;
      }
      if (pauseRecorded) record('owner resumed the run');
      pauseRecorded = false;
      const nextAttempt = attempt + 1;
      heartbeat(run.dir, {
        state: 'running',
        attempt: nextAttempt,
        resumes,
        startedAt: stamp(new Date(startedAt)),
        horizon: stamp(new Date(deadline)),
        updated: stamp(now()),
      });

      // Classify before launching, never after: an agent that has already started
      // writing cannot be told the tree was not its own.
      const verdict = classifyTree(paths.root, run.dir);
      if (verdict.state === 'foreign') {
        record(`working tree holds changes this run cannot account for (${verdict.paths.length} path(s))`);
        appendJournal(run.dir, `watchdog: foreign working tree — ${verdict.reason}`);
      }

      const attemptStarted = now().getTime();
      const before = snapshot(paths, run);
      let prelaunchCode = null;
      let prelaunchPaused = null;
      let prelaunchContended = false;
      let controlFenceHeld = null;
      let didSpawn = false;
      const warmCommand = warmFailures < 2 ? resumeCommand(command, sessionId) : null;
      const effectiveCommand = warmCommand ?? command;
      // The refusal list is a promise about what runs unattended, so it is
      // checked against the command actually spawned — not only the one the
      // owner typed. A rewritten command carries agent-supplied bytes.
      if (warmCommand) assertSafeCommand(effectiveCommand);
      const launchResult = launch(
        effectiveCommand,
        resumePrompt(paths, run, '.plumbline', verdict),
        // The repository root, never the run directory. Spawning inside
        // `.plumbline/runs/<id>/` gave every supervised agent a working directory
        // with no source in it, so it could not read the code, run the gates, or
        // commit anything — unattended operation could not work at all, and the
        // symptom was an agent that looked busy and changed nothing.
        paths.root,
        outFile,
        {
          silenceMs: (config.autonomy?.silenceMinutes ?? 30) * 60_000,
          mirror: mirror ? mirrorStream : null,
          beforeSpawn: () => {
            // `now()` may itself yield to an injected test or host callback, so
            // read the durable control state after sampling the clock and in the
            // same synchronous stack frame as `spawn()`.
            const prelaunchAt = now().getTime();
            const controlFence = acquireRunControlFence(run.dir, { actor: 'watchdog' });
            if (!controlFence) {
              prelaunchContended = true;
              return false;
            }
            controlFenceHeld = controlFence;
            const latest = findRun(paths, runId);
            prelaunchCode = stopAtBoundary(latest, prelaunchAt, { controlFence });
            if (prelaunchCode !== null) return false;
            if (latest.paused) {
              prelaunchPaused = latest;
              return false;
            }
            return true;
          },
          afterSpawn: () => {
            if (!controlFenceHeld) return;
            releaseRunControlFence(run.dir, controlFenceHeld);
            controlFenceHeld = null;
          },
          onSpawn: () => {
            attempt = nextAttempt;
            didSpawn = true;
          },
        },
      );
      if (didSpawn) {
        record(`attempt ${attempt}${warmCommand ? ' (warm resume)' : ''}: ${effectiveCommand.join(' ')}`);
        // The supervisor recorded no events at all, so an unattended run
        // produced a heartbeat file and a log and nothing else — `plumb hud`
        // and the observatory were blank for precisely the runs nobody is
        // watching. Boundaries only, per 35-activity.md: a spawn, what the
        // attempt cost, and how it ended.
        note(run.dir, { verb: 'spawn', actor: 'supervisor', object: `attempt ${attempt}`, detail: command[0] });
      }
      const result = await launchResult;
      if (result.aborted) {
        if (prelaunchCode !== null) return prelaunchCode;
        if (prelaunchContended) {
          await sleep(Math.max(1, pausePollMs));
          continue;
        }
        if (!prelaunchPaused) throw new Error('agent launch aborted without a durable control reason');
        if (!pauseRecorded) record('paused by owner; waiting without consuming an attempt');
        pauseRecorded = true;
        heartbeat(prelaunchPaused.dir, {
          state: 'paused',
          attempt,
          resumes,
          startedAt: stamp(new Date(startedAt)),
          horizon: stamp(new Date(deadline)),
          updated: stamp(now()),
        });
        await sleep(Math.max(1, pausePollMs));
        continue;
      }
      const attemptMs = now().getTime() - attemptStarted;
      // The stream is the only place the native session id appears; keep the
      // latest one so the next relaunch can resume warm. A fresh id also
      // clears the warm-failure count — it names a different session.
      if (result.stream?.sessionId && result.stream.sessionId !== sessionId) {
        // A new id is a new session, but it is NOT evidence of progress: an
        // agent that reports a fresh id every relaunch would otherwise reset
        // the counter forever and never fall back to a cold start.
        sessionId = result.stream.sessionId;
      }
      // What this attempt is leaving behind, so the next cold start has a fact
      // instead of a guess.
      recordTree(paths.root, run.dir);

      // Record every attempt, even one that produced no usage figures. The
      // ledger is what makes the ceilings real: without a line per attempt the
      // wind-down threshold and the cost ceiling are decoration.
      //
      // When the agent emitted a stream we understood, it outranks the text
      // heuristics entirely. Those heuristics read the last 8000 characters,
      // which on a structured stream reports `input_tokens` as if it were a
      // total and fires on a tool result that merely quotes "rate limit". They
      // remain the answer for a plain-text agent, and only for one.
      const usage = result.stream ? result.stream.usage : parseUsage(result.tail);
      // The structured stream outranks the text heuristic, but does not silence
      // it: an agent can announce a limit as plain text on stderr while its
      // stdout stream stays well-formed, and treating that as an ordinary crash
      // would burn the five-failure breaker on a quota that only needed waiting
      // out — the exact outcome the watchdog exists to prevent.
      const hitLimit = result.stream?.limit.hit || LIMIT_PATTERN.test(result.tail);
      appendBudget(run.dir, {
        unit: `attempt ${attempt}`,
        outcome: result.code === 0 ? 'clean' : hitLimit ? 'usage-limit' : 'failed',
        ms: attemptMs,
        tokens: usage.tokens,
        costUsd: usage.costUsd,
        costRecorded: usage.costUsd !== null,
      });

      note(run.dir, {
        verb: 'spend',
        actor: 'supervisor',
        object: `attempt ${attempt}`,
        detail: result.hung ? 'hung' : hitLimit ? 'usage limit' : `exit ${result.code}`,
        tokens: usage.tokens,
        costUsd: usage.costUsd,
        ms: attemptMs,
      });

      const afterBoundaryAt = now().getTime();
      const after = findRun(paths, runId);

      // Completion, attention, and ceilings come from disk, not from an exit
      // code: what the attempt recorded outranks how its process happened to end.
      const afterBoundaryCode = stopAtBoundary(after, afterBoundaryAt, { afterAttempt: true });
      if (afterBoundaryCode !== null) {
        if (afterBoundaryCode === 0) appendJournal(after.dir, 'watchdog: run complete');
        note(after.dir, {
          verb: afterBoundaryCode === 0 ? 'done' : 'attention',
          actor: 'supervisor',
          object: runId,
          detail: afterBoundaryCode === 0 ? 'run complete' : 'stopped for the owner',
        });
        return afterBoundaryCode;
      }

      if (result.hung) {
        // Killed for silence, not for failing: it counts toward the breaker
        // because a run that keeps hanging is not going to finish.
        if (warmCommand) warmFailures += 1;
        consecutiveFailures += 1;
        record(describeStop('hung', `no output for ${config.autonomy?.silenceMinutes ?? 30}m`));
        appendJournal(after.dir, `watchdog: ${describeStop('hung')}`);
        if (consecutiveFailures >= maxConsecutiveFailures) {
          release();
          stopRun(after, runId, 'hung', consecutiveFailures);
          heartbeat(after.dir, { state: 'stopped', reason: 'hung', attempt, resumes, updated: stamp(now()) });
          return 3;
        }
        await sleep(crashBackoffMs);
      } else if (result.code === 0) {
        consecutiveFailures = 0;
        if (singleShot) {
          record('agent exited cleanly');
          appendJournal(after.dir, 'watchdog: agent exited cleanly');
          return 0;
        }
        // An agent that finishes everything but forgets the completion signal
        // would otherwise be relaunched forever. An empty backlog with nothing in
        // flight is treated as done, and recorded as inferred rather than
        // claimed, so the evidence stays honest about where it came from.
        const p = after.progress;
        if (p.notStarted === 0 && p.inflight === 0 && p.done > 0) {
          record('checkpoint backlog is empty and nothing is in flight; recording completion');
          writeFileSync(
            join(after.dir, 'completion.json'),
            `${JSON.stringify(
              {
                completedAt: stamp(now()),
                inferred: true,
                reason: 'clean exit with an empty checkpoint backlog and nothing in flight',
                unitsDone: p.done,
                note: 'The agent did not write a completion signal; the supervisor inferred this from the checkpoint.',
              },
              null,
              2,
            )}\n`,
          );
          appendJournal(after.dir, 'watchdog: completion inferred from an empty backlog');
          heartbeat(after.dir, { state: 'complete', attempt, resumes, updated: stamp(now()) });
          return 0;
        }
        // Only meaningful once we know work remains: an attempt that emptied the
        // backlog made the most progress there is. A tool that exits zero having
        // done nothing would otherwise loop forever at full price — the breaker
        // counted only non-zero exits, so the most expensive failure mode was the
        // one it could not see.
        if (!madeProgress(before, snapshot(paths, after))) {
          // The most expensive failure mode: exits zero, changes nothing, costs
          // full price. A warm resume that does this is exactly what the cold
          // fallback exists for — a poisoned session must not be resumed
          // forever just because its process keeps exiting cleanly.
          if (warmCommand) warmFailures += 1;
          consecutiveFailures += 1;
          record(describeStop('no-progress', `attempt ${attempt} changed nothing`));
          appendJournal(after.dir, `watchdog: ${describeStop('no-progress')}`);
          if (consecutiveFailures >= maxConsecutiveFailures) {
            release();
            stopRun(after, runId, 'no-progress', consecutiveFailures);
            heartbeat(after.dir, { state: 'stopped', reason: 'no-progress', attempt, resumes, updated: stamp(now()) });
            return 3;
          }
          await sleep(minWaitMs);
        } else {
          // Real progress on this attempt: the session is healthy, so warm
          // resume is trustworthy again.
          warmFailures = 0;
          record('agent exited cleanly with work outstanding; continuing from the checkpoint');
          await sleep(minWaitMs);
        }
      } else if (hitLimit) {
        if (singleShot) {
          record('usage limit hit and the watchdog is off; stopping');
          return 2;
        }
        consecutiveFailures = 0;
        // A limit is the quota's fault, not the session's: resume it warm.
        warmFailures = 0;
        resumes += 1;
        // An ISO-8601 reset is what a structured stream carries, and
        // parseResetAt understands only a wall clock, so it returned null for
        // every one of them and the run took a flat hour of backoff instead.
        const resetAt = result.stream?.limit.resetAtMs ?? parseResetAt(result.tail, now());
        let waitMs = resetAt ? resetAt - now().getTime() + resetMarginMs : defaultBackoffMs;
        if (!resetAt) {
          record(`no reset time in the output; backing off ${Math.round(defaultBackoffMs / 60000)}m`);
        }
        waitMs = Math.max(minWaitMs, waitMs) + Math.floor(random() * jitterMaxMs);
        record(`usage limit hit; waiting ${Math.round(waitMs / 60000)}m (resume ${resumes})`);
        appendJournal(after.dir, `watchdog: usage limit, waiting ${Math.round(waitMs / 60000)}m`);
        heartbeat(after.dir, {
          state: 'waiting-for-quota',
          attempt,
          resumes,
          resumeAt: stamp(new Date(now().getTime() + waitMs)),
          updated: stamp(now()),
        });
        await sleep(waitMs);
      } else {
        if (warmCommand) warmFailures += 1;
        consecutiveFailures += 1;
        if (singleShot) {
          record(`agent exited ${result.code} and the watchdog is off; stopping`);
          return 3;
        }
        if (consecutiveFailures >= maxConsecutiveFailures) {
          release();
          record(`stopping after ${consecutiveFailures} consecutive failures (exit ${result.code})`);
          writeAttention(after.dir, {
            level: 'A2',
            question: `Run ${runId} failed ${consecutiveFailures} times in a row — what should change?`,
            why: 'Repeating an unexplained failure unattended turns one bad hour into a bad night.',
            recommendation: 'Read agent-output.log, fix the cause, then relaunch with "plumb watch".',
            needed: 'A decision on the underlying failure.',
            parked: 'This run.',
            continuing: 'Nothing in this supervisor.',
          });
          heartbeat(after.dir, { state: 'stopped', attempt, resumes, updated: stamp(now()) });
          return 3;
        }
        const waitMs = Math.min(crashBackoffMs * 2 ** (consecutiveFailures - 1), 30 * 60 * 1000);
        record(
          `agent exited ${result.code}; retry ${consecutiveFailures}/${maxConsecutiveFailures} in ${Math.round(waitMs / 1000)}s`,
        );
        await sleep(waitMs);
      }

    }
  } finally {
    release();
  }
}

/** Marks the question the supervisor asks when it reaches a limit you set. */
const CEILING_ENTRY = { raisedBy: 'watchdog', raisedVia: 'ceiling' };
const isCeilingEntry = (entry) => entry.raisedBy === CEILING_ENTRY.raisedBy && entry.raisedVia === CEILING_ENTRY.raisedVia;

function waitingForOwner(message) {
  const error = new Error(message);
  error.code = 'PLUMBLINE_WAITING_FOR_OWNER';
  return error;
}

/**
 * What a service manager should hear.
 *
 * It restarts whatever fails, so a run that stopped on purpose must not look
 * like a failure: that restarted it a minute later, past its ceiling, with
 * another question and another notification. Every code `watch` returns is a
 * decision to stop. Only a crash or a lock held elsewhere is worth a retry.
 */
export async function watchAsService(paths, config, runId, command, options = {}) {
  rotateLog(join(findRun(paths, runId).dir, 'service.log'));
  try {
    // Everything it would print is in watchdog.log and agent-output.log already.
    await watch(paths, config, runId, command, { ...options, mirror: false, log: () => {} });
  } catch (error) {
    if (error.code !== 'PLUMBLINE_WAITING_FOR_OWNER') throw error;
  }
  return 0;
}

/** Enough of the run's state to tell whether an attempt changed anything. */
function snapshot(paths, run) {
  let head = null;
  try {
    head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: paths.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    head = null;
  }
  let checkpointMs = 0;
  try {
    checkpointMs = statSync(join(run.dir, 'checkpoint.md')).mtimeMs;
  } catch {
    checkpointMs = 0;
  }
  return { head, checkpointMs, events: readEvents(run.dir).length, done: run.progress?.done ?? 0 };
}

/** Stop for a named reason, with the attention entry the owner will read. */
function stopRun(run, runId, reason, count) {
  writeAttention(run.dir, {
    level: 'A2',
    question: `Run ${runId} stopped — ${describeStop(reason, `${count} in a row`)}. What should change?`,
    why: reason === 'hung'
      ? 'An agent that stops producing output has stopped working, and repeating that unattended turns one bad hour into a bad night.'
      : 'Attempts kept exiting cleanly while changing nothing, which costs full price for no product.',
    recommendation: 'Read agent-output.log for the last attempt, fix the cause, then relaunch with "plumb watch".',
    needed: 'A decision on the underlying cause.',
    parked: 'This run.',
    continuing: 'Nothing in this supervisor.',
  });
}

/** An event is evidence, not a lifeline: never let recording one end a run. */
function note(dir, entry) {
  try {
    appendEvent(dir, entry);
  } catch {
    // Same posture as heartbeat below.
  }
}

function heartbeat(dir, payload) {
  try {
    writeFileSync(join(dir, 'heartbeat.json'), `${JSON.stringify(payload, null, 2)}\n`);
  } catch {
    // A heartbeat is telemetry; never let it end a run.
  }
}

function launch(
  command,
  prompt,
  cwd,
  outFile,
  { silenceMs = 0, mirror = null, beforeSpawn = null, afterSpawn = null, onSpawn = null } = {},
) {
  return new Promise((resolve) => {
    let maySpawn = true;
    try {
      if (beforeSpawn) maySpawn = beforeSpawn();
    } catch (error) {
      afterSpawn?.();
      throw error;
    }
    if (!maySpawn) {
      afterSpawn?.();
      resolve({ aborted: true, code: null, tail: '', hung: false, stream: null });
      return;
    }
    const [program, ...args] = command;
    let child;
    try {
      child = spawn(program, args, {
        cwd,
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: process.env,
      });
      onSpawn?.();
    } finally {
      afterSpawn?.();
    }
    let tailBuffer = '';
    let hung = false;
    // Per-attempt, never module-level: a half-line or a split multibyte
    // character must not survive into the next attempt.
    const projector = createStreamProjector();
    // A process that has stopped producing output has stopped working, whatever
    // its process state says. Without this a hung agent looks alive forever and
    // the run stops progressing with nothing to announce it.
    let silenceTimer = null;
    const resetSilence = () => {
      if (!silenceMs) return;
      if (silenceTimer) clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => {
        hung = true;
        child.kill('SIGTERM');
        setTimeout(() => child.kill('SIGKILL'), 5000).unref?.();
      }, silenceMs);
      silenceTimer.unref?.();
    };
    // Raw bytes to the log and the terminal; only the tail is decoded, and
    // through a decoder that holds a multibyte character split across two
    // chunks instead of corrupting it.
    const tailDecoder = new StringDecoder('utf8');
    const writeLog = boundedLog(outFile);
    const capture = (chunk) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      writeLog(bytes);
      // Tee, don't swallow: the terminal keeps the agent's live stream at the
      // tool's own fidelity while the log keeps the durable copy.
      if (mirror) {
        try {
          mirror.write(bytes);
        } catch {
          // A closed mirror must never end a run.
        }
      }
      tailBuffer = `${tailBuffer}${tailDecoder.write(bytes)}`.slice(-8000);
      resetSilence();
    };
    // Projection is separate from capture, and capture runs first. `capture`
    // is also used below to inject the supervisor's own "could not start
    // agent" line, and supervisor-authored text must never enter the agent's
    // activity. Silence is re-armed by capture before any parsing, so the hang
    // detector keeps its exact semantics whatever the parser does.
    const observe = (stream) => (chunk) => {
      capture(chunk);
      try {
        projector.push(chunk, stream);
      } catch {
        // Activity is telemetry. A malformed stream must never end a run.
      }
    };
    resetSilence();
    child.stdout.on('data', observe('out'));
    child.stderr.on('data', observe('err'));
    child.on('error', (error) => {
      capture(Buffer.from(`\nwatchdog: could not start agent: ${error.message}\n`));
      if (silenceTimer) clearTimeout(silenceTimer);
      resolve({ code: 127, tail: tailBuffer, hung, stream: null });
    });
    // The prompt goes over stdin so it never appears in the process table.
    child.stdin.on('error', () => {});
    child.stdin.end(`${prompt}\n`);
    child.on('close', (code) => {
      if (silenceTimer) clearTimeout(silenceTimer);
      try {
        projector.flush();
      } catch {
        // As above: never let parsing decide whether a run continues.
      }
      resolve({ code: code ?? 1, tail: tailBuffer, hung, stream: projector.summary() });
    });
  });
}

export function hasRunDir(paths, runId) {
  return existsSync(join(paths.runs, runId));
}
