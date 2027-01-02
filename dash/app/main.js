import { html, render, useEffect, useMemo, useState } from '../vendor/preact.js';
import { Pill, Term, actionableAttention, plural } from './ui.js';
import { allRuns, selectedProject, useRoute, useServerState, useTheme } from './state.js';
import { OverviewView } from './views/overview.js';
import { RunsView } from './views/runs.js';
import { DocsView } from './views/docs.js';
import { SettingsView } from './views/settings.js';
import { AgentsView } from './views/agents.js';
import { ObservatoryView } from './views/observatory.js';
import { DecisionsView } from './views/decisions.js';
import { LedgerView } from './views/ledger.js';

function Sidebar({ state, route, go, runs, project, version, open, onClose }) {
  const waiting = runs.reduce((sum, run) => sum + actionableAttention(run).length, 0);
  const projectRuns = project ? (project.runs ?? []) : [];
  const projectAgents = project?.agents ?? state.agents ?? [];
  const navigate = (next) => {
    go({ ...next, run: '', runProject: '' });
    onClose();
  };
  const nav = (view, label, count, urgent) => html`<button
    type="button"
    key=${view}
    class="nav-item"
    aria-current=${route.view === view ? 'page' : undefined}
    onClick=${() => navigate({ view })}
  >
    <span>${label}</span>
    ${count != null ? html`<span class=${`nav-count ${urgent ? 'urgent' : ''}`}>${count}</span>` : null}
  </button>`;

  return html`<aside id="dash-nav" class=${`sidebar ${open ? 'open' : ''}`} aria-label="Dashboard navigation">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true">⚖</span>
      <strong>Plumbline</strong>
      <span>v${version}</span>
    </div>

    <div class="nav-group">
      <div class="nav-label">Everything</div>
      ${nav('overview', 'Overview', waiting || null, waiting > 0)}
      ${nav('runs', 'All runs', runs.length)}
    </div>

    <div class="nav-group">
      <div class="nav-label">Project</div>
      <label class="tiny muted" for="project-switcher" style="position:absolute;width:1px;height:1px;overflow:hidden">
        Select project
      </label>
      <select
        id="project-switcher"
        class="project-select"
        value=${project?.path ?? ''}
        onChange=${(event) => navigate({ project: event.target.value, doc: '' })}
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
      ${nav('agents', 'Agents', projectAgents.length)}
      ${nav('settings', 'Settings')}
    </div>

    <div class="side-foot">
      <p class="tiny muted" style="margin:0">
        Local only. Gate commands stay file-only.
      </p>
    </div>
  </aside>`;
}

function heading(view, project) {
  switch (view) {
    case 'runs':
      return { title: 'All runs', sub: 'Every registered project, sorted by what needs you first.' };
    case 'project-runs':
      return { title: `${project?.name ?? 'Project'} runs`, sub: project?.path };
    case 'docs':
      return { title: 'Rules & docs', sub: 'Edits save directly to disk in the selected project.' };
    case 'observatory':
      return { title: 'Agent observatory', sub: 'Live health and recorded activity from events.jsonl.' };
    case 'decisions':
      return { title: 'Decisions', sub: 'Autonomous judgements with their evidence and reversibility.' };
    case 'ledger':
      return { title: 'Ledger', sub: 'Recorded model, tool, skill, agent, token, cost, and duration evidence.' };
    case 'agents':
      return { title: `${project?.name ?? 'Project'} agents`, sub: 'Roles available for this project and its enabled tools.' };
    case 'settings':
      return { title: 'Settings', sub: project?.path };
    default:
      return { title: 'Overview', sub: 'What needs your decision, what is active or stuck, and what passed.' };
  }
}

