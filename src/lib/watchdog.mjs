import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appendJournal, findRun, stamp, writeAttention } from './runs.mjs';

const LIMIT_PATTERN =
  /(usage limit|rate limit|limit reached|quota exceeded|out of (?:usage|quota|credits)|too many requests|resets? (?:at )?\d)/i;

const FORBIDDEN_ARGS = [
  '--dangerously-skip-permissions',
  '--dangerously-bypass-approvals-and-sandbox',
  '--allow-dangerously-skip-permissions',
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

export function resumePrompt(paths, run, home = '.plumbline') {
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
    maxDays = config.autonomy?.maxDays ?? 3,
    maxConsecutiveFailures = config.autonomy?.maxConsecutiveFailures ?? 5,
    log = (line) => process.stdout.write(`${line}\n`),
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
    throw new Error(
      'run is stopped for owner attention (A2). Resolve ATTENTION.md before relaunching.',
    );
  }

  const outFile = join(first.dir, 'agent-output.log');
  const logFile = join(first.dir, 'watchdog.log');
  const record = (line) => {
    const entry = `${stamp(now())} ${line}`;
    appendFileSync(logFile, `${entry}\n`);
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

  for (;;) {
    attempt += 1;
    const run = findRun(paths, runId);
    heartbeat(run.dir, {
      state: 'running',
      attempt,
      resumes,
      startedAt: stamp(new Date(startedAt)),
      horizon: stamp(new Date(deadline)),
      updated: stamp(now()),
    });

    record(`attempt ${attempt}: ${command.join(' ')}`);
    const result = await launch(command, resumePrompt(paths, run), run.dir, outFile);
    const after = findRun(paths, runId);

    // Completion and attention come from disk, not from an exit code: what the
    // agent recorded outranks how its process happened to end.
    if (after.state === 'complete') {
      record('run recorded durable completion');
      appendJournal(after.dir, 'watchdog: run complete');
      heartbeat(after.dir, { state: 'complete', attempt, resumes, updated: stamp(now()) });
      return 0;
    }
    const stopper = after.attention.find((entry) => entry.level === 'A2');
    if (stopper) {
      record(`stopping: A2 raised — ${stopper.question}`);
      heartbeat(after.dir, { state: 'stopped', attempt, resumes, updated: stamp(now()) });
      return 2;
    }

    if (result.code === 0) {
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
      record('agent exited cleanly with work outstanding; continuing from the checkpoint');
      await sleep(minWaitMs);
    } else if (LIMIT_PATTERN.test(result.tail)) {
      if (singleShot) {
        record('usage limit hit and the watchdog is off; stopping');
        return 2;
      }
      consecutiveFailures = 0;
      resumes += 1;
      const resetAt = parseResetAt(result.tail, now());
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
      consecutiveFailures += 1;
      if (singleShot) {
        record(`agent exited ${result.code} and the watchdog is off; stopping`);
        return 3;
      }
      if (consecutiveFailures >= maxConsecutiveFailures) {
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

    if (now().getTime() >= deadline) {
      record(`reached the ${maxDays}-day horizon; stopping with the checkpoint current`);
      appendJournal(after.dir, `watchdog: ${maxDays}-day horizon reached`);
      writeAttention(after.dir, {
        level: 'A1',
        question: `Run ${runId} reached its ${maxDays}-day horizon — extend it?`,
        why: 'The supervisor stops at the configured horizon so an unattended run cannot drift forever.',
        recommendation: 'Review the checkpoint, then relaunch to continue or close the run out.',
        needed: 'Extend the horizon, or call the run finished.',
        parked: 'This run.',
        continuing: 'Nothing in this supervisor.',
      });
      heartbeat(after.dir, { state: 'stopped', attempt, resumes, updated: stamp(now()) });
      return 2;
    }

    const spent = after.budget?.spentUsd ?? 0;
    const ceiling = config.budgets?.maxCostUsd ?? 0;
    if (ceiling > 0 && spent >= ceiling) {
      record(`budget ceiling reached ($${spent} of $${ceiling}); stopping`);
      writeAttention(after.dir, {
        level: 'A1',
        question: `Run ${runId} reached its $${ceiling} ceiling — raise it?`,
        why: 'The recorded ledger says this run has spent its budget.',
        recommendation: 'Review what it produced, then raise the ceiling or close the run.',
        needed: 'A new ceiling, or a decision to stop.',
        parked: 'This run.',
        continuing: 'Nothing in this supervisor.',
      });
      heartbeat(after.dir, { state: 'stopped', attempt, resumes, updated: stamp(now()) });
      return 2;
    }
  }
}

function heartbeat(dir, payload) {
  try {
    writeFileSync(join(dir, 'heartbeat.json'), `${JSON.stringify(payload, null, 2)}\n`);
  } catch {
    // A heartbeat is telemetry; never let it end a run.
  }
}

function launch(command, prompt, cwd, outFile) {
  return new Promise((resolve) => {
    const [program, ...args] = command;
    const child = spawn(program, args, {
      cwd,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: process.env,
    });
    let tailBuffer = '';
    const capture = (chunk) => {
      const text = chunk.toString();
      appendFileSync(outFile, text);
      tailBuffer = `${tailBuffer}${text}`.slice(-8000);
    };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.on('error', (error) => {
      capture(Buffer.from(`\nwatchdog: could not start agent: ${error.message}\n`));
      resolve({ code: 127, tail: tailBuffer });
    });
    // The prompt goes over stdin so it never appears in the process table.
    child.stdin.on('error', () => {});
    child.stdin.end(`${prompt}\n`);
    child.on('close', (code) => resolve({ code: code ?? 1, tail: tailBuffer }));
  });
}

export function hasRunDir(paths, runId) {
  return existsSync(join(paths.runs, runId));
}
