import { html, render, useMemo } from '../vendor/preact.js';
import { Pill, Term, plural } from './ui.js';
import { allRuns, selectedProject, useRoute, useServerState, useTheme } from './state.js';
import { OverviewView } from './views/overview.js';
import { RunsView } from './views/runs.js';
import { DocsView } from './views/docs.js';
import { SettingsView } from './views/settings.js';
import { AgentsView } from './views/agents.js';
import { ObservatoryView } from './views/observatory.js';
import { DecisionsView } from './views/decisions.js';
import { LedgerView } from './views/ledger.js';

function Sidebar({ state, route, go, runs, project, version }) {
  const waiting = runs.filter((run) => run.attention.length > 0).length;
  const projectRuns = project ? (project.runs ?? []) : [];
  const nav = (view, label, count, urgent) => html`<button
    type="button"
    key=${view}
    class="nav-item"
    aria-current=${String(route.view === view)}
    onClick=${() => go({ view })}
  >
    <span>${label}</span>
    ${count != null ? html`<span class=${`nav-count ${urgent ? 'urgent' : ''}`}>${count}</span>` : null}
  </button>`;

  return html`<aside class="sidebar">
    <div class="brand"><strong>Plumbline</strong><span>${version}</span></div>

    <div class="nav-group">
      <div class="nav-label">Everything</div>
      ${nav('overview', 'Overview', waiting || null, waiting > 0)}
      ${nav('runs', 'All runs', runs.length)}
    </div>

    <div class="nav-group">
      <div class="nav-label">Project</div>
      <select
        class="btn"
        style="width:100%;margin-bottom:6px"
        value=${project?.path ?? ''}
        onChange=${(event) => go({ project: event.target.value, doc: '' })}
      >
        ${(state.projects ?? []).map(
          (entry) => html`<option key=${entry.path} value=${entry.path}>
            ${entry.name ?? entry.path}${entry.current ? ' (current)' : ''}
          </option>`,
        )}
      </select>
      ${nav('project-runs', 'Runs', projectRuns.length)}
      ${nav('observatory', 'Observatory', projectRuns.reduce((sum, run) => sum + (run.agents?.length ?? 0), 0))}
      ${nav('decisions', 'Decisions', projectRuns.reduce((sum, run) => sum + (run.decisions?.length ?? 0), 0))}
      ${nav('ledger', 'Ledger')}
      ${nav('docs', 'Rules & docs', project?.docs?.length ?? 0)}
      ${nav('agents', 'Agents', state.agents?.length ?? 0)}
      ${nav('settings', 'Settings')}
    </div>

    <p class="tiny muted" style="margin-top:auto;padding:0 8px">
      Reads and writes only this machine. Gate commands stay file-only.
    </p>
  </aside>`;
}

function heading(view, project) {
  switch (view) {
    case 'runs':
      return { title: 'All runs', sub: 'Every registered project, ranked by what needs you first.' };
    case 'project-runs':
      return { title: `${project?.name ?? 'Project'} runs`, sub: project?.path };
    case 'docs':
      return { title: 'Rules & docs', sub: 'Edits here land on disk in this project.' };
    case 'observatory':
      return { title: 'Agent observatory', sub: 'Live health and recorded activity from events.jsonl.' };
    case 'decisions':
      return { title: 'Decisions', sub: 'Every recorded judgement, its evidence, and its reversibility.' };
    case 'ledger':
      return { title: 'Ledger', sub: 'Recorded model, tool, skill, agent, token, cost, and duration evidence.' };
    case 'agents':
      return { title: 'Agents', sub: 'Roles installed for every wired tool.' };
    case 'settings':
      return { title: 'Settings', sub: project?.path };
    default:
      return { title: 'Overview', sub: 'What is running, and what is waiting on you.' };
  }
}

function App() {
  const { state, error, live } = useServerState();
  const [route, go] = useRoute();
  const [theme, setTheme] = useTheme();

  const runs = useMemo(() => allRuns(state), [state]);
  const project = useMemo(() => selectedProject(state, route), [state, route.project]);

  if (error && !state) {
    return html`<main class="main">
      <div class="card notice stop">Cannot reach the dashboard server: ${error}</div>
    </main>`;
  }
  if (!state) return html`<main class="main"><p class="muted">Loading…</p></main>`;

  const { title, sub } = heading(route.view, project);
  const projectRuns = (project?.runs ?? []).map((run) => ({ ...run, project: project.path, projectName: project.name }));

  let view;
  switch (route.view) {
    case 'runs':
      view = html`<${RunsView} runs=${runs} showProject=${true} />`;
      break;
    case 'project-runs':
      view = html`<${RunsView} runs=${projectRuns} showProject=${false} />`;
      break;
    case 'docs':
      view = html`<${DocsView} project=${project} route=${route} go=${go} />`;
      break;
    case 'observatory':
      view = html`<${ObservatoryView} project=${project} />`;
      break;
    case 'decisions':
      view = html`<${DecisionsView} project=${project} />`;
      break;
    case 'ledger':
      view = html`<${LedgerView} project=${project} />`;
      break;
    case 'agents':
      view = html`<${AgentsView} agents=${state.agents} tools=${state.config?.tools} />`;
      break;
    case 'settings':
      view = html`<${SettingsView} project=${project} />`;
      break;
    default:
      view = html`<${OverviewView}
        state=${state}
        runs=${runs}
        onOpenRuns=${() => go({ view: 'runs' })}
        onOpenProject=${(entry) => go({ view: 'project-runs', project: entry.path })}
      />`;
  }

  return html`<div class="shell">
    <${Sidebar} state=${state} route=${route} go=${go} runs=${runs} project=${project} version=${state.version.current} />
    <main class="main">
      <header class="topbar">
        <h1>${title}<span class="sub">${sub}</span></h1>
        ${project && !project.unreadable
          ? html`<${Pill} tone=${project.config.mode === 'agentic' ? 'accent' : ''}>
              <${Term} k=${project.config.mode}>${project.config.mode}<//>
            <//>`
          : null}
        ${project && !project.unreadable && project.config.watchdog === 'on'
          ? html`<${Pill} tone="ok"><${Term} k="watchdog">watchdog on<//><//>`
          : null}
        <${Pill} tone=${live ? 'ok' : 'warn'}><i class="dot" />${live ? 'live' : 'polling'}<//>
        ${state.version.upgradeAvailable
          ? html`<${Pill} tone="warn">upgrade to ${state.version.latest}<//>`
          : null}
        <button
          type="button"
          class="btn sm ghost"
          title="Theme"
          onClick=${() => setTheme(theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark')}
        >
          ${theme === 'system' ? 'auto' : theme}
        </button>
      </header>
      ${error ? html`<div class="card notice warn">Last refresh failed: ${error}. Showing the previous state.</div>` : null}
      ${view}
      <p class="tiny muted" style="margin-top:26px">
        ${plural(runs.length, 'run', 'runs')} across ${plural((state.projects ?? []).length, 'project', 'projects')}.
      </p>
    </main>
  </div>`;
}

render(html`<${App} />`, document.getElementById('root'));
