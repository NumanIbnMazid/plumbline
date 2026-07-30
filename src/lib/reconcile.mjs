import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stamp } from './time.mjs';

/**
 * What is in this working tree, and whose is it?
 *
 * Two rules govern the moment a run comes back after being down, and both were
 * prose an agent had to remember at exactly the moment it has no memory:
 *
 *   Verify before trusting on resume. Never bulldoze a tree that someone —
 *   possibly the owner — touched while the run was down.
 *
 *   Reconcile only what is provably the run's own leftovers; anything possibly
 *   the owner's is an A1 — never reset it.
 *
 * "Provably the run's own" was the impossible part: the checkpoint never
 * recorded what the run left behind, so a cold-started agent had to work it out
 * unaided. This records it, and answers the question before anything is
 * written.
 *
 * The consequence of getting it wrong is the least recoverable failure in the
 * product — an agent resets a tree holding the owner's uncommitted work — and
 * it happens precisely when nobody is watching.
 */

/**
 * The only git this module may run.
 *
 * An allowlist rather than care: the promise "no destructive command is ever
 * issued" has to be checkable, and a reviewer should not have to read every
 * call site to believe it. Everything here reports; nothing here changes.
 */
const READ_ONLY = new Set(['rev-parse', 'status', 'hash-object', 'symbolic-ref']);

export function gitReadOnly(root, args) {
  if (!READ_ONLY.has(args[0])) {
    // Reaching this is a programming error, and it should be loud: it means
    // someone added a mutation to the one module that must never mutate.
    throw new Error(`reconcile may only run read-only git; refused: git ${args[0]}`);
  }
  try {
    // trimEnd, never trim: `git status --porcelain` puts the status in the
    // first two columns, so an unstaged change begins with a space. Trimming
    // both ends ate that column on the first line only, shifting one path by a
    // character — which classifies as "the run never touched this file" and
    // makes every tree foreign forever. Safe direction, useless feature.
    return execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trimEnd();
  } catch {
    return null;
  }
}

/**
 * Run state is the run's own, by definition.
 *
 * A run writes into its own directory constantly — checkpoint, journal, events,
 * claims — so in a project that tracks that directory every single resume would
 * classify as foreign and the feature would block itself forever. These paths
 * are neither the owner's work nor evidence of a second writer, so they are not
 * evidence of anything and are skipped.
 *
 * Deliberately narrow: `.plumbline/project/` and `.plumbline/core/` are *not*
 * excluded. Those are rules, an edit to them is meaningful, and an agent
 * resuming onto a changed rule surface should absolutely stop and ask.
 */
const RUN_STATE = /(^|\/)\.plumbline\/runs\//;

/** Porcelain status, as a map of path to its two-letter code. */
function dirtyPaths(root) {
  const raw = gitReadOnly(root, ['status', '--porcelain']);
  if (raw === null) return null;
  const paths = new Map();
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    const code = line.slice(0, 2);
    // Rename entries read "R  old -> new"; the new name is the one on disk.
    const rest = line.slice(3);
    const path = rest.includes(' -> ') ? rest.split(' -> ')[1] : rest;
    const clean = path.trim().replace(/^"|"$/g, '');
    if (RUN_STATE.test(clean)) continue;
    paths.set(clean, code);
  }
  return paths;
}

function contentHash(root, path) {
  const file = join(root, path);
  if (!existsSync(file)) return 'absent';
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
  } catch {
    return 'unreadable';
  }
}

export function treeFile(dir) {
  return join(dir, 'tree.json');
}

/**
 * Record what this attempt is leaving behind.
 *
 * Written at attempt exit, so the next cold start has a fact instead of a
 * guess. Best effort by nature: a project need not be a git repository, and a
 * missing record simply makes everything foreign, which is the safe direction.
 */
export function recordTree(root, dir) {
  const head = gitReadOnly(root, ['rev-parse', 'HEAD']);
  if (head === null) return null;
  const dirty = dirtyPaths(root) ?? new Map();
  const record = {
    recorded: stamp(),
    head,
    branch: gitReadOnly(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    dirty: Object.fromEntries([...dirty.keys()].map((path) => [path, contentHash(root, path)])),
  };
  writeFileSync(treeFile(dir), `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

export function readTree(dir) {
  const file = treeFile(dir);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Whose changes are these?
 *
 * Conservative by construction, and deliberately asymmetric: a false `foreign`
 * costs the owner one glance at an attention entry; a false `run-leftovers`
 * costs them their work. So anything the run cannot account for — an unknown
 * path, a path it dirtied that has since changed again, a moved HEAD, a missing
 * record, a tree that is not a git repository — is foreign.
 */
export function classifyTree(root, dir) {
  const current = dirtyPaths(root);
  if (current === null) {
    return {
      state: 'foreign',
      reason: 'not a git repository, or git is unavailable — nothing here can be proven',
      paths: [],
    };
  }
  if (current.size === 0) {
    const head = gitReadOnly(root, ['rev-parse', 'HEAD']);
    const record = readTree(dir);
    if (record && head && record.head !== head) {
      return {
        state: 'run-leftovers',
        reason: `HEAD moved from ${record.head.slice(0, 8)} to ${head.slice(0, 8)} with a clean tree — a commit landed`,
        paths: [],
      };
    }
    return { state: 'clean', reason: 'nothing uncommitted', paths: [] };
  }

  const record = readTree(dir);
  if (!record) {
    return {
      state: 'foreign',
      reason: 'this run never recorded what it left behind, so none of this can be attributed to it',
      paths: [...current.keys()],
    };
  }

  const foreign = [];
  const leftovers = [];
  for (const path of current.keys()) {
    const known = record.dirty[path];
    if (known === undefined) {
      foreign.push({ path, why: 'the run never touched this file' });
      continue;
    }
    const now = contentHash(root, path);
    if (now !== known) {
      foreign.push({ path, why: 'changed again after the run recorded it' });
      continue;
    }
    leftovers.push(path);
  }

  if (foreign.length > 0) {
    return {
      state: 'foreign',
      reason: 'the tree holds changes this run cannot account for',
      paths: foreign,
      leftovers,
    };
  }
  return {
    state: 'run-leftovers',
    reason: 'every uncommitted change matches what this run recorded at its last exit',
    paths: leftovers,
  };
}

/** What a resuming agent should be told, in one paragraph. */
export function resumeAdvice(verdict) {
  if (verdict.state === 'clean') return 'The working tree is clean. Continue from "Resume here".';
  if (verdict.state === 'run-leftovers') {
    return (
      'Every uncommitted change is this run\'s own, recorded at its last exit. ' +
      'Continue from "Resume here" and commit them as the unit completes.'
    );
  }
  const named = (verdict.paths ?? [])
    .map((entry) => (typeof entry === 'string' ? entry : `${entry.path} (${entry.why})`))
    .slice(0, 10);
  return (
    'STOP before writing anything. The tree holds changes this run cannot account for, ' +
    'which may be the owner\'s own work:\n  ' +
    named.join('\n  ') +
    '\nDo not reset, stash, or check out over them. Record an A1 naming these paths, ' +
    'and continue only on threads that do not touch them.'
  );
}
