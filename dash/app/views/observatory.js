import { Card, Empty, ago, html, plural } from '../ui.js';

const HEALTH_RANK = { critical: 0, warning: 1, healthy: 2, finished: 3 };

export function observatoryRows(project) {
  return (project?.runs ?? [])
    .flatMap((run) => (run.agents ?? []).map((agent) => ({ ...agent, runId: run.runId, goal: run.goal })))
    .sort(
      (a, b) =>
        (HEALTH_RANK[a.health] ?? 9) - (HEALTH_RANK[b.health] ?? 9) ||
        String(b.lastAt ?? '').localeCompare(String(a.lastAt ?? '')),
    );
}

export function activeAgentCount(rows) {
  return rows.filter((row) => !row.synthetic && !row.finished).length;
}

function duration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'not recorded';
  if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
  return `${(ms / 3_600_000).toFixed(1)}h`;
}

function tokens(value) {
  if (!value) return 'not recorded';
  return value >= 1000 ? `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}k` : String(value);
}

export function ObservatoryView({ project }) {
  if (!project) return html`<${Card}><${Empty}>No project selected.<//><//>`;
  if (project.unreadable) return html`<${Card}><${Empty}>${project.unreadable}<//><//>`;
  const rows = observatoryRows(project);
  if (rows.length === 0) {
    return html`<${Card} title="Agent observatory">
      <${Empty}>
        No agent events recorded. The observatory reads <code>events.jsonl</code>, added in Plumbline 0.1.0;
        older or barely-started runs remain visible elsewhere without invented activity.
      <//>
    <//>`;
  }

  return html`<div class="stack">
    <${Card}
      title="Agent observatory"
      actions=${html`<span class="tiny muted">${plural(activeAgentCount(rows), 'active agent', 'active agents')}</span>`}
      flush=${true}
    >
      <div class="table-wrap">
        <table class="data observatory-table">
          <thead>
            <tr><th>Health</th><th>Agent</th><th>Run and goal</th><th>Current work</th><th>Elapsed</th><th>Events</th><th>Tools</th><th>Tokens</th><th>Cost</th><th>Slowest tool</th><th>Last event</th></tr>
          </thead>
          <tbody>
            ${rows.map(
              (row) => html`<tr key=${`${row.runId}:${row.synthetic ? 'synthetic' : 'agent'}:${row.agentId}`}>
                <td>${row.synthetic
                  ? html`<span class="health-icon" title="unattributed overflow, not an agent">∑</span>`
                  : html`<span class="health-icon" title=${row.health}>${row.icon}</span>`}</td>
                <td><div class="mono">${row.agentId}${row.signature
                  ? html`<span class="tiny provenance" title="Plumbline caused or materially affected this item"> ${row.signature}</span>`
                  : ''}</div><div class="tiny muted">${row.actor}</div></td>
                <td><div class="mono">${row.runId}</div><div class="tiny muted">${row.goal || 'goal not recorded'}</div></td>
                <td>${row.object || html`<span class="muted">not recorded</span>`}<div class="tiny muted">${row.verb || ''}</div></td>
                <td class="mono tiny">${duration(row.elapsedMs)}</td>
                <td class="mono tiny">${row.events}</td>
                <td class="mono tiny">${row.toolCalls || 'not recorded'}</td>
                <td class="mono tiny">${tokens(row.tokens)}</td>
                <td class="mono tiny">${row.costRecorded ? `$${row.costUsd.toFixed(2)}` : 'not recorded'}</td>
                <td class="tiny">${row.bottleneck ? `${row.bottleneck.tool} · ${row.bottleneck.avgMs}ms avg` : html`<span class="muted">not recorded</span>`}</td>
                <td class="tiny muted">${row.lastAt ? ago(row.lastAt) : 'not recorded'}</td>
              </tr>`,
            )}
          </tbody>
        </table>
      </div>
      <p class="tiny muted observatory-note">
        Health is computed by the same <code>liveAgents()</code> fold used by <code>plumb hud</code>.
        Tool totals and bottlenecks come from bounded <code>tool-telemetry.json</code> aggregates, never agent narration.
        Missing telemetry stays “not recorded”.
      </p>
    <//>
  </div>`;
}
