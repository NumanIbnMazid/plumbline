import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ledgerReport } from './budget.mjs';
import { HEALTH_ICON, liveAgents } from './events.mjs';
import { readPlan } from './plan.mjs';
import { readQueue } from './queue.mjs';
import { readFindings, readLedger, readRun } from './runs.mjs';

const UNIT = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SECTION_STATE = {
  Done: 'done',
  'In flight': 'in-flight',
  'Not started': 'not-started',
};

/**
 * One evidence-only model for the observatory and run detail.
 *
 * A unit is never called verified because a later run-wide gate passed. Only a
 * queue record naming that exact unit can supply that link. Gate events use
 * their object field for the gate name, so treating it as a unit would make a
 * planned unit named "tests" inherit unrelated run-wide evidence. Older
 * records therefore say "not recorded" instead of borrowing confidence.
 */
export function buildRunProgress(dir, { run = readRun(dir), now = Date.now() } = {}) {
  const plan = readPlan(dir).units.filter((unit) => unit && UNIT.test(String(unit.slug ?? '')));
  const checkpoint = readCheckpointUnits(dir);
  const queue = latestByUnit(readQueue(dir));
  const findings = run?.findings ?? readFindings(dir);
  const ledgerLines = readLedger(dir);

  const units = plan.map((unit) => {
    const checkpointItem = checkpoint.get(unit.slug);
    const queueItem = queue.get(unit.slug);
    const unitFindings = findings.filter((finding) => finding.unit === unit.slug);
    const queueGate = gateFromQueue(queueItem);
    const gate = queueGate ?? { status: 'not-recorded', names: [], source: null };
    const commit = queueItem?.commit ?? checkpointItem?.commit ?? null;
    const state = checkpointItem?.state ?? (queueItem?.event === 'landed' ? 'done' : 'planned');
    return {
      unit: unit.slug,
      role: unit.role || 'unassigned',
      state,
      gate,
      findings: unitFindings.map(({ name, role, excerpt, ts, ambiguous }) => ({ name, role, excerpt, ts, ambiguous })),
      commit,
      summary: checkpointItem?.text ?? '',
      sources: {
        state: checkpointItem ? 'checkpoint.md' : queueItem?.event === 'landed' ? 'queue.jsonl' : 'plan.json',
        role: 'plan.json',
        gate: gate.source,
        findings: unitFindings.map((finding) => `findings/${finding.name}`),
        commit: queueItem?.commit ? 'queue.jsonl' : checkpointItem?.commit ? 'checkpoint.md' : null,
      },
    };
  });

  const agents = (run?.agents ?? liveAgents(dir, { now })).map((agent) => ({
    ...agent,
    icon: HEALTH_ICON[agent.health] ?? HEALTH_ICON.critical,
    source: 'events.jsonl',
  }));
  const report = ledgerReport(ledgerLines);

  return {
    schemaVersion: 1,
    goal: run?.goal ?? '',
    goalSource: 'manifest.json',
    units,
    counts: units.reduce(
      (counts, unit) => ({ ...counts, [unit.state]: (counts[unit.state] ?? 0) + 1 }),
      { done: 0, 'in-flight': 0, 'not-started': 0, planned: 0 },
    ),
    agents,
    ledger: {
      ...report,
      entries: ledgerLines,
      costRecorded: report.recorded > 0,
      costPartial: report.partial,
      pricedEntries: report.recorded,
      unpricedEntries: report.unpriced,
      source: 'budget.jsonl',
    },
    sources: ['manifest.json', 'plan.json', 'checkpoint.md', 'queue.jsonl', 'events.jsonl', 'budget.jsonl'],
  };
}

function readCheckpointUnits(dir) {
  const file = join(dir, 'checkpoint.md');
  if (!existsSync(file)) return new Map();
  const found = new Map();
  let section = null;
  let current = null;

  const finish = () => {
    if (!current) return;
    const text = current.parts.join(' ').replace(/\s+/g, ' ').trim();
    const match = /\b(?:commit|merge)\s+`?([0-9a-f]{7,40})`?/i.exec(text);
    found.set(current.unit, {
      state: SECTION_STATE[current.section],
      text,
      commit: match?.[1] ?? null,
    });
    current = null;
  };

  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const heading = /^##\s+(.+)$/.exec(line);
    if (heading) {
      finish();
      section = SECTION_STATE[heading[1].trim()] ? heading[1].trim() : null;
      continue;
    }
    const item = /^[-*]\s+\[([^\]]+)\]\s*(.*)$/.exec(line);
    if (section && item && UNIT.test(item[1])) {
      finish();
      current = { unit: item[1], section, parts: [item[2]] };
      continue;
    }
    if (current && /^\s{2,}\S/.test(line)) current.parts.push(line.trim());
    else if (/^[-*]\s+/.test(line)) finish();
  }
  finish();
  return found;
}

function latestByUnit(entries) {
  const latest = new Map();
  for (const entry of entries) {
    if (UNIT.test(String(entry.unit ?? ''))) latest.set(entry.unit, entry);
  }
  return latest;
}

function gateFromQueue(entry) {
  if (!entry) return null;
  if (entry.event === 'landed') {
    if (!Array.isArray(entry.gates) || entry.gates.length === 0) return null;
    const valid = entry.gates.every(
      (gate) => gate && typeof gate.gate === 'string' && gate.gate.trim() && typeof gate.ok === 'boolean',
    );
    if (!valid) return null;
    const failed = entry.gates.filter((gate) => !gate.ok);
    return {
      status: failed.length === 0 ? 'pass' : 'fail',
      names: (failed.length === 0 ? entry.gates : failed).map((gate) => gate.gate),
      source: 'queue.jsonl',
    };
  }
  if (entry.event === 'evicted' && entry.reason === 'gate') {
    const names = Array.isArray(entry.gates)
      ? entry.gates.filter((gate) => typeof gate === 'string' && gate.trim())
      : [];
    return { status: 'fail', names, source: 'queue.jsonl' };
  }
  return null;
}
