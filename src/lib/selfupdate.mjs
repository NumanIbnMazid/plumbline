import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_ROOT } from './paths.mjs';

/**
 * Update the tool itself, then the governance surface it installed.
 *
 * These are two different acts and stay two steps internally: pulling newer
 * code should never silently rewrite the rules a running project is being held
 * to. `plumb update` just makes doing both correctly a single command, and
 * refuses rather than guessing whenever the clone is not in a state it can
 * safely fast-forward.
 */
function git(args, { cwd = PACKAGE_ROOT } = {}) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function updateStatus({ fetch = true } = {}) {
  if (!existsSync(join(PACKAGE_ROOT, '.git'))) {
    return {
      kind: 'not-a-clone',
      message:
        'Plumbline is not installed from a git clone here, so it cannot update itself. Update however you installed it, then run "plumb upgrade" in each project.',
    };
  }
  let dirty = false;
  let branch = 'unknown';
  try {
    dirty = git(['status', '--porcelain']).length > 0;
    branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
  } catch (error) {
    return { kind: 'error', message: `could not read the clone's git state: ${error.message}` };
  }

  let behind = 0;
  let ahead = 0;
  let fetched = true;
  if (fetch) {
    try {
      git(['fetch', '--quiet']);
    } catch {
      // Offline is not an error worth failing on; report what is known locally.
      fetched = false;
    }
  } else {
    fetched = false;
  }
  try {
    const counts = git(['rev-list', '--left-right', '--count', `HEAD...@{upstream}`]);
    const [a, b] = counts.split(/\s+/).map(Number);
    ahead = a || 0;
    behind = b || 0;
  } catch {
    return {
      kind: 'no-upstream',
      branch,
      dirty,
      message: `branch ${branch} has no upstream to compare against; pull manually if you expected updates`,
    };
  }

  return { kind: 'clone', branch, dirty, ahead, behind, fetched, root: PACKAGE_ROOT };
}

export function selfUpdate() {
  const status = updateStatus();
  if (status.kind !== 'clone') return { ...status, pulled: false };
  if (status.dirty) {
    return {
      ...status,
      pulled: false,
      refused:
        'the Plumbline clone has uncommitted changes. Commit or stash them first — pulling over local edits is not something this should decide for you.',
    };
  }
  if (status.behind === 0) {
    return { ...status, pulled: false, alreadyCurrent: true };
  }

  const before = git(['rev-parse', '--short', 'HEAD']);
  try {
    // Fast-forward only: never create a merge commit in someone's clone, and
    // never rewrite history to force an update through.
    git(['merge', '--ff-only', '@{upstream}']);
  } catch (error) {
    return {
      ...status,
      pulled: false,
      refused: `could not fast-forward the clone (${error.message.split('\n')[0]}). Resolve it manually in ${PACKAGE_ROOT}.`,
    };
  }
  const after = git(['rev-parse', '--short', 'HEAD']);
  return { ...status, pulled: true, before, after };
}
