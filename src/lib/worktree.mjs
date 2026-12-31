import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { appendEvent } from './events.mjs';
import { HOME_DIR } from './paths.mjs';
import { readPlan } from './plan.mjs';

/**
 * A worktree that is actually ready to work in.
 *
 * `30-orchestration.md` documents, in detail, the five ways a git worktree
 * breaks parallel runs — and shipped none of the handling. So T3 was the tier
 * most likely to be attempted from the documentation and most likely to fail
 * for reasons that have nothing to do with the code being written:
 *
 *   - a worktree is not ready to work in: dependencies, caches and build output
 *     are not shared, so a unit that skips setup fails in ways that look like
 *     code faults, and hours go into debugging the wrong thing;
 *   - `.env` files are usually untracked, so a new worktree has none;
 *   - anything with a fixed number collides — ports, container names, database
 *     names — and two units running the same suite fight over them;
 *   - `.git` is shared, so `git stash` in one worktree is visible in all of
 *     them, which nobody remembers under pressure;
 *   - concurrency is limited by review, not by compute.
 */

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function git(root, args, { capture = true } = {}) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
  }).trim();
}

export function worktreeConfig(config) {
  const raw = config?.worktrees ?? {};
  return {
    root: String(raw.root ?? '../.plumbline-worktrees'),
    setup: Array.isArray(raw.setup) ? raw.setup : [],
    copy: Array.isArray(raw.copy) ? raw.copy : ['.env', '.env.local'],
    // Each declared resource gets a distinct value per worktree. Without this,
    // two units running the same suite fight over one port and the failure
    // looks like flakiness rather than collision.
    vary: raw.vary && typeof raw.vary === 'object' ? raw.vary : {},
  };
}

export function listWorktrees(root) {
  let raw;
  try {
    raw = git(root, ['worktree', 'list', '--porcelain']);
  } catch {
    return [];
  }
  const trees = [];
  let current = null;
  for (const line of raw.split('\n')) {
    if (line.startsWith('worktree ')) {
      if (current) trees.push(current);
      current = { path: line.slice('worktree '.length), branch: null };
    } else if (line.startsWith('branch ') && current) {
      current.branch = line.slice('branch '.length).replace('refs/heads/', '');
    }
  }
  if (current) trees.push(current);
  // The first entry is the main checkout, which is not a unit worktree.
  return trees.slice(1);
}

/**
 * Create a worktree for a planned unit, and provision it.
 *
 * Provisioning is the whole point. An unprovisioned worktree is worse than no
 * worktree: it looks ready, and the failures it produces are attributed to the
 * code rather than to the setup that never ran.
 */
