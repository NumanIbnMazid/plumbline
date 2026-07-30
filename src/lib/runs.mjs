import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The commit HEAD points at, or null outside a git repository. */
function headCommit(root) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

export function stamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

export function dayStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

export function createRun(paths, { slug, ticket = '', goal = '', mode = 'M2', ceilings }) {
  if (!SLUG.test(slug)) {
    throw new Error('run slug must be lowercase kebab-case, e.g. export-hardening');
  }
  if (!['M0', 'M1', 'M2'].includes(mode)) {
    throw new Error('run mode must be M0, M1, or M2');
  }
  if (!goal.trim()) {
    throw new Error('a run needs a goal — an unnamed run cannot be resumed by a stranger');
  }
  const runId = `${dayStamp()}-${slug}`;
  const dir = join(paths.runs, runId);
  if (existsSync(dir)) {
    throw new Error(`run already exists: ${runId} (pick another slug)`);
  }
  mkdirSync(dir, { recursive: true });

  const manifest = {
    runId,
    mode,
    ticket,
    goal,
    started: stamp(),
    ceilings: {
      maxCostUsd: ceilings?.maxCostUsd ?? 25,
      maxHours: ceilings?.maxHours ?? 8,
      maxIterations: ceilings?.maxIterations ?? 40,
    },
    windDownAtPct: ceilings?.windDownPct ?? 80,
    // Where the tree stood when the run opened. Without it, "what did this run
    // change" has no answer after the fact — only "what is uncommitted right
    // now", which is a different and much less useful question. Best effort:
    // a project need not be a git repository.
    baseCommit: headCommit(paths.root),
    models: { planningReview: 'frontier', implementation: 'mid', mechanical: 'cheap' },
  };
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  writeFileSync(
    join(dir, 'checkpoint.md'),
    [
      '## Goal',
      `${goal}${ticket ? ` (${ticket})` : ''}`,
      '',
      '## Done',
      '',
      '## In flight',
      '',
      '## Not started',
      '- (fill in during planning)',
      '',
      '## Assumptions',
      '',
      '## Resume here',
      'Read the rule surface from disk, then take the first "Not started" item.',
      '',
    ].join('\n'),
  );
  writeFileSync(join(dir, 'journal.md'), `# Run journal — ${runId}\n${stamp()} run created (${mode})\n`);
  writeFileSync(join(dir, 'budget.jsonl'), '');
  writeFileSync(join(dir, 'verification.jsonl'), '');
  return { runId, dir, manifest };
}

export function appendJournal(dir, line) {
  appendFileSync(join(dir, 'journal.md'), `${stamp()} ${line}\n`);
}

export function appendBudget(dir, entry) {
  appendFileSync(join(dir, 'budget.jsonl'), `${JSON.stringify({ ts: stamp(), ...entry })}\n`);
}

export function appendVerification(dir, entry) {
  appendFileSync(join(dir, 'verification.jsonl'), `${JSON.stringify({ ts: stamp(), ...entry })}\n`);
}

function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/** Count list items under each checkpoint heading. */
export function parseCheckpoint(text) {
  const sections = { Done: 0, 'In flight': 0, 'Not started': 0 };
  let current = null;
  for (const line of text.split('\n')) {
    const heading = /^##\s+(.*)$/.exec(line);
    if (heading) {
      current = heading[1].trim();
      continue;
    }
    if (current && current in sections && /^\s*(?:[-*]|\d+\.)\s+\S/.test(line)) {
      if (/\(fill in during planning\)|\(nothing yet\)/.test(line)) continue;
      sections[current] += 1;
    }
  }
  return {
    done: sections.Done,
    inflight: sections['In flight'],
    notStarted: sections['Not started'],
  };
}

