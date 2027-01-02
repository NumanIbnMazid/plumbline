import {
  Card,
  Empty,
  Pill,
  StatePill,
  Term,
  actionableAttention,
  ago,
  byUrgency,
  html,
  plural,
  summarizeSpend7d,
} from '../ui.js';
import { AttentionAnswer, RunBoard } from './runs.js';

function Stat({ label, value, note, tone = '' }) {
  return html`<div class="card stat">
    <div class="k">${label}</div>
    <div class=${`v ${tone}`}>${value}</div>
    ${note ? html`<div class="n">${note}</div>` : null}
  </div>`;
}

/**
 * Honest summary when no A1/A2 question is open.
 *
 * Never claim "every open run is moving" when there are no runs, all runs are
 * complete, or runs are paused or stopped without an open question.
 */
export function emptyAttentionMessage(runs) {
  if (runs.length === 0) return 'No runs recorded yet. Ask any wired tool to start work and it will appear here.';
  const openRuns = runs.filter((run) => run.state !== 'complete');
  if (openRuns.length === 0) return `Nothing waiting on you. All ${plural(runs.length, 'recorded run is', 'recorded runs are')} complete.`;
  const stopped = openRuns.filter((run) => run.state === 'stopped').length;
  const paused = openRuns.filter((run) => run.state === 'paused').length;
  const active = openRuns.filter((run) => run.state === 'active').length;
  const parts = [];
  if (stopped > 0) parts.push(`${plural(stopped, 'run is', 'runs are')} stopped`);
  if (paused > 0) parts.push(`${plural(paused, 'run is', 'runs are')} paused`);
  if (active > 0) parts.push(`${plural(active, 'run is', 'runs are')} active`);
  return `No open questions. ${parts.join(' · ') || `${plural(openRuns.length, 'run is', 'runs are')} open`}.`;
}

function gateSummary(runs) {
  const gates = runs.flatMap((run) => run.gates ?? []);
  if (gates.length === 0) return { value: 'None run', note: 'no gate evidence yet', muted: true };
  const passed = gates.filter((gate) => gate.ok).length;
  const pct = Math.round((passed / gates.length) * 100);
  return {
    value: `${pct}%`,
    note: `${passed}/${gates.length} gates passed`,
    tone: passed === gates.length ? 'ok' : 'warn',
  };
}

/**
 * First screen: what needs my decision, what is active or stuck, and what passed.
 */
