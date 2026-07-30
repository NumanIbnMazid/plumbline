import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { parseStamp, stamp } from './time.mjs';

/**
 * One supervisor per run, and never two.
 *
 * `plumb watch` took no lock, so two terminals — or a terminal beside an
 * installed service, or a service reinstalled without uninstalling the first —
 * each launched an agent against the same run directory.
 *
 * That is the worst kind of multi-agent bug. Two agents read the same
 * checkpoint, do the same units, write over each other's commits, and both
 * append to the same ledger, so the cost ceiling trips at half the real spend
 * and the budget looks fine while doubling. Nothing detected it and nothing
 * reported it afterwards.
 */

/** How long a heartbeat may go unrefreshed before the holder is presumed gone. */
export const STALE_AFTER_MINUTES = 15;

export function lockFile(dir) {
  return join(dir, 'supervisor.lock');
}

export function readLock(dir) {
  const file = lockFile(dir);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // A corrupt lock is not a live supervisor, but it is also not nothing:
    // treated as stale so a run is never blocked forever by a bad write.
    return { corrupt: true };
  }
}

/**
 * Is the process behind this lock still alive?
 *
 * `kill(pid, 0)` only means anything on the machine that holds the pid, so a
 * lock from another host falls back to heartbeat age alone. Guessing across
 * hosts would either strand a run or double-drive it, and the heartbeat is the
 * only evidence that travels.
 */
export function lockLiveness(lock, { now = Date.now(), host = hostname(), alive = defaultAlive } = {}) {
  if (!lock || lock.corrupt) return { live: false, why: 'no readable lock' };
  const updatedMs = parseStamp(lock.updated ?? lock.started);
  const ageMinutes = updatedMs === null ? Infinity : (now - updatedMs) / 60_000;
  const stale = ageMinutes > STALE_AFTER_MINUTES;

  if (lock.host !== host) {
    return stale
      ? { live: false, why: `held on ${lock.host}, heartbeat ${Math.round(ageMinutes)}m old` }
      : { live: true, why: `held on ${lock.host}, heartbeat ${Math.round(ageMinutes)}m old` };
  }
  if (!alive(lock.pid)) return { live: false, why: `pid ${lock.pid} is gone` };
  if (stale) return { live: false, why: `pid ${lock.pid} exists but has not beaten for ${Math.round(ageMinutes)}m` };
  return { live: true, why: `pid ${lock.pid} is running` };
}

function defaultAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    // Signal 0 checks existence without touching the process.
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means it exists and belongs to someone else — still alive.
    return error.code === 'EPERM';
  }
}

/**
 * Take the lock, or refuse.
 *
 * `takeover` exists for the honest case where the previous supervisor is gone
 * and the operator knows it. It is recorded rather than silent, because "who
 * was driving this run" is exactly the question asked after something goes
 * wrong.
 */
export function takeLock(dir, { command = [], takeover = false, now = Date.now(), host = hostname(), pid = process.pid, alive } = {}) {
  const existing = readLock(dir);
  if (existing) {
    const liveness = lockLiveness(existing, { now, host, alive });
    if (liveness.live && !takeover) {
      const error = new Error(
        `${existing.host} pid ${existing.pid} is already supervising this run (${liveness.why}). ` +
          'Two supervisors do the same units twice and both append to the same ledger, so the cost ' +
          'ceiling trips at half the real spend. Stop that one, or pass --takeover if you know it is gone.',
      );
      error.heldBy = existing;
      throw error;
    }
  }
  const record = {
    pid,
    host,
    command,
    started: stamp(new Date(now)),
    updated: stamp(new Date(now)),
    tookOver: existing && takeover ? { pid: existing.pid, host: existing.host } : undefined,
  };
  writeFileSync(lockFile(dir), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

/** Refresh the heartbeat so a long, healthy run is never mistaken for a dead one. */
export function touchLock(dir, { now = Date.now() } = {}) {
  const lock = readLock(dir);
  if (!lock || lock.corrupt) return null;
  lock.updated = stamp(new Date(now));
  try {
    writeFileSync(lockFile(dir), `${JSON.stringify(lock, null, 2)}\n`);
  } catch {
    // Telemetry, not control flow: never end a run over a heartbeat.
  }
  return lock;
}

/**
 * Release, but only our own.
 *
 * A supervisor that took over from us must not have its lock deleted by our
 * exit handler — that is precisely how the second supervisor gets in.
 */
export function releaseLock(dir, { pid = process.pid, host = hostname() } = {}) {
  const lock = readLock(dir);
  if (!lock || lock.corrupt) {
    rmSync(lockFile(dir), { force: true });
    return true;
  }
  if (lock.pid !== pid || lock.host !== host) return false;
  rmSync(lockFile(dir), { force: true });
  return true;
}

/** What `doctor` and the dashboard show: who is driving, and is it real. */
export function describeLock(dir, options = {}) {
  const lock = readLock(dir);
  if (!lock) return null;
  const liveness = lockLiveness(lock, options);
  return {
    pid: lock.pid ?? null,
    host: lock.host ?? 'unknown',
    started: lock.started ?? '',
    updated: lock.updated ?? '',
    command: Array.isArray(lock.command) ? lock.command.join(' ') : '',
    live: liveness.live,
    why: liveness.why,
  };
}
