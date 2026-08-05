import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseStamp, stamp } from './time.mjs';
import { safeAppendFile } from './safe-fs.mjs';
import { readToolTelemetry } from './tool-telemetry.mjs';
import { SIGNATURE, normalizeSource } from './provenance.mjs';

/**
 * What a run's agents actually did, moment by moment.
 *
 * Everything else a run records is written *after* something finished: the
 * checkpoint, the ledger, the gate log. Nothing knew that a worker had started,
 * that a skill had loaded, that a role had rotated, or — most useful of all —
 * that an agent had gone quiet twenty minutes ago.
 *
 * That single absence blocked five separate things at once: the status line,
 * the dashboard observatory, per-agent health, the full ledger, and useful
 * notifications. All five want the same data. So there is one writer and many
 * readers, rather than five implementations that drift apart.
 */

/**
 * The vocabulary, fixed on purpose.
 *
 * A free-text event log becomes unreadable within a week, and an unreadable log
 * is indistinguishable from no log. An unknown verb is refused with the list
 * rather than accepted and quietly ignored by every reader.
 */
export const VERBS = [
  'spawn', // a worker started
  'claim', // a unit took ownership of files
  'finding', // a worker recorded what it found
  'handoff', // work passed between agents, tools, or sessions
  'rotate', // role, skill, or model tier changed
  'skill', // a skill was loaded into a context
  'gate', // a verification gate executed
  'spend', // cost or tokens were recorded
  'decide', // a decision was taken without the owner
  'attention', // an escalation was raised
  'winddown', // a budget threshold was reached
  'idle', // a worker finished its turn and is waiting
  'done', // a worker finished for good
];

/** Verbs after which an agent is no longer doing anything. */
const FINISHED = new Set(['idle', 'done']);

/**
 * Health, and the thresholds behind it.
 *
 * `critical` is about silence rather than failure: an agent that has not
 * emitted anything for five minutes is the one an owner most wants flagged,
 * because it is the state no error message will ever announce. The cost and
 * duration thresholds are per *worker*, not per run — a single worker past
 * either is worth a glance even when the run as a whole is fine.
 */
export const HEALTH_DEFAULTS = {
  staleMs: 5 * 60 * 1000,
  warnCostUsd: 0.4,
  warnMs: 90 * 1000,
};

export const HEALTH_ICON = { healthy: '🟢', warning: '🟡', critical: '🔴', finished: '⚪' };

export const VERB_ICON = {
  spawn: '🧭',
  claim: '🔒',
  finding: '🤝',
  handoff: '🤝',
  rotate: '🔁',
  skill: '🎓',
  gate: '⚖',
  spend: '💰',
  decide: '🧠',
  attention: '⚠',
  idle: '💤',
  done: '✅',
};

export function eventsFile(dir) {
  return join(dir, 'events.jsonl');
}

/**
 * Append one event.
 *
 * Numeric fields are normalised rather than trusted: a reader that has to guard
 * against `"12"` and `NaN` at every use site will eventually forget one, and a
 * cost that silently reads as `NaN` poisons a total without failing anything.
 */
export function appendEvent(dir, entry = {}) {
  const verb = String(entry.verb ?? '').trim();
  if (!VERBS.includes(verb)) {
    throw new Error(`unknown event verb ${JSON.stringify(verb)}; use one of: ${VERBS.join(' ')}`);
  }
  const line = {
    ts: entry.ts ?? stamp(),
    verb,
    actor: text(entry.actor) || 'orchestrator',
    agentId: text(entry.agentId) || 'main',
    object: text(entry.object),
    detail: text(entry.detail),
    // Whether Plumbline caused this or merely watched it happen. Recorded at
    // the write, never inferred at render: the signature is only worth
    // anything if it cannot be attached to work Plumbline had no hand in.
    source: normalizeSource(entry.source),
  };
  // Who spawned this agent. Optional, because most tools do not tell us — but
  // where it is known, it is the only way the log records the *shape* of the
  // run rather than just its activity.
  const parent = text(entry.parent);
  if (parent) line.parent = parent;
  for (const key of ['tokens', 'costUsd', 'ms']) {
    const value = number(entry[key]);
    if (value !== null) line[key] = value;
  }
  for (const key of ['tool', 'model', 'skill']) {
    const value = text(entry[key]);
    if (value) line[key] = value;
  }
  safeAppendFile(dir, eventsFile(dir), `${JSON.stringify(line)}\n`);
  return line;
}