export function parseAttention(text) {
  const entries = [];
  const blocks = text.split(/^##\s+/m).slice(1);
  for (const block of blocks) {
    const header = /^\[(A[012])\]\s*(.*?)\s*(?:\s{2,}|\n)/.exec(block) ?? [];
    const level = header[1];
    if (!level) continue;
    const field = (label) => {
      const match = new RegExp(`^${label}:\\s*(.*)$`, 'm').exec(block);
      return match ? match[1].trim() : '';
    };
    const tsMatch = /(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/.exec(block);
    entries.push({
      level,
      question: (header[2] ?? '').trim(),
      why: field('WHY IT MATTERS'),
      recommendation: field('RECOMMENDATION'),
      needed: field('NEEDED FROM YOU'),
      ts: tsMatch ? tsMatch[1] : '',
    });
  }
  return entries;
}

export function writeAttention(dir, entry) {
  const body = [
    `## [${entry.level}] ${entry.question}   ${stamp()}`,
    `WHY IT MATTERS: ${entry.why}`,
    `RECOMMENDATION: ${entry.recommendation ?? ''}`,
    `ALTERNATIVES: ${entry.alternatives ?? ''}`,
    `NEEDED FROM YOU: ${entry.needed}`,
    `PARKED: ${entry.parked ?? ''}`,
    `CONTINUING: ${entry.continuing ?? ''}`,
    '',
  ].join('\n');
  appendFileSync(join(dir, 'ATTENTION.md'), `\n${body}`);
}

/**
 * Lessons a run learned, and whether the owner has promoted them.
 *
 * Knowledge used to die with the run: the next one rediscovered that these
 * tests need a running database, that a directory is generated, that an
 * approach was already tried and abandoned. The run records candidates; only
 * the owner moves one into the rule surface.
 *
 * The two-step is the whole design. An agent that edits its own rules is how
 * governance erodes — noise accumulates, and one wrong lesson becomes permanent
 * policy that every future session obeys. So a run proposes and a human
 * promotes, and `.plumbline/project/` keeps meaning "what the owner decided".
 */
export function appendLesson(dir, { text, why = '' }) {
  appendFileSync(join(dir, 'lessons.jsonl'), `${JSON.stringify({ ts: stamp(), text, why, promoted: false })}\n`);
}

export function readLessons(dir) {
  return readJsonl(join(dir, 'lessons.jsonl')).map((line, index) => ({
    index,
    ts: line.ts ?? '',
    text: typeof line.text === 'string' ? line.text : '',
    why: typeof line.why === 'string' ? line.why : '',
    promoted: line.promoted === true,
  }));
}

/** Rewrite the ledger with one entry marked promoted. */
export function markLessonPromoted(dir, index) {
  const lessons = readLessons(dir);
  if (!lessons[index]) return false;
  lessons[index].promoted = true;
  writeFileSync(
    join(dir, 'lessons.jsonl'),
    `${lessons.map(({ index: _drop, ...entry }) => JSON.stringify(entry)).join('\n')}\n`,
  );
  return true;
}

export function readRun(dir) {
  const manifestFile = join(dir, 'manifest.json');
  if (!existsSync(manifestFile)) return null;
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  } catch {
    return null;
  }
  const checkpointFile = join(dir, 'checkpoint.md');
  const progress = existsSync(checkpointFile)
    ? parseCheckpoint(readFileSync(checkpointFile, 'utf8'))
    : { done: 0, inflight: 0, notStarted: 0 };

  const budgetLines = readJsonl(join(dir, 'budget.jsonl'));
  const spentUsd = budgetLines.reduce((sum, line) => sum + (Number(line.costUsd) || 0), 0);
  const tokens = budgetLines.reduce((sum, line) => sum + (Number(line.tokens) || 0), 0);
  const ceiling = Number(manifest?.ceilings?.maxCostUsd) || 0;
  const pct = ceiling > 0 ? Math.min(100, (spentUsd / ceiling) * 100) : 0;

  const attentionFile = join(dir, 'ATTENTION.md');
  const attention = existsSync(attentionFile)
    ? parseAttention(readFileSync(attentionFile, 'utf8'))
    : [];

  const gates = readJsonl(join(dir, 'verification.jsonl')).map((line) => ({
    gate: line.gate ?? 'gate',
    ok: line.ok === true,
    ts: line.ts ?? '',
  }));

  // The journal is the only durable record of a resume: the watchdog writes a
  // line each time a usage limit forced it to wait and relaunch.
  const journalFile = join(dir, 'journal.md');
  const resumes = existsSync(journalFile)
    ? (readFileSync(journalFile, 'utf8').match(/watchdog: usage limit/g) ?? []).length
    : 0;

  // The supervisor's heartbeat is what distinguishes "running right now" from
  // "stopped hours ago with work outstanding" — a distinction the owner cares
  // about more than any other on the dashboard.
  let supervisor = null;
  const beatFile = join(dir, 'heartbeat.json');
  if (existsSync(beatFile)) {
    try {
      supervisor = JSON.parse(readFileSync(beatFile, 'utf8'));
    } catch {
      supervisor = null;
    }
  }
  const attempts = budgetLines.filter((line) => typeof line.unit === 'string' && line.unit.startsWith('attempt ')).length;
  const costRecorded = budgetLines.some((line) => line.costRecorded === true || Number(line.costUsd) > 0);

  const lessons = readLessons(dir);
  const complete = existsSync(join(dir, 'completion.json'));
  // Only A1 parks. An A0 is a note that says "keep working" — treating it as
  // attention labelled a resolved decision as though it were still blocking,
  // which teaches the owner to skim the queue that exists to be read.
  const state = complete
    ? 'complete'
    : attention.some((entry) => entry.level === 'A2')
      ? 'stopped'
      : attention.some((entry) => entry.level === 'A1')
        ? 'parked'
        : 'active';

  let lastActivity = manifest.started ?? '';
  for (const name of ['journal.md', 'checkpoint.md', 'budget.jsonl', 'ATTENTION.md']) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    const mtime = stamp(statSync(file).mtime);
    if (mtime > lastActivity) lastActivity = mtime;
  }

  return {
    runId: manifest.runId,
    mode: manifest.mode,
    baseCommit: manifest.baseCommit ?? null,
    ticket: manifest.ticket ?? '',
    goal: manifest.goal ?? '',
    started: manifest.started ?? '',
    state,
    progress,
    budget: {
      spentUsd: Number(spentUsd.toFixed(2)),
      pct: Number(pct.toFixed(1)),
      tokens,
      // Distinguish "spent nothing" from "nobody recorded it" — reporting an
      // unrecorded ledger as $0 would quietly imply a run was free.
      costRecorded,
    },
    attention,
    lessons,
    gates,
    resumes,
    attempts,
    supervisor,
    lastActivity,
    dir,
  };
}

