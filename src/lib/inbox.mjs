import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { HOME_DIR } from './paths.mjs';
import { listProjects } from './registry.mjs';
import { decisionKey, parseAttention } from './runs.mjs';
import { inspectSafePath } from './safe-fs.mjs';

/**
 * Everything waiting on the owner, in every project, in one list.
 *
 * The record stays where it always was, in each run's `ATTENTION.md`. What was
 * missing is a place to see it: an owner does not open run folders, so a
 * question left in one was never asked. This reads them all and stores nothing.
 */

const LOOSE_NOTE_DAYS = 30;
const LOOSE_NOTE = /\bowner(?:'s)?\s+(?:decision|decides|to decide|only)\b|\bonly the owner\b|\bneeds?\s+the\s+owner\b|\bwaiting (?:on|for) the owner\b|^[-*\s]*owner:/i;

/** Hand-written files can hold anything; a terminal must not act on it. */
function plain(text) {
  return String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
}

function readPlainFile(file) {
  try {
    return lstatSync(file).isFile() ? readFileSync(file, 'utf8') : '';
  } catch {
    return '';
  }
}

function projectName(root) {
  try {
    const name = JSON.parse(readPlainFile(join(root, 'plumbline.config.json'))).projectName;
    if (typeof name === 'string' && name.trim()) return plain(name);
  } catch {
    // The folder name is a good enough label.
  }
  return basename(root);
}

function runFolders(root) {
  try {
    // A linked runs folder is another project's: its questions would be shown
    // as this one's, and an answer would be written over there. The run
    // commands refuse it, so the inbox does too.
    const { exists, target: runs } = inspectSafePath(root, join(root, HOME_DIR, 'runs'), { final: 'directory' });
    if (!exists) return [];
    return readdirSync(runs, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => ({ runId: entry.name, dir: join(runs, entry.name) }));
  } catch {
    return [];
  }
}

/**
 * The project a folder belongs to: itself, or the main checkout when the folder
 * is a git worktree of one. Read from the files git keeps, because this runs at
 * every session start.
 */
export function projectHome(folder) {
  const root = resolve(folder);
  const pointer = /^gitdir: (.+)$/m.exec(readPlainFile(join(root, '.git')))?.[1].trim();
  const main = pointer && /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.exec(resolve(root, pointer))?.[1];
  return main && existsSync(main) ? main : root;
}

function linkedWorktrees(root) {
  const store = join(root, '.git', 'worktrees');
  try {
    return readdirSync(store)
      .map((name) => [name, readPlainFile(join(store, name, 'gitdir')).trim()])
      .filter(([, pointer]) => pointer)
      .map(([name, pointer]) => resolve(store, name, pointer, '..'))
      .filter((path) => existsSync(path));
  } catch {
    return [];
  }
}

/**
 * Every folder that can hold runs, with the project it belongs to: the one we
 * are standing in first, then the registered ones and their worktrees.
 */
function checkouts(here, { onlyHere = false } = {}) {
  const folders = onlyHere ? [] : listProjects().projects.filter((entry) => !entry.missing).map((entry) => entry.path);
  if (here && existsSync(join(here, 'plumbline.config.json'))) folders.unshift(resolve(here), projectHome(here));
  const found = new Map();
  for (const folder of folders) {
    const home = projectHome(folder);
    for (const path of [folder, ...linkedWorktrees(home)]) if (!found.has(path)) found.set(path, home);
  }
  return [...found].map(([folder, home]) => ({ folder, home }));
}

/**
 * The name an entry goes by outside its run.
 *
 * An entry's own identity covers only its text, so the same question in two
 * projects has the same one, and no longer prefix would tell them apart.
 */
export function inboxId(root, runId, entryId) {
  return createHash('sha256').update(JSON.stringify([root, runId, entryId])).digest('hex').slice(0, 20);
}

/** Short enough to type, long enough not to collide in practice. */
export function shortId(fullId) {
  return fullId.slice(0, 6);
}

/**
 * What still waits, each with every open copy of it.
 *
 * A project that tracks its runs has a copy of each question in every worktree,
 * and each copy holds back its own checkout until it is answered itself. So a
 * copy counts as settled only when its own file says so.
 */
export function waitingItems(here, { onlyHere = false } = {}) {
  const items = new Map();
  for (const { folder, home: root } of checkouts(here, { onlyHere })) {
    const project = projectName(root);
    for (const { runId, dir } of runFolders(folder)) {
      for (const entry of parseAttention(readPlainFile(join(dir, 'ATTENTION.md')))) {
        if (entry.answered || entry.level === 'A0') continue;
        const fullId = inboxId(root, runId, entry.entryId);
        // Kept exact: answering matches on it.
        const copy = { dir, entryId: entry.entryId, rawQuestion: entry.question };
        const known = items.get(fullId);
        if (known) {
          known.copies.push(copy);
          continue;
        }
        items.set(fullId, {
          id: shortId(fullId),
          fullId,
          entryId: entry.entryId,
          decision: JSON.stringify([root, runId, decisionKey(entry)]),
          copies: [copy],
          level: entry.level,
          question: plain(entry.question),
          why: plain(entry.why),
          recommendation: plain(entry.recommendation),
          needed: plain(entry.needed),
          ts: entry.ts,
          project,
          root,
          runId,
        });
      }
    }
  }
  // What has stopped a run comes first, then the longest wait.
  return [...items.values()].sort((a, b) => b.level.localeCompare(a.level) || a.ts.localeCompare(b.ts));
}

/**
 * The same decision raised again in one run, more urgently, is shown once, and
 * one answer settles it. Anything the owner would read differently is its own
 * item, because they can only answer what they were shown.
 */
export function withoutRepeats(items) {
  const shown = new Map();
  for (const item of items) {
    const first = shown.get(item.decision);
    if (first) first.copies = [...first.copies, ...item.copies];
    else shown.set(item.decision, { ...item });
  }
  return [...shown.values()];
}

/**
 * Lines in recent checkpoints that read like something for the owner but were
 * never asked. A guess from wording, so it is shown apart and called a guess.
 */
export function looseNotes(here, { now = Date.now(), onlyHere = false } = {}) {
  const notes = new Map();
  for (const { folder, home } of checkouts(here, { onlyHere })) {
    const project = projectName(home);
    for (const { runId, dir } of runFolders(folder)) {
      const day = /^(\d{4})(\d{2})(\d{2})-/.exec(runId);
      if (!day || now - Date.UTC(day[1], day[2] - 1, day[3]) > LOOSE_NOTE_DAYS * 86_400_000) continue;
      for (const line of readPlainFile(join(dir, 'checkpoint.md')).split('\n')) {
        if (!LOOSE_NOTE.test(line)) continue;
        const text = plain(line).replace(/^[-*]\s*/, '').slice(0, 220);
        notes.set(JSON.stringify([home, runId, text]), { project, runId, text });
      }
    }
  }
  return [...notes.values()];
}

/** The one item an id names. Refuses to choose between two. */
export function findWaiting(here, id) {
  const wanted = String(id ?? '').trim().toLowerCase();
  if (!/^[a-f0-9]{4,20}(?:-\d+)?$/.test(wanted)) {
    throw new Error('name the item by its id, as "plumb inbox" prints it: plumb answer <id> "your answer"');
  }
  const waiting = waitingItems(here);
  const matches = waiting.filter((item) => item.fullId.startsWith(wanted) || item.entryId.startsWith(wanted));
  if (matches.length === 0) throw new Error(`nothing waiting has the id ${wanted}. Run "plumb inbox" to see the list.`);
  if (matches.length > 1) {
    throw new Error(`${matches.length} items match ${wanted}; use one of these: ${matches.map((item) => `${item.fullId} (${item.project} / ${item.runId})`).join(', ')}`);
  }
  // As the inbox shows it, with everything one answer settles.
  return withoutRepeats(waiting).find((item) => item.decision === matches[0].decision);
}
