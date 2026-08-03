import { Card, Empty, Pill, html, plural } from '../ui.js';

export function ledgerRuns(project) {
  return (project?.runs ?? []).filter((run) => run.ledger).sort((a, b) => String(b.lastActivity).localeCompare(String(a.lastActivity)));
}

function duration(ms) {
  if (!ms) return 'not recorded';
  return ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${(ms / 60_000).toFixed(1)}m`;
}

export function LedgerView({ project }) {
  if (!project) return html`<${Card}><${Empty}>No project selected.<//><//>`;
  if (project.unreadable) return html`<${Card}><${Empty}>${project.unreadable}<//><//>`;
  const runs = ledgerRuns(project);
  if (runs.length === 0) {
    return html`<${Card} title="Ledger"><${Empty}>No runs recorded, so there is no ledger yet.<//><//>`;
  }

  return html`<div class="stack">
    ${runs.map((run) => {
      const ledger = run.ledger;
      return html`<${Card}
        key=${run.runId}
        title=${run.runId}
        actions=${html`<div class="row">
          <${Pill}>${plural(ledger.entries.length, 'entry', 'entries')}<//>
          <${Pill} tone=${ledger.costRecorded ? 'ok' : ''}>${ledger.costRecorded ? `$${ledger.costUsd.toFixed(2)} recorded` : 'cost not recorded'}<//>
        </div>`}
        flush=${true}
      >
        <p class="small ledger-goal">${run.goal || 'Goal not recorded.'}</p>
        ${ledger.entries.length === 0
          ? html`<${Empty}>This run has no <code>budget.jsonl</code> entries. Cost, tokens, duration, and attribution are not recorded.<//>`
          : html`<div class="table-wrap">
              <table class="data ledger-table">
                <thead><tr><th>When</th><th>Unit</th><th>Tier / model</th><th>Role / agent</th><th>Tool / skill</th><th>Tokens</th><th>Cost</th><th>Duration</th><th>Outcome</th></tr></thead>
                <tbody>
                  ${ledger.entries.map(
                    (entry, index) => html`<tr key=${index}>
                      <td class="tiny muted">${entry.ts || 'not recorded'}</td>
                      <td class="mono tiny">${entry.unit}</td>
                      <td class="tiny">${entry.tier ?? 'not recorded'}<br /><span class="muted">${entry.model ?? 'model not recorded'}</span></td>
                      <td class="tiny">${entry.role ?? 'not recorded'}<br /><span class="muted">${entry.agent ?? 'agent not recorded'}</span></td>
                      <td class="tiny">${entry.tool ?? 'not recorded'}<br /><span class="muted">${entry.skill ?? 'skill not recorded'}</span></td>
                      <td class="mono tiny">${entry.tokens || 'not recorded'}</td>
                      <td class="mono tiny">${entry.costRecorded ? `$${entry.costUsd.toFixed(4)}` : 'not recorded'}</td>
                      <td class="mono tiny">${duration(entry.ms)}</td>
                      <td class="tiny">${entry.outcome ?? 'not recorded'}</td>
                    </tr>`,
                  )}
                </tbody>
              </table>
            </div>`}
        <p class="tiny muted ledger-note">Source: budget.jsonl. Missing attribution is shown, never reassigned to a guessed model, role, tool, or agent.</p>
      <//>`;
    })}
  </div>`;
}
