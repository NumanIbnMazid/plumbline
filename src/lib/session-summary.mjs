import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRun, readLedger } from './runs.mjs';
import { runDiff } from './run-diff.mjs';
import { parseStamp } from './time.mjs';

const SOURCES = {
  manifest: 'manifest.json',
  checkpoint: 'checkpoint.md',
  completion: 'completion.json',
  verification: 'verification.jsonl',
  decisions: 'decisions.jsonl',
  lessons: 'lessons.jsonl',
  attention: 'ATTENTION.md',
  budget: 'budget.jsonl',
  findings: 'findings/',
};

function json(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function checkpointSections(text) {
  const result = { Done: [], 'In flight': [], 'Not started': [] };
  let current = null;
  let item = null;
  for (const raw of text.split(/\r?\n/)) {
    const heading = /^##\s+(.*)$/.exec(raw);
    if (heading) {
      current = heading[1].trim();
      item = null;
      continue;
    }
    if (!(current in result)) continue;
    const bullet = /^(?:[-*]|\d+\.)\s+(.*)$/.exec(raw);
    if (bullet) {
      const textValue = bullet[1].replace(/^\[[ xX]\]\s*/, '').trim();
      if (/^\((?:fill in during planning|nothing yet)\)$/.test(textValue)) continue;
      item = { text: textValue, source: SOURCES.checkpoint };
      result[current].push(item);
      continue;
    }
    if (item && /^\s{2,}\S/.test(raw)) item.text += ` ${raw.trim()}`;
  }
  return result;
}

function threshold(since) {
  if (!since) return null;
  const ms = parseStamp(since);
  if (ms === null) throw new Error('since must be a timestamp like 2026-08-03 01:30:00');
  return ms;
}

function after(items, sinceMs) {
  if (sinceMs === null) return items;
  return items.filter((item) => {
    const ms = parseStamp(item.ts);
    return ms !== null && ms > sinceMs;
  });
}

function outcome(run, completion) {
  if (completion) {
    return {
      status: completion.state ?? 'complete',
      detail: completion.reason ?? 'completion recorded',
      completedAt: completion.completedAt ?? '',
      source: SOURCES.completion,
    };
  }
  const source = ['parked', 'stopped'].includes(run.state) ? SOURCES.attention : SOURCES.manifest;
  const detail = run.state === 'parked'
    ? 'waiting on owner attention while independent work may continue'
    : run.state === 'stopped'
      ? 'stopped because owner attention is required'
      : 'run remains open';
  return { status: run.state, detail, completedAt: '', source };
}

function sourced(items, source, select) {
  return items.map((item) => ({ ...select(item), source }));
}

/** Build the single versioned model consumed by text, JSON, close, dashboard, and notifications. */
export async function buildSessionSummary(paths, runId, { since = '' } = {}) {
  const sinceMs = threshold(since);
  const run = findRun(paths, runId);
  const checkpointFile = join(run.dir, SOURCES.checkpoint);
  const sections = checkpointSections(existsSync(checkpointFile) ? readFileSync(checkpointFile, 'utf8') : '');
  const completionFile = join(run.dir, SOURCES.completion);
  const completion = json(completionFile);
  const completionMs = parseStamp(completion?.completedAt);
  const completionInWindow = sinceMs === null || (completionMs !== null && completionMs > sinceMs);
  const decisions = after(run.decisions ?? [], sinceMs);
  const lessons = after(run.lessons ?? [], sinceMs);
  const attention = run.attention ?? [];
  const findings = after(run.findings ?? [], sinceMs);
  const gates = after(run.gates ?? [], sinceMs);
  const ledger = after(readLedger(run.dir), sinceMs);
  const pricedEntries = ledger.filter((line) => line.costRecorded).length;
  const unpricedEntries = ledger.length - pricedEntries;
  const costRecorded = pricedEntries > 0;
  const costPartial = costRecorded && unpricedEntries > 0;
  const spentUsd = Number(ledger.reduce((sum, line) => sum + (line.costRecorded ? line.costUsd : 0), 0).toFixed(2));
  const tokens = ledger.reduce((sum, line) => sum + line.tokens, 0);
  const summaryRun = {
    runId: run.runId,
    goal: run.goal,
    state: run.state,
    started: run.started,
    baseCommit: run.baseCommit,
    since: since || '',
    source: SOURCES.manifest,
  };

  return {
    schemaVersion: 1,
    run: summaryRun,
    outcome: outcome(
      run,
      completion ?? (existsSync(completionFile)
        ? { state: run.state, reason: 'completion record is unreadable' }
        : null),
    ),
    window: since
      ? { since, label: `after ${since}`, source: '--since input' }
      : { since: '', label: `whole run from ${run.started}`, source: SOURCES.manifest },
    finished: {
      items: sections.Done,
      absent: sections.Done.length === 0,
      scope: 'current checkpoint snapshot',
      source: SOURCES.checkpoint,
    },
    changes: await runDiff(paths.root, summaryRun, { since }),
    verification: {
      passed: sourced(gates.filter((gate) => gate.ok), SOURCES.verification, (gate) => ({ gate: gate.gate, ts: gate.ts })),
      failed: sourced(gates.filter((gate) => !gate.ok), SOURCES.verification, (gate) => ({ gate: gate.gate, ts: gate.ts })),
      absent: gates.length === 0,
      closingEvidence: completionInWindow && completion?.evidence
        ? { ...completion.evidence, kind: completion.evidence.source, source: SOURCES.completion }
        : null,
      source: SOURCES.verification,
    },
    findings: {
      items: findings.map((entry) => ({
        ts: entry.ts,
        role: entry.role,
        unit: entry.unit,
        excerpt: entry.excerpt,
        source: `findings/${entry.name}`,
      })),
      absent: findings.length === 0,
      source: SOURCES.findings,
    },
    decisions: {
      items: sourced(decisions, SOURCES.decisions, (entry) => ({
        ts: entry.ts, question: entry.question, choice: entry.choice,
        reason: entry.reason, evidence: entry.evidence,
      })),
      absent: decisions.length === 0,
      source: SOURCES.decisions,
    },
    lessons: {
      items: sourced(lessons, SOURCES.lessons, (entry) => ({
        ts: entry.ts, text: entry.text, why: entry.why, promoted: entry.promoted,
      })),
      absent: lessons.length === 0,
      source: SOURCES.lessons,
    },
    attention: {
      items: sourced(attention, SOURCES.attention, (entry) => ({
        ts: entry.ts, level: entry.level, question: entry.question,
        why: entry.why, needed: entry.needed,
      })),
      absent: attention.length === 0,
      scope: 'current open snapshot',
      source: SOURCES.attention,
    },
    remaining: {
      inflight: sections['In flight'],
      notStarted: sections['Not started'],
      absent: sections['In flight'].length + sections['Not started'].length === 0,
      scope: 'current checkpoint snapshot',
      source: SOURCES.checkpoint,
    },
    cost: {
      recorded: costRecorded,
      partial: costPartial,
      pricedEntries,
      unpricedEntries,
      spentUsd,
      tokens,
      entries: ledger.length,
      label: costRecorded
        ? `$${spentUsd.toFixed(2)} recorded${costPartial ? ` (partial: ${pricedEntries}/${ledger.length} entries priced)` : ''}${tokens ? `, ${tokens.toLocaleString('en-US')} tokens` : ''}`
        : `unrecorded${tokens ? `; ${tokens.toLocaleString('en-US')} tokens recorded without cost` : ''}`,
      source: SOURCES.budget,
    },
    sources: [
      ...Object.values(SOURCES),
      ...findings.map((entry) => `findings/${entry.name}`),
      'manifest.json (baseCommit) + Git history',
    ],
  };
}

function plain(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sourceLabel(value) {
  return String(value ?? '').replace(
    /[%\[\]\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g,
    (character) => [...Buffer.from(character)].map((byte) => `%${byte.toString(16).padStart(2, '0').toUpperCase()}`).join(''),
  );
}

const withSource = (value, source) => `${value} [source: ${sourceLabel(source)}]`;
const line = (label, value, source) => withSource(`${label}: ${plain(value)}`, source);
const absent = (source) => withSource('  - none recorded', source);

/** Render one outcome-first page. Every non-empty line ends in its source. */
export function renderSessionSummary(summary) {
  const lines = [
    line('Outcome', `${summary.outcome.status}${summary.outcome.detail ? ` — ${summary.outcome.detail}` : ''}`, summary.outcome.source),
    line('Goal', summary.run.goal, summary.run.source),
    line('Window', summary.window.label, summary.window.source),
    line('Finished', summary.finished.scope, summary.finished.source),
  ];
  lines.push(...(summary.finished.items.length
    ? summary.finished.items.map((item) => withSource(`  - ${plain(item.text)}`, item.source))
    : [absent(summary.finished.source)]));

  lines.push(line('Changes', summary.changes.summary || summary.changes.unavailable || 'none recorded', summary.changes.source));
  for (const commit of summary.changes.commits) {
    lines.push(withSource(`  - commit ${plain(commit.sha.slice(0, 8))} ${plain(commit.subject)}`, commit.source));
  }
  for (const file of summary.changes.files) {
    lines.push(withSource(`  - ${plain(file.status)} ${plain(file.path)}`, file.source));
  }

  const closing = summary.verification.closingEvidence;
  const closingLabel = closing?.kind === 'ran'
    ? '; closing gates ran here and passed'
    : closing?.kind === 'recorded'
      ? `; closing used passing evidence recorded ${closing.ageMinutes}m earlier`
      : '';
  lines.push(line('Verification', summary.verification.absent ? 'none recorded' : `${summary.verification.passed.length} passed, ${summary.verification.failed.length} failed${closingLabel}`, closingLabel ? `${summary.verification.source} + ${closing.source}` : summary.verification.source));
  for (const gate of [...summary.verification.passed, ...summary.verification.failed]) {
    const result = summary.verification.passed.includes(gate) ? 'pass' : 'FAIL';
    lines.push(withSource(`  - ${result} ${plain(gate.gate)}${gate.ts ? ` at ${plain(gate.ts)}` : ''}`, gate.source));
  }

  lines.push(line('Findings', summary.findings.absent ? 'none recorded' : `${summary.findings.items.length} recorded`, summary.findings.source));
  for (const finding of summary.findings.items) {
    lines.push(withSource(`  - ${plain(finding.role)}/${plain(finding.unit)}${finding.excerpt ? ` — ${plain(finding.excerpt)}` : ''}`, finding.source));
  }

  lines.push(line('Decisions', summary.decisions.absent ? 'none recorded' : `${summary.decisions.items.length} recorded`, summary.decisions.source));
  for (const decision of summary.decisions.items) {
    lines.push(withSource(`  - ${plain(decision.choice)} — ${plain(decision.reason)}`, decision.source));
  }

  lines.push(line('Lessons', summary.lessons.absent ? 'none recorded' : `${summary.lessons.items.length} recorded`, summary.lessons.source));
  for (const lesson of summary.lessons.items) {
    lines.push(withSource(`  - ${plain(lesson.text)}${lesson.why ? ` — ${plain(lesson.why)}` : ''}`, lesson.source));
  }

  lines.push(line('Owner attention', `${summary.attention.scope}; ${summary.attention.absent ? 'none recorded' : `${summary.attention.items.length} open`}`, summary.attention.source));
  for (const item of summary.attention.items) {
    lines.push(withSource(`  - [${plain(item.level)}] ${plain(item.question)} — ${plain(item.needed)}`, item.source));
  }

  lines.push(line('Remaining', summary.remaining.scope, summary.remaining.source));
  if (summary.remaining.absent) lines.push(absent(summary.remaining.source));
  for (const item of summary.remaining.inflight) lines.push(withSource(`  - in flight: ${plain(item.text)}`, item.source));
  for (const item of summary.remaining.notStarted) lines.push(withSource(`  - not started: ${plain(item.text)}`, item.source));
  lines.push(line('Cost', summary.cost.label, summary.cost.source));
  return lines.join('\n');
}
