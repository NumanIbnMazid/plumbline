import { lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { answerAttention } from './authority.mjs';
import { appendEvent } from './events.mjs';
import { appendJournal, inertAttentionField, readRun, stamp, writeAttention } from './runs.mjs';
import { preflightSafePaths } from './safe-fs.mjs';
import { acquireRunControlFence, releaseRunControlFence } from './run-control.mjs';

export { acquireRunControlFence, releaseRunControlFence } from './run-control.mjs';

const COMMON_FIELDS = ['action', 'project', 'runId'];

/** The complete inert write surface for run controls. */
export const DASH_CONTROL_ACTIONS = Object.freeze({
  answer: Object.freeze([...COMMON_FIELDS, 'entryId', 'question', 'answer']),
  pause: Object.freeze([...COMMON_FIELDS]),
  resume: Object.freeze([...COMMON_FIELDS]),
  stop: Object.freeze([...COMMON_FIELDS, 'reason']),
});

const RUN_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ATTENTION_ID = /^[a-f0-9]{20}-[1-9][0-9]*$/;
const MAX_TEXT = 4_096;

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export function validateDashboardControl(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('control body must be an object');
  const action = typeof payload.action === 'string' ? payload.action : '';
  const allowed = DASH_CONTROL_ACTIONS[action];
  if (!allowed) fail(`unknown control action; use one of: ${Object.keys(DASH_CONTROL_ACTIONS).join(', ')}`);

  const extra = Object.keys(payload).filter((key) => !allowed.includes(key));
  if (extra.length > 0) fail(`control fields are closed; refused: ${extra.join(', ')}`, 403);
  for (const key of allowed) {
    if (!(key in payload)) fail(`${key} is required`);
    if (typeof payload[key] !== 'string') fail(`${key} must be a string`);
    if (payload[key].length > MAX_TEXT) fail(`${key} is too long`);
  }
  if (!RUN_ID.test(payload.runId)) fail('bad run id');

  if (action === 'answer') {
    if (!ATTENTION_ID.test(payload.entryId)) fail('bad attention entry identity');
    inertAttentionField(payload.question, 'attention question', { required: true });
    inertAttentionField(payload.answer, 'answer', { required: true });
  }
  if (action === 'stop') inertAttentionField(payload.reason, 'stop reason', { required: true });
  return { action, allowed };
}

/** Execute one validated owner action against an already-resolved run. */
export function dispatchDashboardControl(dir, payload, { now = () => new Date() } = {}) {
  const { action } = validateDashboardControl(payload);
  const controlFence = acquireRunControlFence(dir, { actor: 'dashboard' });
  if (!controlFence) fail('a run control transition is in progress; retry', 409);
  try {
    const evidence = [
      { path: join(dir, 'journal.md'), final: 'file' },
      { path: join(dir, 'events.jsonl'), final: 'file' },
    ];
    if (action === 'answer' || action === 'stop') {
      evidence.push({ path: join(dir, 'ATTENTION.md'), final: 'file' });
    }
    preflightSafePaths(dir, evidence);
    const run = readRun(dir);
    if (!run) fail('no such run', 404);
    const at = now();

    if (action === 'answer') {
      const result = answerAttention(dir, {
        question: payload.question,
        entryId: payload.entryId,
        answer: payload.answer,
        by: 'owner',
        via: 'dashboard',
        now: at.getTime(),
        controlFence,
      });
      appendJournal(dir, `owner answered attention via dashboard: ${result.question} — ${result.answer}`);
      return { action, answered: result.question };
    }

    if (action === 'pause') {
      if (run.state === 'complete') fail('a complete run cannot be paused', 409);
      if (run.state === 'stopped') fail('a stopped run must be answered before it can be paused', 409);
      const marker = join(dir, 'pause');
      let changed = false;
      try {
        writeFileSync(
          marker,
          `${JSON.stringify({ pausedAt: stamp(at), by: 'owner', via: 'dashboard' })}\n`,
          { flag: 'wx', mode: 0o600 },
        );
        changed = true;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        readPauseMarker(dir);
      }
      appendJournal(dir, `owner paused run via dashboard${changed ? '' : ' (already paused)'}`);
      appendEvent(dir, { verb: 'attention', actor: 'owner', agentId: 'owner', object: 'paused', detail: 'dashboard control' });
      return { action, paused: true, changed };
    }

    if (action === 'resume') {
      const marker = join(dir, 'pause');
      let changed = false;
      if (readPauseMarker(dir, { missing: true })) {
        try {
          unlinkSync(marker);
          changed = true;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      appendJournal(dir, `owner resumed run via dashboard${changed ? '' : ' (not paused)'}`);
      appendEvent(dir, { verb: 'attention', actor: 'owner', agentId: 'owner', object: 'resumed', detail: 'dashboard control' });
      return { action, paused: false, changed };
    }

    if (run.state === 'complete') fail('a complete run cannot be stopped', 409);
    if (run.attention.some((entry) => entry.level === 'A2')) fail('this run is already stopped for owner attention', 409);
    const reason = inertAttentionField(payload.reason, 'stop reason', { required: true });
    writeAttention(
      dir,
      {
        level: 'A2',
        question: `Owner stopped this run from the dashboard — ${reason}`,
        why: reason,
        recommendation: 'Answer this entry when it is safe to continue, then restart the supervisor.',
        alternatives: 'Leave the run stopped.',
        needed: 'Confirm what should change before work resumes.',
        parked: 'This run.',
        continuing: 'Nothing in this run.',
        raisedBy: 'owner',
        raisedVia: 'dashboard',
        now: at,
      },
      { controlFence },
    );
    appendJournal(dir, `owner stopped run via dashboard: ${reason}`);
    appendEvent(dir, { verb: 'attention', actor: 'owner', agentId: 'owner', object: 'stopped', detail: reason });
    return { action, stopped: true, reason };
  } finally {
    releaseRunControlFence(dir, controlFence);
  }
}

function readPauseMarker(dir, { missing = false } = {}) {
  const marker = join(dir, 'pause');
  let stat;
  try {
    stat = lstatSync(marker);
  } catch (error) {
    if (error.code === 'ENOENT' && missing) return false;
    throw error;
  }
  if (!stat.isFile()) fail('pause marker is not a regular Plumbline control file', 409);
  let payload;
  try {
    payload = JSON.parse(readFileSync(marker, 'utf8'));
  } catch {
    fail('pause marker is not valid Plumbline control data', 409);
  }
  if (
    !payload ||
    typeof payload !== 'object' ||
    typeof payload.pausedAt !== 'string' ||
    payload.by !== 'owner' ||
    payload.via !== 'dashboard'
  ) {
    fail('pause marker is not valid Plumbline control data', 409);
  }
  return true;
}
