import { appendFileSync, renameSync, statSync } from 'node:fs';

/**
 * How large one output log may grow before it is set aside.
 *
 * A supervised run relaunches its agent for days and keeps every byte it
 * prints. With no limit, one chatty agent can fill the disk overnight, which
 * ends the run it was meant to document.
 */
export const MAX_LOG_BYTES = 20 * 1024 * 1024;

/**
 * Set a log aside once it is over the limit. For a file something else appends
 * to, such as the one the service manager holds open for us.
 */
export function rotateLog(file, { maxBytes = MAX_LOG_BYTES } = {}) {
  try {
    if (statSync(file).size > maxBytes) renameSync(file, `${file}.1`);
  } catch {
    // Not there, or it cannot be moved. A log is never a reason not to start.
  }
}

/**
 * An append-only log that keeps the newest output and at most twice the limit
 * on disk: the live file, and one earlier file beside it named `<file>.1`.
 *
 * Size is counted here rather than read per chunk. This runs on every piece of
 * agent output.
 */
export function boundedLog(file, { maxBytes = MAX_LOG_BYTES } = {}) {
  let size = 0;
  try {
    size = statSync(file).size;
  } catch {
    // Not there yet; the first append creates it.
  }
  let warned = false;
  return (bytes) => {
    if (size > 0 && size + bytes.length > maxBytes) {
      try {
        renameSync(file, `${file}.1`);
        size = 0;
      } catch (error) {
        // Deleted under us: the next append starts a new one.
        if (error.code === 'ENOENT') size = 0;
        else {
          // It cannot be set aside. Going on would fill the disk, which ends
          // the run this log only describes, so say so once and keep no more.
          // Every later piece tries again, in case the cause goes away.
          if (!warned) appendFileSync(file, '\n[plumbline: this log is full and could not be set aside; later output is not kept]\n');
          warned = true;
          return;
        }
      }
    }
    appendFileSync(file, bytes);
    size += bytes.length;
  };
}
