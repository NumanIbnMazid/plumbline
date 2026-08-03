import { Card, Empty, Pill, StatePill, Term, ago, byUrgency, html, plural } from '../ui.js';
import { AttentionAnswer, RunBoard } from './runs.js';

function Stat({ label, value, note, tone = '' }) {
  return html`<div class="card stat">
    <div class="k">${label}</div>
    <div class=${`v ${tone}`}>${value}</div>
    ${note ? html`<div class="n">${note}</div>` : null}
  </div>`;
}

/**
 * The first screen answers one question: is anything waiting on me?
 *
 * Attention comes before statistics and before the board, and it is drawn from
 * every registered project rather than the current one — an A2 in another
 * repository is exactly the thing a project-scoped view would hide.
 */
export function OverviewView({ state, runs, onOpenRuns, onOpenProject }) {
  const waiting = runs.filter((run) => run.attention.length > 0).sort(byUrgency);
  const open = waiting.reduce((sum, run) => sum + run.attention.length, 0);
  const active = runs.filter((run) => run.state !== 'complete').length;
  const projects = (state.projects ?? []).filter((project) => !project.unreadable);
  const unreadable = (state.projects ?? []).filter((project) => project.unreadable);
  const spend = projects.reduce((sum, project) => sum + (project.stats?.spendUsd7d ?? 0), 0);
  const resumes = projects.reduce((sum, project) => sum + (project.stats?.resumes7d ?? 0), 0);

  return html`<div class="stack">
    <${Card} title="Waiting on you" flush=${true} actions=${open > 0 ? html`<${Pill} tone="stop">${plural(open, 'open question', 'open questions')}<//>` : null}>
      ${waiting.length === 0
        ? html`<${Empty}>Nothing is blocked. Every open run is moving on its own.<//>`
        : waiting.map((run) =>
            run.attention.map(
              (entry, index) => html`<div class=${`attn ${entry.level}`} key=${run.project + run.runId + index}>
                <div class="q">${entry.question}</div>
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
      <${Stat} label="Runs open" value=${active} note=${plural(runs.length, 'total run', 'total runs')} />
      <${Stat}
        label="Needs attention"
        value=${open}
        note=${waiting.some((run) => run.attention.some((entry) => entry.level === 'A2')) ? 'includes a hard stop' : open > 0 ? 'none blocking' : 'nothing blocking'}
      />
      <${Stat} label="Spend, 7 days" value=${`$${spend.toFixed(2)}`} note="from run ledgers" />
      <${Stat} label="Resumes, 7 days" value=${resumes} note="usage limits waited out" />
      <${Stat} label="Projects" value=${projects.length} note=${unreadable.length > 0 ? `${unreadable.length} unreadable` : 'all readable'} />
    </div>

    <${Card} title="Every run, everywhere" actions=${html`<button type="button" class="btn sm" onClick=${onOpenRuns}>Open runs</button>`}>
      ${runs.length === 0
        ? html`<${Empty}>No runs recorded yet.<//>`
        : html`<${RunBoard} runs=${runs} onOpen=${(run) => onOpenRuns(run)} showProject=${true} />`}
    <//>

    <${Card} title="Projects" flush=${true}>
      <div class="table-wrap">
        <table class="data">
          <thead>
            <tr><th>Project</th><th>Mode</th><th>Watchdog</th><th>Rules</th><th>Open runs</th><th>State</th></tr>
          </thead>
          <tbody>
            ${(state.projects ?? []).map(
              (project) => html`<tr class="clickable" key=${project.path} onClick=${() => onOpenProject(project)}>
                <td>
                  <div>${project.name ?? '(unnamed)'} ${project.current ? html`<${Pill} tone="accent">current<//>` : null}</div>
                  <div class="tiny muted mono truncate">${project.path}</div>
                </td>
                ${project.unreadable
                  ? html`<td colspan="5"><${Pill} tone="warn">${project.unreadable}<//></td>`
                  : html`
                      <td><${Term} k=${project.config.mode}>${project.config.mode}<//></td>
                      <td class="tiny">${project.config.watchdog}</td>
                      <td class="tiny mono">${project.config.rules.core}+${project.config.rules.project}</td>
                      <td class="tiny mono">${(project.runs ?? []).filter((run) => run.state !== 'complete').length}</td>
                      <td>
                        ${(project.runs ?? []).some((run) => run.state === 'stopped')
                          ? html`<${StatePill} state="stopped" />`
                          : (project.runs ?? []).some((run) => run.state === 'parked')
                            ? html`<${StatePill} state="parked" />`
                            : (project.runs ?? []).some((run) => run.state === 'paused')
                              ? html`<${StatePill} state="paused" />`
                              : (project.runs ?? []).some((run) => run.state === 'active')
                                ? html`<${StatePill} state="active" />`
                                : html`<${StatePill} state="idle" />`}
                      </td>
                    `}
              </tr>`,
            )}
          </tbody>
        </table>
      </div>
    <//>
  </div>`;
}