function App() {
  const { state, error, live } = useServerState();
  const [route, go] = useRoute();
  const [theme, setTheme] = useTheme();
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
        if (document.activeElement?.classList?.contains('term')) document.activeElement.blur();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const runs = useMemo(() => allRuns(state), [state]);
  const project = useMemo(() => selectedProject(state, route), [state, route.project]);

  if (error && !state) {
    return html`<main class="main" id="main-content" tabindex="-1">
      <div class="card notice stop">Cannot reach the dashboard server: ${error}</div>
    </main>`;
  }
  if (!state) return html`<main class="main" id="main-content" tabindex="-1"><p class="muted">Loading…</p></main>`;

  const waiting = runs.reduce((sum, run) => sum + actionableAttention(run).length, 0);
  const { title, sub } = heading(route.view, project);
  const projectRuns = (project?.runs ?? []).map((run) => ({ ...run, project: project.path, projectName: project.name }));
  const projectUpgrade = project ? project.version : state.version;

  const openRun = (run, targetView = 'runs') => {
    if (!run || !run.runId) {
      go({ view: targetView, run: '', runProject: '' });
      return;
    }
    go({
      view: targetView,
      ...(targetView === 'project-runs' && run.project ? { project: run.project } : {}),
      run: run.runId,
      runProject: run.project ?? '',
    });
  };

  let view;
  switch (route.view) {
    case 'runs':
      view = html`<${RunsView}
        runs=${runs}
        showProject=${true}
        route=${route}
        onOpenRun=${(run) => openRun(run, 'runs')}
        onBack=${() => go({ view: 'runs', run: '', runProject: '' })}
      />`;
      break;
    case 'project-runs':
      view = html`<${RunsView}
        runs=${projectRuns}
        showProject=${false}
        route=${route}
        onOpenRun=${(run) => openRun(run, 'project-runs')}
        onBack=${() => go({ view: 'project-runs', run: '', runProject: '' })}
        backLabel=${`← ${project?.name ?? 'Project'} runs`}
      />`;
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
      view = html`<${AgentsView}
        agents=${project?.agents ?? state.agents}
        tools=${project?.config?.tools ?? state.config?.tools}
        project=${project}
      />`;
      break;
    case 'settings':
      view = html`<${SettingsView} project=${project} />`;
      break;
    default:
      view = html`<${OverviewView}
        state=${state}
        runs=${runs}
        onOpenRuns=${(run) => openRun(run, 'runs')}
        onOpenProject=${(entry) => go({ view: 'project-runs', project: entry.path, run: '', runProject: '' })}
      />`;
  }

  const nextTheme = theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark';
  const themeLabel = theme === 'system' ? 'Theme: auto' : `Theme: ${theme}`;

  return html`<div>
    <a
      class="skip-link"
      href="#main-content"
      onClick=${(event) => {
        event.preventDefault();
        document.getElementById('main-content')?.focus();
      }}
    >Skip to content</a>

    <div class="mobile-bar">
      <button
        type="button"
        class="btn sm"
        aria-controls="dash-nav"
        aria-expanded=${String(drawerOpen)}
        onClick=${() => setDrawerOpen(!drawerOpen)}
      >
        ${drawerOpen ? 'Close' : 'Menu'}
      </button>
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">⚖</span>
        <strong class="truncate">Plumbline</strong>
      </div>
      ${waiting > 0 ? html`<${Pill} tone="stop">${waiting}<//>` : null}
      <button type="button" class="btn sm ghost" onClick=${() => setTheme(nextTheme)}>
        ${theme === 'system' ? 'auto' : theme}
      </button>
    </div>

    <div class=${`side-backdrop ${drawerOpen ? 'open' : ''}`} onClick=${() => setDrawerOpen(false)} />

    <div class="shell">
      <${Sidebar}
        state=${state}
        route=${route}
        go=${go}
        runs=${runs}
        project=${project}
        version=${state.version.latest ?? state.version.current}
        open=${drawerOpen}
        onClose=${() => setDrawerOpen(false)}
      />
      <main class="main" id="main-content" tabindex="-1">
        <header class="topbar">
          <div class="topbar-title">
            <h1>${title}</h1>
            ${sub ? html`<span class="sub">${sub}</span>` : null}
          </div>
          <div class="topbar-meta">
            ${project && !project.unreadable
              ? html`<${Pill} tone=${project.config.mode === 'agentic' ? 'accent' : ''}>
                  <${Term} k=${project.config.mode}>${project.config.mode}<//>
                <//>`
              : null}
            ${project && !project.unreadable && project.config.watchdog === 'on'
              ? html`<${Pill} tone="ok"><${Term} k="watchdog">watchdog on<//><//>`
              : null}
            <${Pill} tone=${live ? 'ok' : 'warn'}><i class="dot" />${live ? 'live' : 'polling'}<//>
            ${projectUpgrade?.upgradeAvailable
              ? html`<${Pill} tone="warn">upgrade to ${projectUpgrade.latest}<//>`
              : null}
            <button
              type="button"
              class="btn sm ghost"
              title="Switch theme (auto, dark, light)"
              onClick=${() => setTheme(nextTheme)}
            >
              ${themeLabel}
            </button>
          </div>
        </header>
        ${error ? html`<div class="card notice warn" style="margin-bottom:14px">Last refresh failed: ${error}. Showing the previous state.</div>` : null}
        ${view}
        <p class="tiny muted" style="margin-top:26px">
          ${plural(runs.length, 'run', 'runs')} across ${plural((state.projects ?? []).length, 'project', 'projects')}.
        </p>
      </main>
    </div>
  </div>`;
}

render(html`<${App} />`, document.getElementById('root'));
