import { spawn } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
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
  ].join(' ');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function watch(
  paths,
  config,
  runId,
  command,
  {
    maxRestarts = 5,
    resetMarginMs = 5 * 60 * 1000,
    defaultBackoffMs = 60 * 60 * 1000,
    jitterMaxMs = 4 * 60 * 1000,
    // Floor so a misparsed reset time cannot turn into a hot retry loop.
    // Tests lower it; production never should.
    minWaitMs = 30 * 1000,
    log = (line) => process.stdout.write(`${line}\n`),
    now = () => new Date(),
    random = Math.random,
  } = {},
) {
  assertSafeCommand(command);
  const run = findRun(paths, runId);
  if (run.state === 'complete') {
    log('run already recorded durable completion; nothing to do');
    return 0;
  }
  if (run.attention.some((entry) => entry.level === 'A2')) {
    throw new Error(
      'run is stopped for owner attention (A2). Resolve ATTENTION.md before relaunching.',
    );
  }
  if (config.watchdog === 'off') {
    log('watchdog is off in plumbline.config.json — running once, no auto-resume');
  }

  const outFile = join(run.dir, 'agent-output.log');
  const logFile = join(run.dir, 'watchdog.log');
  const record = (line) => {
    const entry = `${stamp(now())} ${line}`;
    appendFileSync(logFile, `${entry}\n`);
    log(entry);
  };

  let restarts = 0;
  let crashRetried = false;
  let prompt = resumePrompt(paths, run);

  for (;;) {
    record(`launching: ${command.join(' ')}`);
    const result = await launch(command, prompt, run.dir, outFile);
    if (result.code === 0) {
      record('agent exited cleanly');
      appendJournal(run.dir, 'watchdog: agent exited cleanly');
      return 0;
    }

    const limited = LIMIT_PATTERN.test(result.tail);
    if (limited && config.watchdog !== 'off') {
      restarts += 1;
      if (restarts > maxRestarts) {
        record(`giving up after ${maxRestarts} limit-triggered restarts`);
        writeAttention(run.dir, {
          level: 'A2',
          question: `Run ${run.runId} hit usage limits ${maxRestarts} times — continue?`,
          why: 'The watchdog exhausted its restart budget, so the run is stopped rather than looping.',
          recommendation: 'Check remaining quota, then relaunch with "plumb watch".',
          needed: 'Confirm whether to relaunch now or defer this run.',
          parked: 'This run.',
          continuing: 'Nothing in this watchdog.',
        });
        return 2;
      }
      const resetAt = parseResetAt(result.tail, now());
      let waitMs = resetAt ? resetAt - now().getTime() + resetMarginMs : defaultBackoffMs;
      if (!resetAt) record(`no reset time in the output; backing off ${Math.round(defaultBackoffMs / 60000)}m`);
      waitMs = Math.max(minWaitMs, waitMs) + Math.floor(random() * jitterMaxMs);
      record(
        `usage limit hit; sleeping ${Math.round(waitMs / 60000)}m before resume ${restarts}/${maxRestarts}`,
      );
      appendJournal(run.dir, `watchdog: usage limit, waiting ${Math.round(waitMs / 60000)}m`);
      await sleep(waitMs);
      prompt = resumePrompt(paths, findRun(paths, runId));
      continue;
    }

    if (!crashRetried && config.watchdog !== 'off') {
      crashRetried = true;
      record(`agent exited ${result.code} (not a usage limit); one retry from the checkpoint`);
      prompt = resumePrompt(paths, findRun(paths, runId));
      continue;
    }

    record(`stopping after exit ${result.code}`);
    writeAttention(run.dir, {
      level: 'A2',
      question: `Run ${run.runId} failed twice with a non-limit error — what should change?`,
      why: 'Repeating an unknown failure unattended turns one bad hour into a bad night.',
      recommendation: 'Read agent-output.log, fix the cause, then relaunch.',
      needed: 'A decision on the underlying failure.',
      parked: 'This run.',
      continuing: 'Nothing in this watchdog.',
    });
    return 3;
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
