import { lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { withRunControlFence } from './run-control.mjs';
import { findRun, listRuns } from './runs.mjs';

/**
 * Raw output that only helps while a run is being debugged. Everything else in
 * a run directory is evidence (checkpoint, journal, decisions, gates, budget,
 * findings) and is never a candidate here.
 */
const LOG_NAMES = ['agent-output.log', 'watchdog.log', 'loop.log', 'service.log'].flatMap((name) => [name, `${name}.1`]);
export const DEFAULT_LOG_DAYS = 14;

function regularFile(path) {
  try {
    const stat = lstatSync(path);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}

/**
 * Does the run hold a completion record that says something?
 *
 * Other readers take the file's existence as the signal, which only ever makes
 * them do less. Here it leads to deleting, and an empty or cut-off file is what
 * a crash leaves behind: exactly the run whose logs are still needed.
 */
function provenComplete(dir) {
  const file = join(dir, 'completion.json');
  if (!regularFile(file)) return false;
  try {
    const record = JSON.parse(readFileSync(file, 'utf8'));
    return record?.inferred === true || record?.evidence === 'inferred' || !Number.isNaN(Date.parse(record?.completedAt));
  } catch {
    return false;
  }
}

function oldLogs(run, cutoff) {
  // `stopped` is not finished: it is waiting for the owner.
  if (run.state !== 'complete' || !provenComplete(run.dir)) return [];
  // Finished, but it left the owner something to do. Its logs may explain it.
  if (run.attention.some((entry) => entry.level !== 'A0')) return [];
  return LOG_NAMES.flatMap((name) => {
    const file = join(run.dir, name);
    const stat = regularFile(file);
    return stat && stat.mtimeMs < cutoff ? [{ runId: run.runId, name, file, bytes: stat.size }] : [];
  });
}

const cutoffOf = ({ days = DEFAULT_LOG_DAYS, now = Date.now() } = {}) => now - days * 24 * 60 * 60 * 1000;

/** Logs of finished runs that nothing has written to for `days`. */
export function prunable(paths, options = {}) {
  return listRuns(paths).flatMap((run) => oldLogs(run, cutoffOf(options)));
}

/**
 * Delete them, judging each run again under its lock. A question raised between
 * the listing and the deletion would otherwise lose the logs that explain it.
 */
export function prune(paths, options = {}) {
  const removed = [];
  for (const { runId } of listRuns(paths).filter((run) => oldLogs(run, cutoffOf(options)).length > 0)) {
    try {
      const { dir } = findRun(paths, runId);
      withRunControlFence(dir, { actor: 'prune' }, () => {
        options.beforeDelete?.(runId);
        for (const entry of oldLogs(findRun(paths, runId), cutoffOf(options))) {
          rmSync(entry.file, { force: true });
          removed.push(entry);
        }
      });
    } catch {
      // Someone is working on this run, or it went away. Its logs can wait.
    }
  }
  return removed;
}

/** Bytes under a directory, without following links. */
export function directoryBytes(dir) {
  let total = 0;
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) total += directoryBytes(path);
    else total += regularFile(path)?.size ?? 0;
  }
  return total;
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
