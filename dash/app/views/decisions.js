import { Card, Empty, Pill, html, plural } from '../ui.js';

export function decisionRows(project) {
  return (project?.runs ?? [])
    .flatMap((run) => (run.decisions ?? []).map((decision) => ({ ...decision, runId: run.runId, goal: run.goal })))
    .sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
}

const recorded = (value) => value || 'not recorded';

export function DecisionsView({ project }) {
  if (!project) return html`<${Card}><${Empty}>No project selected.<//><//>`;
  if (project.unreadable) return html`<${Card}><${Empty}>${project.unreadable}<//><//>`;
  const rows = decisionRows(project);
  if (rows.length === 0) {
    return html`<${Card} title="Decisions">
      <${Empty}>
        No decisions recorded. Decisions appear after <code>plumb decide</code> writes the question, choice, reason,
        evidence, confidence, and reversibility into <code>decisions.jsonl</code>.
      <//>
    <//>`;
  }

  return html`<${Card}
    title="Decisions"
    actions=${html`<span class="tiny muted">${plural(rows.length, 'record', 'records')}</span>`}
    flush=${true}
  >
    ${rows.map(
      (row) => html`<article class="decision" key=${`${row.runId}:${row.index}`}>
        <div class="row">
          <span class="mono tiny">${row.runId}</span>
          <${Pill} tone=${row.shouldHaveEscalated ? 'stop' : ''}>${row.confidence ? `${row.confidence} confidence` : 'confidence not recorded'}<//>
          <${Pill}>${row.reversibility ? `${row.reversibility} to reverse` : 'reversibility not recorded'}<//>
          ${row.shouldHaveEscalated ? html`<${Pill} tone="stop">review escalation boundary<//>` : null}
        </div>
        <h3>${recorded(row.question)}</h3>
        <p><strong>Choice:</strong> ${recorded(row.choice)}</p>
        <p><strong>Why:</strong> ${recorded(row.reason)}</p>
        <p><strong>Evidence:</strong> ${recorded(row.evidence)}</p>
        <p><strong>Alternatives:</strong> ${recorded(row.options)}</p>
        <p><strong>Capability:</strong> ${recorded(row.capability)}</p>
        <div class="tiny muted">${recorded(row.actor)} · ${recorded(row.ts)} · source: decisions.jsonl</div>
      </article>`,
    )}
  <//>`;
}
