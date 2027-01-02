import { join, relative } from 'node:path';
import { listClaims } from './claims.mjs';
import { classifyTree } from './reconcile.mjs';
import { findRun } from './runs.mjs';
import { safeReadFile } from './safe-fs.mjs';

const PLACEHOLDER = /^\(?(?:fill in during planning|nothing yet|nothing|none|n\/a)\)?\.?$/i;

function parseSections(text) {
  const sections = {
    Done: [],
    'In flight': [],
    'Not started': [],
    Assumptions: [],
    'Resume here': [],
  };
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const heading = /^##\s+(.*)$/.exec(raw);
    if (heading) {
      const name = heading[1].trim();
      current = name in sections ? name : null;
      continue;
    }
    if (!current) continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (current === 'Resume here') {
      sections[current].push(trimmed);
      continue;
    }
    const bullet = /^(?:[-*]|\d+\.)\s+(.*)$/.exec(raw);
    if (bullet) {
      const value = bullet[1].replace(/^\[[ xX]\]\s*/, '').trim();
      if (PLACEHOLDER.test(value)) continue;
      sections[current].push(value);
    } else if (/^\s{2,}\S/.test(raw) && sections[current].length > 0) {
      sections[current][sections[current].length - 1] += ` ${trimmed}`;
    } else if (!PLACEHOLDER.test(trimmed)) {
      sections[current].push(trimmed);
    }
  }
  return sections;
}

/**
 * One tool-neutral handoff brief assembled directly from plain run files (D8).
 *
 * Switching tools mid-run — Claude Code to Codex, Cursor to Gemini, or a fresh
 * session after a limit — should require pasting or reading one short brief,
 * never reconstructing state from chat history.
 */
export function buildHandoff(paths, runId) {
  const run = findRun(paths, runId);
  const checkpointFile = join(run.dir, 'checkpoint.md');
  const sections = parseSections(
    safeReadFile(run.dir, checkpointFile, { encoding: 'utf8', missingValue: '' }),
  );
  const claims = listClaims(run.dir);
  const tree = classifyTree(paths.root, run.dir);
  const treePaths = (tree.paths ?? []).map((entry) =>
    typeof entry === 'string' ? entry : `${entry.path} (${entry.why})`,
  );
  const openAttention = (run.attention ?? []).filter((entry) => entry.level !== 'A0');

  return {
    schemaVersion: 1,
    runId: run.runId,
    goal: run.goal,
    ticket: run.ticket || '',
    mode: run.mode,
    state: run.state,
    checkpointPath: relative(paths.root, checkpointFile),
    completed: sections.Done,
    current: sections['In flight'],
    remaining: sections['Not started'],
    nextAction: sections['Resume here'].join(' ') || 'Read checkpoint.md and take the first open item.',
    openAttention: openAttention.map((entry) => ({
      level: entry.level,
      question: entry.question,
      needed: entry.needed,
      recommendation: entry.recommendation,
    })),
    claims: claims.map((claim) => ({
      unit: claim.unit,
      agent: claim.agent,
      files: claim.files,
      expiresIn: claim.expiresIn,
    })),
    assumptions: sections.Assumptions,
    tree: {
      state: tree.state,
      reason: tree.reason ?? '',
      paths: treePaths,
    },
  };
}

export function renderHandoff(handoff) {
  const lines = [
    `Handoff brief — ${handoff.runId} (${handoff.state}, ${handoff.mode})`,
    `Goal: ${handoff.goal}${handoff.ticket ? ` (${handoff.ticket})` : ''}`,
    `Checkpoint: ${handoff.checkpointPath}`,
    `Next action: ${handoff.nextAction}`,
    '',
  ];

  const list = (title, items, format = (item) => item) => {
    lines.push(`${title}:`);
    if (items.length === 0) lines.push('  - none');
    else for (const item of items) lines.push(`  - ${format(item)}`);
    lines.push('');
  };

  list('Completed work', handoff.completed);
  list('Current work', handoff.current);
  list('Remaining work', handoff.remaining);
  list(
    'Open owner decisions',
    handoff.openAttention,
    (item) => `[${item.level}] ${item.question}${item.needed ? ` (needed: ${item.needed})` : ''}`,
  );
  list(
    'Active claims',
    handoff.claims,
    (claim) => `${claim.unit} (${claim.agent}, expires in ${claim.expiresIn}m): ${claim.files.join(', ')}`,
  );
  list('Assumptions', handoff.assumptions);

  const treeNote = handoff.tree.state === 'clean'
    ? 'clean'
    : `${handoff.tree.state}${handoff.tree.paths.length ? ` (${handoff.tree.paths.slice(0, 8).join(', ')})` : ''}`;
  lines.push(`Working tree: ${treeNote}`);
  lines.push(`Before editing, read .plumbline/core/00-golden-rules.md, .plumbline/project/, and ${handoff.checkpointPath}.`);
  return lines.join('\n');
}
