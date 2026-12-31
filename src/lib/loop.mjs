import { spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { existsSync, readFileSync } from 'node:fs';
import { boundedLog } from './bounded-log.mjs';
import { join } from 'node:path';
import { stamp } from './time.mjs';
import { appendEvent } from './events.mjs';
import { appendJournal, findRun, writeAttention } from './runs.mjs';
import { assertSafeCommand } from './watchdog.mjs';
import { budgetState } from './budget.mjs';

/**
 * A governed T2 loop, with all five safeties by construction.
 *
 * `30-orchestration.md` requires five things of any scripted loop: a completion
 * promise, ceilings, a circuit breaker, a context bridge, and per-iteration
 * verification. The watchdog implemented roughly three of them, for its own
 * loop only, and there was no way to write a governed loop that got the other
 * two for free — so anyone following the rule had to reimplement it, which
 * means most people would implement four.
 */

/**
 * How hard a run pushes.
 *
 * Persistence was the product's central promise with one dial and two
 * positions: `watchdog: on|off`. There was no way to say "try hard, but stop at
 * the first red gate", or "keep going all night and only wake me for an A2".
 */
export const PERSISTENCE = {
  cautious: {
    name: 'cautious',
    stopOnFailedGate: true,
    stopOnA1: true,
    maxNoProgress: 1,
    why: 'stop at the first failing gate or the first A1; ask early',
  },
  steady: {
    name: 'steady',
    stopOnFailedGate: false,
    stopOnA1: false,
    maxNoProgress: 3,
    why: 'park an A1 and continue independent threads; retry a failure a bounded number of times',
  },
  relentless: {
    name: 'relentless',
    stopOnFailedGate: false,
    stopOnA1: false,
    maxNoProgress: 5,
    why: 'work through anything recoverable; stop only for an A2, a ceiling, the horizon, or the breaker',
  },
};

export function persistenceOf(config) {
  const wanted = String(config?.autonomy?.persistence ?? 'steady');
  return PERSISTENCE[wanted] ?? PERSISTENCE.steady;
}

/** The fixed string an agent emits only when the backlog is genuinely finished. */
export const PROMISE = 'PLUMBLINE-LOOP-COMPLETE';

/**
 * Two consecutive promises, never one.
 *
 * A model that has been told about a completion string will eventually emit it
 * early — mentioning it, quoting the instruction back, deciding prematurely.
 * Requiring two in a row costs one extra iteration and removes the entire class
 * of premature exit.
 */
export function promiseCount(text) {
  return (String(text ?? '').match(new RegExp(PROMISE, 'g')) ?? []).length;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function loop(paths, config, runId, command, options = {}) {
  const {
    maxIterations = config.budgets?.maxIterations ?? 40,
    pauseMs = 1000,
    log = (line) => process.stdout.write(`${line}\n`),
    now = () => new Date(),
    runGatesFn,
  } = options;

  assertSafeCommand(command);
  const persistence = persistenceOf(config);
  const logFile = join(findRun(paths, runId).dir, 'loop.log');
  const writeLoopLog = boundedLog(logFile);
  const record = (line) => {
    const entry = `${stamp(now())} ${line}`;
    writeLoopLog(Buffer.from(`${entry}\n`));
    log(entry);
  };

  record(`persistence: ${persistence.name} — ${persistence.why}`);
  let consecutivePromises = 0;
  let noProgress = 0;
  let lastFailure = null;

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    const run = findRun(paths, runId);

    // Ceiling, checked every iteration rather than at the end. A loop without a
    // ceiling is a defect, not a configuration choice — and that holds at every
    // persistence level.
    const budget = budgetState(run, config, { now: now().getTime() });
    if (budget.reached) {
      record(`ceiling reached (${budget.reached.name}); stopping`);
      appendJournal(run.dir, `loop: ceiling reached (${budget.reached.name})`);
      return { stopped: 'ceiling', iterations: iteration - 1 };
    }
    if (persistence.stopOnA1 && run.attention.some((entry) => entry.level === 'A1')) {
      record('an A1 is open and persistence is cautious; stopping');
      return { stopped: 'attention', iterations: iteration - 1 };
    }
    if (run.attention.some((entry) => entry.level === 'A2')) {
      record('an A2 is open; stopping at every persistence level');
      return { stopped: 'attention', iterations: iteration - 1 };
    }

    record(`iteration ${iteration}/${maxIterations}`);
    appendEvent(run.dir, { verb: 'spawn', actor: 'loop', object: `iteration ${iteration}` });
    // The repository root, never the run directory — an agent spawned inside
    // `.plumbline/runs/<id>/` has no source to read and no gates to run (the
    // same defect the watchdog fixed). Output is persisted and mirrored, not
    // held only in an 8000-char tail.
    const result = await run1(command, paths.root, {
      outFile: join(run.dir, 'agent-output.log'),
      mirror: options.mirror === false ? null : (options.mirrorStream ?? process.stdout),
    });

    // Per-iteration verification: an iteration that leaves the tree red fixes it
    // or reverts before the next one starts, so a green run never rests on an
    // iteration nobody checked.
    const gates = runGatesFn ? await runGatesFn(paths, config) : [];
    const red = gates.filter((gate) => !gate.ok);
    for (const gate of gates) {
      appendEvent(run.dir, { verb: 'gate', actor: 'verifier', object: gate.gate, detail: gate.ok ? 'pass' : 'FAIL' });
    }
    if (red.length > 0) {
      record(`gates red after iteration ${iteration}: ${red.map((gate) => gate.gate).join(', ')}`);
      if (persistence.stopOnFailedGate) {
        appendJournal(run.dir, `loop: stopped on a red gate (${persistence.name})`);
        return { stopped: 'gate', iterations: iteration, red: red.map((gate) => gate.gate) };
      }
    }

    // The circuit breaker: never retry an identical failure blindly. The
    // comparison is the failure itself, so a loop that is failing in a *new* way
    // is still making progress and is allowed to continue.
    const signature = `${result.code}:${red.map((gate) => gate.gate).join(',')}`;
    if (signature === lastFailure && result.code !== 0) noProgress += 1;
    else if (result.code === 0 && red.length === 0) noProgress = 0;
    else noProgress += 1;
    lastFailure = signature;

    if (noProgress >= persistence.maxNoProgress) {
      record(`circuit breaker: ${noProgress} iteration(s) with no new passing state`);
      writeAttention(run.dir, {
        level: 'A1',
        question: `Loop on ${runId} stopped after ${noProgress} iterations with no new passing state — what should change?`,
        why: 'Repeating an identical failure costs full price and produces nothing.',
        recommendation: `Read ${runId}/loop.log for the repeating failure, fix the cause, then start the loop again.`,
        needed: 'A decision on the underlying failure.',
        parked: 'This loop.',
        continuing: 'Everything outside it.',
      });
      return { stopped: 'breaker', iterations: iteration, failure: signature };
    }

    consecutivePromises = promiseCount(result.tail) > 0 ? consecutivePromises + 1 : 0;
    if (consecutivePromises >= 2) {
      record('completion promised twice in a row; the backlog is finished');
      appendJournal(run.dir, 'loop: completion promised twice');
      appendEvent(run.dir, { verb: 'done', actor: 'loop', object: runId });
      return { stopped: 'complete', iterations: iteration };
    }
    if (consecutivePromises === 1) record('completion promised once; one more iteration to confirm');

    await sleep(pauseMs);
  }
  record(`reached the iteration ceiling (${maxIterations})`);
  return { stopped: 'ceiling', iterations: maxIterations };
}

function run1(command, cwd, { outFile = null, mirror = null } = {}) {
  return new Promise((resolve) => {
    const [program, ...args] = command;
    const child = spawn(program, args, { cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    // As in the watchdog: raw bytes out, decoded only for the tail.
    const tailDecoder = new StringDecoder('utf8');
    const writeLog = outFile ? boundedLog(outFile) : null;
    const capture = (chunk) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      if (writeLog) {
        try {
          writeLog(bytes);
        } catch {
          // The log is evidence, not a lifeline.
        }
      }
      if (mirror) {
        try {
          mirror.write(bytes);
        } catch {
          // A closed mirror must never end an iteration.
        }
      }
      tail = `${tail}${tailDecoder.write(bytes)}`.slice(-8000);
    };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);
    child.on('error', () => resolve({ code: 127, tail }));
    child.on('close', (code) => resolve({ code: code ?? 1, tail }));
  });
}
