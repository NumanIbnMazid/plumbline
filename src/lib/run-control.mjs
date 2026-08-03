import { randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { readFileSnapshot } from './safe-fs.mjs';

const FENCE_DIRECTORY = '.dashboard-control.lock';
const HOLDER_PREFIX = 'holder-';
const HOLDER_SUFFIX = '.json';
const FENCE_RETRY_MS = 10;
const FENCE_WAIT_CELL = new Int32Array(new SharedArrayBuffer(4));

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function fenceDirectory(dir) {
  return join(dir, FENCE_DIRECTORY);
}

function holderName(holder) {
  return `${HOLDER_PREFIX}${holder.pid}-${holder.nonce}${HOLDER_SUFFIX}`;
}

function sameHolder(current, holder) {
  return Boolean(
    current?.holder &&
    holder?.nonce &&
    current.holder.pid === holder.pid &&
    current.holder.host === holder.host &&
    current.holder.nonce === holder.nonce &&
    current.file === holder.file
  );
}

function controlConflict(message = 'a run control transition is in progress; retry') {
  const error = new Error(message);
  error.code = 'PLUMBLINE_CONTROL_CONFLICT';
  error.status = 409;
  return error;
}

function readFence(dir, options = {}) {
  const fence = fenceDirectory(dir);
  let stat;
  try {
    stat = lstatSync(fence);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) return { fence, recoverable: false };
  const entries = readdirSync(fence);
  if (entries.length !== 1 || !entries[0].startsWith(HOLDER_PREFIX) || !entries[0].endsWith(HOLDER_SUFFIX)) {
    return { fence, recoverable: false };
  }
  const file = join(fence, entries[0]);
  let holder;
  try {
    holder = JSON.parse(readFileSnapshot(dir, file, { encoding: 'utf8' }).text);
  } catch {
    return { fence, file, recoverable: false };
  }
  if (
    !holder ||
    !Number.isInteger(holder.pid) ||
    holder.pid <= 0 ||
    typeof holder.host !== 'string' ||
    !holder.host ||
    typeof holder.nonce !== 'string' ||
    !holder.nonce ||
    typeof holder.actor !== 'string' ||
    !holder.actor ||
    !Number.isFinite(holder.startedMs) ||
    entries[0] !== holderName(holder)
  ) {
    return { fence, file, recoverable: false };
  }
  const host = options.host ?? hostname();
  const isAlive = options.alive ?? alive;
  return {
    fence,
    file,
    holder,
    recoverable: holder.host === host && !isAlive(holder.pid),
  };
}

function reapDeadFence(dir, options) {
  const current = readFence(dir, options);
  if (!current?.recoverable) return false;
  try {
    unlinkSync(current.file);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  try {
    rmdirSync(current.fence);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTEMPTY') return false;
    throw error;
  }
}

/** Acquire the run's short transition fence, reclaiming only a proven dead same-host holder. */
export function acquireRunControlFence(
  dir,
  {
    actor = 'run-control',
    pid = process.pid,
    host = hostname(),
    nonce = randomUUID(),
    now = Date.now(),
    alive: isAlive,
    waitMs = 0,
    retryMs = FENCE_RETRY_MS,
  } = {},
) {
  const holder = { pid, host, nonce, actor, startedMs: now };
  const fence = fenceDirectory(dir);
  const requestedWaitMs = Number(waitMs);
  const requestedRetryMs = Number(retryMs);
  const boundedWaitMs = Number.isFinite(requestedWaitMs) ? Math.max(0, requestedWaitMs) : 0;
  const boundedRetryMs = Number.isFinite(requestedRetryMs)
    ? Math.max(1, requestedRetryMs)
    : FENCE_RETRY_MS;
  const deadline = Date.now() + boundedWaitMs;
  for (;;) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        mkdirSync(fence, { mode: 0o700 });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (attempt === 0 && reapDeadFence(dir, { host, alive: isAlive })) continue;
        break;
      }
      const file = join(fence, holderName(holder));
      try {
        writeFileSync(file, `${JSON.stringify(holder)}\n`, { flag: 'wx', mode: 0o600 });
        return { ...holder, file };
      } catch (error) {
        try {
          if (existsSync(file)) unlinkSync(file);
          rmdirSync(fence);
        } catch {
          // Preserve the acquisition error. An incomplete fence fails closed.
        }
        throw error;
      }
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    Atomics.wait(FENCE_WAIT_CELL, 0, 0, Math.min(boundedRetryMs, remaining));
  }
}

/** Whether a caller still owns the exact live fence instance it was given. */
export function ownsRunControlFence(dir, holder) {
  return sameHolder(readFence(dir), holder);
}

/** Run one synchronous transition under the shared recoverable run fence. */
export function withRunControlFence(
  dir,
  { holder = null, actor = 'run-control', waitMs = 1_000 } = {},
  transition,
) {
  if (typeof transition !== 'function') throw new TypeError('a run control transition callback is required');
  let acquired = false;
  let active = holder;
  if (active) {
    if (!ownsRunControlFence(dir, active)) throw controlConflict('the supplied run control fence is not current');
  } else {
    active = acquireRunControlFence(dir, { actor, waitMs });
    if (!active) throw controlConflict();
    acquired = true;
  }
  try {
    return transition(active);
  } finally {
    if (acquired) releaseRunControlFence(dir, active);
  }
}

/** Release only the exact holder instance returned by acquireRunControlFence(). */
export function releaseRunControlFence(dir, holder) {
  const current = readFence(dir);
  if (!sameHolder(current, holder)) return false;
  try {
    unlinkSync(current.file);
    rmdirSync(current.fence);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
