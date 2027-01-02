import { Card, Copy, Empty, Pill, html } from '../ui.js';

const SURFACES = [
  { key: 'claude', label: 'Claude Code', dir: '.claude/agents/' },
  { key: 'cursor', label: 'Cursor', dir: '.cursor/agents/' },
  { key: 'codex', label: 'Codex CLI', dir: '.codex/agents/' },
  { key: 'gemini', label: 'Gemini CLI', dir: '.gemini/agents/' },
];

/**
 * Roles available in the selected project, along with which tools are enabled
 * for that project.
 */
export function AgentsView({ agents, tools, project }) {
  if (project?.unreadable) return html`<${Card}><${Empty}>${project.unreadable}<//><//>`;
  const list = agents ?? [];
  if (list.length === 0) return html`<${Card}><${Empty}>No agents available for this project.<//><//>`;

  const enabled = SURFACES.filter((surface) => tools?.[surface.key]);
  const lead = list.filter((agent) => agent.spawnable === false);
  const workers = list.filter((agent) => agent.spawnable !== false);

  const row = (agent) => html`<tr key=${`${agent.class ?? 'built-in'}:${agent.host ?? ''}:${agent.name}`}>
    <td>
      <div class="mono">${agent.name}</div>
      <div class="row" style="margin-top:4px;gap:5px">
        ${agent.spawnable === false
          ? html`<${Pill} tone="accent">this session<//>`
          : agent.writes === true
            ? html`<${Pill} tone="warn">can edit<//>`
            : agent.writes === false
              ? html`<${Pill} tone="ok">read-only<//>`
              : null}
        ${agent.class && agent.class !== 'built-in'
          ? html`<${Pill} tone=${agent.class === 'owner-authored' ? 'accent' : ''}>${agent.class}<//>`
          : null}
        ${agent.shadows ? html`<${Pill} tone="warn">shadows built-in<//>` : null}
      </div>
    </td>
    <td class="small">
      ${agent.description}
      ${agent.path ? html`<div class="tiny muted mono" style="margin-top:3px">${agent.path}</div>` : null}
    </td>
    <td class="tiny mono muted">${(agent.tools ?? []).join(', ') || 'inherits'}</td>
  </tr>`;

  return html`<div class="stack">
    ${lead.length > 0
      ? html`<${Card} title="The role this session holds" flush=${true}>
          <div class="table-wrap">
            <table class="data">
              <thead>
                <tr><th>Role</th><th>What it is for</th><th>Tools</th></tr>
              </thead>
              <tbody>
                ${lead.map(row)}
              </tbody>
            </table>
          </div>
          <p class="small muted" style="margin:0;padding:10px 16px 14px">
            Installed only to <code>.plumbline/agents/</code>. The active session is the orchestrator, so it is never
            installed as a spawnable worker.
          </p>
        <//>`
      : null}

    <${Card} title="Workers you delegate to" flush=${true}>
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr><th>Role</th><th>What it is for</th><th>Tools</th></tr>
          </thead>
          <tbody>
            ${workers.map(row)}
          </tbody>
        </table>
      </div>
    <//>

    <${Card} title="Where they are installed">
      <p class="small muted" style="margin:0 0 10px">
        Each enabled tool in <strong>${project?.name ?? 'this project'}</strong> gets its own translated role files.
        Cursor receives <code>readonly</code> instead of a tool allowlist because Cursor subagents inherit parent tools.
      </p>
      <dl class="kv">
        <dt class="mono">.plumbline/agents/</dt>
        <dd>Neutral copy — always written</dd>
        ${enabled.length === 0
          ? html`<dt class="muted">Tool adapters</dt><dd class="muted">All tool switches are off in plumbline.config.json</dd>`
          : enabled.map((surface) => html`<dt class="mono" key=${surface.key}>${surface.dir}</dt><dd>${surface.label}</dd>`)}
      </dl>
    <//>

    <${Card} title="Using one">
      <p class="small muted" style="margin:0 0 8px">In a tool with subagents, name the role:</p>
      <${Copy} text="Use the reviewer agent on the change I just made." />
      <p class="small muted" style="margin:12px 0 8px">Elsewhere, point at the file:</p>
      <${Copy} text="Read .plumbline/agents/reviewer.md, adopt that role, and review this diff." />
    <//>
  </div>`;
}
