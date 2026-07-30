import { Card, Copy, Empty, Pill, html } from '../ui.js';

const SURFACES = [
  { key: 'claude', label: 'Claude Code', dir: '.claude/agents/' },
  { key: 'cursor', label: 'Cursor', dir: '.cursor/agents/' },
  { key: 'codex', label: 'Codex CLI', dir: '.codex/agents/' },
  { key: 'gemini', label: 'Gemini CLI', dir: '.gemini/agents/' },
];

/**
 * What is installed to delegate to, and what each role may touch.
 *
 * Two columns carry the design. Most roles have no write tools, because the
 * property that makes an independent review worth anything is that the
 * reviewer did not write the code. And one role is not delegable at all: the
 * orchestrator is the accountable parent of a run, so spawning one underneath
 * the accountable parent would create a second one.
 */
export function AgentsView({ agents, tools }) {
  if (!agents || agents.length === 0) return html`<${Card}><${Empty}>No agents shipped with this version.<//><//>`;
  const enabled = SURFACES.filter((surface) => tools?.[surface.key]);
  const lead = agents.filter((agent) => agent.spawnable === false);
  const workers = agents.filter((agent) => agent.spawnable !== false);

  const row = (agent) => html`<tr key=${agent.name}>
    <td>
      <div class="mono">${agent.name}</div>
      ${agent.spawnable === false
        ? html`<${Pill} tone="accent">this session<//>`
        : agent.writes
          ? html`<${Pill} tone="warn">can edit<//>`
          : html`<${Pill} tone="ok">read-only<//>`}
    </td>
    <td class="small">${agent.description}</td>
    <td class="tiny mono muted">${agent.tools.join(', ') || 'inherits'}</td>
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
            Installed only to <code>.plumbline/agents/</code>, deliberately. It is the accountable parent of a run, so
            it is never offered as something to spawn — that would put a second orchestrator underneath the first.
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
        Each tool gets the roles in its own format. A tool with no subagent concept reads the neutral copy
        that <code>AGENTS.md</code> names, and adopts the role inline.
      </p>
      <p class="small muted" style="margin:0 0 10px">
        The formats are not interchangeable, so the roles are translated rather than copied. Cursor has no
        <code>tools</code> field — a subagent there inherits everything the parent has — so the allowlist is written
        as <code>readonly</code>, which is the field Cursor actually enforces.
      </p>
      <dl class="kv">
        <dt class="mono">.plumbline/agents/</dt>
        <dd>Neutral copy — always written</dd>
        ${enabled.map((surface) => html`<dt class="mono" key=${surface.key}>${surface.dir}</dt><dd>${surface.label}</dd>`)}
      </dl>
    <//>

    <${Card} title="Using one">
      <p class="small muted" style="margin:0 0 8px">In a tool with subagents, name the role:</p>
      <${Copy} text="Use the reviewer agent on the change I just made." />
      <p class="small muted" style="margin:12px 0 8px">Elsewhere, point at the file:</p>
      <${Copy} text="Read .plumbline/agents/reviewer.md, adopt that role, and review this diff." />
      <p class="small muted" style="margin:12px 0 0">
        These files are managed. <code>plumb upgrade</code> replaces them, so project-specific roles belong in your own
        agent directory rather than edited into these.
      </p>
    <//>
  </div>`;
}