export function OverviewView({ state, runs, onOpenRuns, onOpenProject }) {
  const waiting = runs.filter((run) => actionableAttention(run).length > 0).sort(byUrgency);
  const openQuestions = waiting.reduce((sum, run) => sum + actionableAttention(run).length, 0);
  const hasHardStop = waiting.some((run) => actionableAttention(run).some((entry) => entry.level === 'A2'))
    || runs.some((run) => run.state === 'stopped');

  const openRuns = runs.filter((run) => run.state !== 'complete');
  const activeCount = openRuns.filter((run) => run.state === 'active').length;
  const stuckCount = openRuns.filter((run) => ['stopped', 'paused', 'parked'].includes(run.state)).length;
  const completedCount = runs.filter((run) => run.state === 'complete').length;

  const projects = (state.projects ?? []).filter((project) => !project.unreadable);
  const unreadable = (state.projects ?? []).filter((project) => project.unreadable);
  const spend = summarizeSpend7d(projects);
  const gates = gateSummary(runs);
  const resumes = projects.reduce((sum, project) => sum + (project.stats?.resumes7d ?? 0), 0);

  return html`<div class="stack">
    <${Card}
      title="Waiting on you"
      flush=${true}
      actions=${openQuestions > 0
        ? html`<${Pill} tone=${hasHardStop ? 'stop' : 'park'}>${plural(openQuestions, 'open decision', 'open decisions')}<//>`
        : html`<${Pill} tone=${stuckCount > 0 ? 'warn' : 'ok'}>${stuckCount > 0 ? `${stuckCount} paused or stopped` : 'clear'}<//>`}
    >
      ${waiting.length === 0
        ? html`<p class="empty-inline">${emptyAttentionMessage(runs)}</p>`
        : waiting.map((run) =>
            actionableAttention(run).map(
              (entry, index) => html`<div class=${`attn ${entry.level}`} key=${`${run.project}::${run.runId}::${entry.entryId || index}`}>
                <div class="attn-head">
                  <div class="q">${entry.question}</div>
                  <button type="button" class="btn sm ghost" onClick=${() => onOpenRuns(run)}>Open run</button>
                </div>
                ${entry.needed ? html`<p class="small" style="margin:5px 0 0">${entry.needed}</p>` : null}
                <div class="where">
                  <${Term} k=${entry.level} /> · ${run.runId} · ${run.projectName ?? run.project} · ${ago(entry.ts || run.lastActivity)}
                </div>
                <${AttentionAnswer} run=${run} entry=${entry} index=${index} />
              </div>`,
            ),
          )}
    <//>

    <div class="grid stats">
      <${Stat}
        label="Needs decision"
        value=${openQuestions}
        tone=${hasHardStop ? 'stop' : openQuestions > 0 ? 'warn' : ''}
        note=${hasHardStop ? 'includes a hard stop' : openQuestions > 0 ? 'parked threads' : 'nothing blocking'}
      />
      <${Stat}
        label="Active / stuck"
        value=${`${activeCount} / ${stuckCount}`}
        tone=${stuckCount > 0 ? 'warn' : ''}
        note=${`${openRuns.length} open · ${completedCount} complete`}
      />
      <${Stat}
        label="Gates passed"
        value=${gates.value}
        tone=${gates.muted ? 'muted-val' : gates.tone ?? ''}
        note=${resumes > 0 ? `${gates.note} · ${plural(resumes, 'resume', 'resumes')}` : gates.note}
      />
      <${Stat}
        label="Spend, 7 days"
        value=${spend.value}
        tone=${!spend.recorded ? 'muted-val' : spend.partial ? 'warn' : ''}
        note=${spend.note}
      />
      <${Stat}
        label="Projects"
        value=${projects.length}
        tone=${unreadable.length > 0 ? 'warn' : ''}
        note=${unreadable.length > 0 ? `${unreadable.length} unreadable` : 'all readable'}
      />
    </div>

    <${Card}
      title="Every run, everywhere"
      actions=${html`<button type="button" class="btn sm" onClick=${() => onOpenRuns(null)}>All runs</button>`}
    >
      ${runs.length === 0
        ? html`<${Empty}>No runs recorded yet.<//>`
        : html`<${RunBoard} runs=${runs} onOpen=${(run) => onOpenRuns(run)} showProject=${true} />`}
    <//>

    <${Card} title="Projects" flush=${true}>
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr><th>Project</th><th>Mode</th><th>Watchdog</th><th>Rules</th><th>Open</th><th>State</th></tr>
          </thead>
          <tbody>
            ${(state.projects ?? []).map((project) => {
              const pRuns = project.runs ?? [];
              const pOpen = pRuns.filter((run) => run.state !== 'complete').length;
              const pState = pRuns.some((run) => run.state === 'stopped')
                ? 'stopped'
                : pRuns.some((run) => run.state === 'parked')
                  ? 'parked'
                  : pRuns.some((run) => run.state === 'paused')
                    ? 'paused'
                    : pRuns.some((run) => run.state === 'active')
                      ? 'active'
                      : 'idle';
              return html`<tr class="clickable" key=${project.path} onClick=${() => onOpenProject(project)}>
                <td>
                  <div class="row" style="gap:6px">
                    <button
                      type="button"
                      class="row-link"
                      onClick=${(event) => {
                        event.stopPropagation();
                        onOpenProject(project);
                      }}
                    >
                      ${project.name ?? '(unnamed)'}
                    </button>
                    ${project.current ? html`<${Pill} tone="accent">current<//>` : null}
                    ${project.version?.upgradeAvailable
                      ? html`<${Pill} tone="warn">v${project.version.current} → ${project.version.latest}<//>`
                      : null}
                  </div>
                  <div class="tiny muted mono truncate project-path">${project.path}</div>
                </td>
                ${project.unreadable
                  ? html`<td colspan="5"><${Pill} tone="warn">${project.unreadable}<//></td>`
                  : html`
                      <td><${Term} k=${project.config.mode}>${project.config.mode}<//></td>
                      <td class="tiny">${project.config.watchdog}</td>
                      <td class="tiny mono">${project.config.rules.core}+${project.config.rules.project}</td>
                      <td class="tiny mono">${pOpen}</td>
                      <td><${StatePill} state=${pState} /></td>
                    `}
              </tr>`;
            })}
          </tbody>
        </table>
      </div>
    <//>
  </div>`;
}