export function listRuns(paths) {
  if (!existsSync(paths.runs)) return [];
  return readdirSync(paths.runs)
    .map((name) => readRun(join(paths.runs, name)))
    .filter(Boolean)
    .sort((a, b) => (a.runId < b.runId ? 1 : -1));
}

export function runStats(runs, now = new Date()) {
  const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const recent = runs.filter((run) => {
    const started = new Date((run.started ?? '').replace(' ', 'T'));
    return !Number.isNaN(started.getTime()) && started >= cutoff;
  });
  const gates = recent.flatMap((run) => run.gates);
  const passed = gates.filter((gate) => gate.ok).length;
  return {
    runs7d: recent.length,
    resumes7d: recent.reduce((sum, run) => sum + (run.resumes ?? 0), 0),
    spendUsd7d: Number(recent.reduce((sum, run) => sum + run.budget.spentUsd, 0).toFixed(2)),
    gatePassRate: gates.length ? Number((passed / gates.length).toFixed(2)) : null,
    attentionOpen: runs.filter((run) => run.attention.length > 0).length,
  };
}

export function findRun(paths, runId) {
  const dir = join(paths.runs, runId);
  const run = readRun(dir);
  if (!run) throw new Error(`no run named ${runId} under ${paths.runs}`);
  return run;
}