/**
 * Read the log, tolerating damage.
 *
 * A run can be killed mid-write, which leaves a torn final line. Losing one
 * event is acceptable; refusing to render the observatory because of it is not
 * — the moment a log matters most is the moment the run died badly.
 */
export function readEvents(dir) {
  const file = eventsFile(dir);
  if (!existsSync(file)) return [];
  const events = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      if (VERBS.includes(parsed?.verb)) events.push(parsed);
    } catch {
      // torn or hand-edited line; skip it
    }
  }
  return events;
}

/**
 * Fold the log into one row per agent — the observatory.
 *
 * Health is derived here rather than at each surface, so the status line and
 * the dashboard cannot disagree about whether an agent is in trouble. They
 * disagreeing would be worse than neither showing it.
 */
export function liveAgents(dir, options = {}) {
  const { now = Date.now(), ...thresholds } = options;
  const limits = { ...HEALTH_DEFAULTS, ...thresholds };
  const byAgent = new Map();

  for (const event of readEvents(dir)) {
    const at = parseStamp(event.ts);
    const agent =
      byAgent.get(event.agentId) ??
      {
        agentId: event.agentId,
        actor: event.actor,
        events: 0,
        toolCalls: 0,
        tokens: 0,
        costUsd: 0,
        toolMs: new Map(),
        firstAt: at,
        lastAt: at,
        lastAtText: event.ts ?? '',
        last: null,
        finished: false,
      };
    agent.actor = event.actor || agent.actor;
    agent.events += 1;
    agent.tokens += event.tokens ?? 0;
    agent.costUsd += event.costUsd ?? 0;
    if (at !== null) {
      if (agent.firstAt === null || at < agent.firstAt) agent.firstAt = at;
      if (agent.lastAt === null || at > agent.lastAt) {
        agent.lastAt = at;
        agent.lastAtText = event.ts ?? '';
      }
    }
    if (event.tool && Number.isFinite(event.ms) && event.ms >= 0) {
      const seen = agent.toolMs.get(event.tool) ?? { calls: 0, ms: 0 };
      agent.toolMs.set(event.tool, { calls: seen.calls + 1, ms: seen.ms + event.ms });
      agent.toolCalls += 1;
    }
    agent.last = event;
    // One caused event is enough to sign the whole container: an agent
    // Plumbline spawned stays Plumbline's even when its later events are
    // routine progress.
    if (event.source === 'caused') agent.caused = true;
    // A worker that reports idle and is then given more work is working again,
    // so this tracks the latest verb rather than latching on the first one.
    agent.finished = FINISHED.has(event.verb);
    byAgent.set(event.agentId, agent);
  }

  const telemetry = readToolTelemetry(dir);
  for (const record of telemetry.records) {
    const firstAt = parseStamp(record.firstAt);
    const lastAt = parseStamp(record.lastAt);
    const agent =
      byAgent.get(record.agentId) ??
      {
        agentId: record.agentId,
        actor: record.actor,
        events: 0,
        toolCalls: 0,
        tokens: 0,
        costUsd: 0,
        toolMs: new Map(),
        firstAt,
        lastAt,
        lastAtText: record.lastAt,
        last: null,
        finished: false,
      };
    agent.actor = record.actor || agent.actor;
    agent.toolCalls += record.calls;
    if (firstAt !== null && (agent.firstAt === null || firstAt < agent.firstAt)) agent.firstAt = firstAt;
    if (lastAt !== null && (agent.lastAt === null || lastAt > agent.lastAt)) {
      agent.lastAt = lastAt;
      agent.lastAtText = record.lastAt;
    }
    if (record.timedCalls > 0) {
      const seen = agent.toolMs.get(record.tool) ?? { calls: 0, ms: 0 };
      agent.toolMs.set(record.tool, {
        calls: seen.calls + record.timedCalls,
        ms: seen.ms + record.totalMs,
      });
    }
    byAgent.set(record.agentId, agent);
  }

  let overflowAgent = null;
  if (telemetry.overflow.calls > 0) {
    const at = parseStamp(telemetry.updatedAt);
    const toolMs = new Map();
    if (telemetry.overflow.timedCalls > 0) {
      toolMs.set('(overflow)', {
        calls: telemetry.overflow.timedCalls,
        ms: telemetry.overflow.totalMs,
      });
    }
    overflowAgent = {
      agentId: 'telemetry-overflow',
      actor: 'unattributed-telemetry',
      synthetic: true,
      events: 0,
      toolCalls: telemetry.overflow.calls,
      tokens: 0,
      costUsd: 0,
      toolMs,
      firstAt: at,
      lastAt: at,
      lastAtText: telemetry.updatedAt,
      last: null,
      finished: false,
    };
  }

  const rows = [...byAgent.values()];
  if (overflowAgent) rows.push(overflowAgent);
  return rows.map((agent) => {
    const elapsedMs = agent.firstAt === null ? 0 : Math.max(0, (agent.lastAt ?? agent.firstAt) - agent.firstAt);
    const sinceMs = agent.lastAt === null ? 0 : Math.max(0, now - agent.lastAt);
    const health = agent.finished
      ? 'finished'
      : sinceMs >= limits.staleMs
        ? 'critical'
        : agent.costUsd >= limits.warnCostUsd || elapsedMs >= limits.warnMs
          ? 'warning'
          : 'healthy';
    return {
      agentId: agent.agentId,
      actor: agent.actor,
      events: agent.events,
      toolCalls: agent.toolCalls,
      tokens: agent.tokens,
      costUsd: Number(agent.costUsd.toFixed(4)),
      // Distinguish "spent nothing" from "nobody recorded it", the same way the
      // budget ledger does. A `$0.00` on an unmetered run is a lie.
      costRecorded: agent.costUsd > 0,
      elapsedMs,
      sinceMs,
      health,
      finished: agent.finished,
      verb: agent.last?.verb ?? null,
      object: agent.last?.object ?? '',
      lastAt: agent.lastAtText ?? agent.last?.ts ?? '',
      bottleneck: slowestTool(agent.toolMs),
      synthetic: Boolean(agent.synthetic),
      // One mark per agent, on the container rather than on each update it
      // emitted: an agent Plumbline caused stays signed for as long as it runs,
      // and an agent read out of the host's own telemetry never gets a mark at
      // all. `synthetic` agents come from ingested telemetry, so they are
      // observed by construction.
      signature: agent.synthetic || !agent.caused ? null : SIGNATURE,
    };
  });
}

/** The tool costing this agent the most time per call, when the log says. */
function slowestTool(toolMs) {
  let worst = null;
  for (const [tool, { calls, ms }] of toolMs) {
    const avgMs = ms / calls;
    if (!worst || avgMs > worst.avgMs) worst = { tool, calls, avgMs: Math.round(avgMs) };
  }
  return worst;
}

/** One-line summary of a run's activity, for the status line and notifications. */
export function activitySummary(agents) {
  const real = agents.filter((agent) => !agent.synthetic);
  const working = real.filter((agent) => !agent.finished);
  return {
    active: working.length,
    critical: working.filter((agent) => agent.health === 'critical').length,
    warning: working.filter((agent) => agent.health === 'warning').length,
    costUsd: Number(real.reduce((sum, agent) => sum + agent.costUsd, 0).toFixed(4)),
    costRecorded: real.some((agent) => agent.costRecorded),
    tokens: real.reduce((sum, agent) => sum + agent.tokens, 0),
  };
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function number(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}
