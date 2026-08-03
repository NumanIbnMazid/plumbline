import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { safeAtomicWrite } from './safe-fs.mjs';

/**
 * What Plumbline may never write.
 *
 * Principle 9 is load-bearing: `plumb upgrade` replaces `core/` and never
 * touches `project/`, the config, or anything the owner authored. It is what
 * makes upgrading safe to run without reading a diff first — and it is the
 * promise that, broken once, ends trust in the tool permanently.
 *
 * It was asserted by prose and by code that happened to be correct today,
 * across six surfaces, one of them partially tested. Declaring the set once and
 * checking every write against it turns "a bug here would silently destroy the
 * owner's work" into "a bug here throws".
 */

/** Files Plumbline generates, and may therefore replace. */
export const MANAGED = [
  '.plumbline/core/',
  '.plumbline/WORKFLOW.md',
  '.plumbline/commands/',
];

/**
 * Paths that belong to the owner, always.
 *
 * `.plumbline/project/` is here in full: `installProject` seeds starters into an
 * empty directory and must never touch a file that already exists.
 */
export const OWNED = [
  'plumbline.config.json',
  'VISION.md',
  '.plumbline/project/',
  '.plumbline/skills/',
  '.plumbline/lessons/',
];

const PROVENANCE = 'Managed by Plumbline';

function normalise(root, file) {
  const rel = relative(resolve(root), resolve(file));
  return rel.split(sep).join('/');
}

/**
 * May Plumbline write here?
 *
 * Anything resolving outside the project is refused outright: a user-level tool
 * directory belongs to the owner across every project, and an install that
 * reached into `~/.claude/agents/` would be modifying work this project never
 * created.
 */
export function isWritable(root, file, { exists = existsSync(file) } = {}) {
  const rel = normalise(root, file);
  if (rel.startsWith('../') || rel === '') {
    return { ok: false, why: 'resolves outside the project — user-level directories belong to the owner' };
  }
  for (const owned of OWNED) {
    const isUnder = owned.endsWith('/') ? rel.startsWith(owned) : rel === owned;
    if (!isUnder) continue;
    // Seeding a file that does not exist yet is how `project/` gets its
    // starters. Replacing one that does is the thing that must never happen.
    if (!exists) return { ok: true, seeding: true };
    return { ok: false, why: `${rel} belongs to the owner and already exists` };
  }
  return { ok: true };
}

/**
 * Write, or throw loudly.
 *
 * A bug that would have overwritten the owner's work becomes a failure someone
 * notices, rather than a loss they discover weeks later with no way back.
 */
export function guardedWrite(root, file, content) {
  const verdict = isWritable(root, file);
  if (!verdict.ok) {
    throw new Error(`refusing to write ${normalise(root, file)}: ${verdict.why}`);
  }
  safeAtomicWrite(root, file, content);
  return verdict.seeding ? 'seeded' : 'written';
}

/**
 * Does a protected file look like Plumbline wrote it?
 *
 * The backstop for a future code path that bypasses the guard: if an owner file
 * carries the managed provenance line, something wrote it that should not have.
 */
export function looksManaged(file) {
  if (!existsSync(file)) return false;
  try {
    return readFileSync(file, 'utf8').slice(0, 400).includes(PROVENANCE);
  } catch {
    return false;
  }
}