export function createWorktree(paths, config, dir, unit, { index = 0, runSetup = true } = {}) {
  if (!SLUG.test(String(unit ?? ''))) throw new Error('worktree unit must be lowercase kebab-case');
  const plan = readPlan(dir);
  if (plan.units.length > 0 && !plan.units.some((entry) => entry.slug === unit)) {
    throw new Error(
      `${unit} is not in the plan. A worktree for a unit nobody declared owns no files, ` +
        'so nothing can refuse an overlap with it.',
    );
  }
  const settings = worktreeConfig(config);
  const target = join(paths.root, settings.root, unit);
  if (existsSync(target)) throw new Error(`${target} already exists`);

  const branch = `wt/${unit}`;
  git(paths.root, ['worktree', 'add', '-b', branch, target]);

  // Untracked by definition, so the worktree has none and the unit fails on
  // configuration rather than on code.
  const copied = [];
  for (const name of settings.copy) {
    const source = join(paths.root, name);
    if (!existsSync(source)) continue;
    copyFileSync(source, join(target, name));
    copied.push(name);
  }

  // Vary every fixed-number resource the project declares, and write them where
  // the project's own setup command will read them.
  const env = Object.entries(settings.vary).map(([key, base]) => {
    const value = typeof base === 'number' ? base + index + 1 : `${base}-${unit}`;
    return `${key}=${value}`;
  });
  if (env.length > 0) {
    const name = '.plumbline-worktree.env';
    writeFileSync(join(target, name), `${env.join('\n')}\n`);
    // Excluded through the worktree's own git metadata rather than the
    // project's .gitignore, which belongs to the owner. Without this the file
    // Plumbline generates would be swept up by the first `git add -A` and
    // committed — a per-worktree port ending up in shared history.
    // `info/` does not exist in a fresh linked worktree, so this has to create
    // it. The first version let the failure fall into a catch and the file
    // stayed committable — the exact outcome the exclusion exists to prevent.
    const exclude = git(target, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']);
    mkdirSync(join(exclude, '..'), { recursive: true });
    appendFileSync(exclude, `\n${name}\n`);
  }

  let setup = null;
  if (runSetup && settings.setup.length > 0) {
    try {
      const [program, ...args] = settings.setup;
      execFileSync(program, args, { cwd: target, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
      setup = 'ran';
    } catch (error) {
      // A failed setup is reported rather than swallowed: this is precisely the
      // failure that otherwise gets blamed on the code.
      setup = `failed: ${String(error.message).split('\n')[0]}`;
    }
  } else if (settings.setup.length === 0) {
    setup = 'none configured — declare it in plumbline.config.json under worktrees.setup';
  }

  appendEvent(dir, { verb: 'claim', actor: 'orchestrator', object: unit, detail: `worktree ${branch}` });
  return { unit, path: target, branch, copied, env, setup };
}

/**
 * Remove a worktree, but never uncommitted work.
 *
 * Preserving what you did not create applies to worktrees too, and a unit's
 * only copy of an hour's work is exactly the kind of thing a cleanup command
 * destroys.
 */
export function removeWorktree(paths, config, unit, { force = false } = {}) {
  // It used to read the defaults rather than the project's config, so it looked
  // for worktrees in a directory the project never used and reported every one
  // of them as "no such worktree" — a cleanup command that silently did nothing.
  const settings = worktreeConfig(config);
  const target = join(paths.root, settings.root, unit);
  if (!existsSync(target)) return { removed: false, why: 'no such worktree' };
  const dirty = git(target, ['status', '--porcelain']);
  if (dirty && !force) {
    return {
      removed: false,
      why: `${target} has uncommitted changes. Commit them on ${`wt/${unit}`}, or pass --force to discard them.`,
    };
  }
  // Run records are excluded from git, so the check above cannot see them. They
  // can be the only copy of a question still waiting on the owner.
  const records = git(target, ['ls-files', '--others', '--', `${HOME_DIR}/runs`]).split('\n').filter(Boolean);
  if (records.length > 0 && !force) {
    return {
      removed: false,
      why: `${target} holds run records that are not in git (${records.length} file(s) under ${HOME_DIR}/runs). `
        + 'Copy the ones you need, or pass --force to discard them.',
    };
  }
  git(paths.root, force ? ['worktree', 'remove', '--force', target] : ['worktree', 'remove', target]);
  return { removed: true };
}

/**
 * `git stash` while more than one worktree is live.
 *
 * `.git` is shared, so a stash made in one worktree is visible in all of them.
 * The symptom appears in a *different* worktree from the one that caused it,
 * which makes it close to undebuggable — and nobody remembers the rule under
 * pressure, which is why this is a check rather than a sentence.
 */
export function stashRisk(root) {
  const trees = listWorktrees(root);
  if (trees.length === 0) return null;
  let stashes = 0;
  try {
    stashes = git(root, ['stash', 'list']).split('\n').filter(Boolean).length;
  } catch {
    return null;
  }
  if (stashes === 0) return null;
  return {
    stashes,
    worktrees: trees.length,
    what: `${stashes} stash(es) exist while ${trees.length} worktree(s) are live`,
    fix: 'commit to the unit\'s own branch instead — .git is shared, so a stash in one worktree is visible in all of them',
  };
}
