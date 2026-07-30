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
 * The tools column is the interesting one. Five of six roles have no write
 * tools, because the property that makes an independent review worth anything
 * is that the reviewer did not write the code.
 */
export function AgentsView({ agents, tools }) {
  if (!agents || agents.length === 0) return html`<${Card}><${Empty}>No agents shipped with this version.<//><//>`;
  const enabled = SURFACES.filter((surface) => tools?.[surface.key]);

  return html`<div class="stack">
    <${Card} title="Built-in roles" flush=${true}>
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr><th>Role</th><th>What it is for</th><th>Tools</th></tr>
          </thead>
          <tbody>
            ${agents.map(
              (agent) => html`<tr key=${agent.name}>
                <td>
                  <div class="mono">${agent.name}</div>
                  ${agent.writes
                    ? html`<${Pill} tone="warn">can edit<//>`
                    : html`<${Pill} tone="ok">read-only<//>`}
                </td>
                <td class="small">${agent.description}</td>
                <td class="tiny mono muted">${agent.tools.join(', ') || 'inherits'}</td>
              </tr>`,
            )}
          </tbody>
        </table>
      </div>
    <//>

    <${Card} title="Where they are installed">
      <p class="small muted" style="margin:0 0 10px">
        Each tool gets the roles in its own format. A tool with no subagent concept reads the neutral copy
        that <code>AGENTS.md</code> names, and adopts the role inline.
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
