import { useEffect, useState } from '../../vendor/preact.js';
import { Card, Copy, Empty, Pill, Segmented, Term, html } from '../ui.js';
import { api } from '../state.js';

function Field({ label, hint, children }) {
  return html`<div class="field">
    <label>${label}${hint ? html`<span class="hint">${hint}</span>` : null}</label>
    <div>${children}</div>
  </div>`;
}

/**
 * Owner-editable inert switches; executed commands (`gates`) stay file-only.
 */
export function SettingsView({ project }) {
  const [draft, setDraft] = useState(null);
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  const budgetsKey = project?.config?.budgets
    ? [
        project.config.budgets.maxCostUsd,
        project.config.budgets.maxHours,
        project.config.budgets.maxIterations,
        project.config.budgets.windDownPct,
      ].join('|')
    : '';

  useEffect(() => {
    if (!project?.config) return;
    setDraft({
      mode: project.config.mode,
      watchdog: project.config.watchdog,
      guard: project.config.guard ?? 'off',
      budgets: { ...project.config.budgets },
    });
    setStatus(null);
  }, [project?.path, project?.config?.mode, project?.config?.watchdog, project?.config?.guard, budgetsKey]);

  if (!project) return html`<${Card}><${Empty}>No project selected.<//><//>`;
  if (project.unreadable) return html`<${Card}><${Empty}>${project.unreadable}<//><//>`;
  if (!draft) return html`<${Card}><${Empty}>Loading…<//><//>`;

  const config = project.config;
  const dirty =
    draft.mode !== config.mode ||
    draft.watchdog !== config.watchdog ||
    draft.guard !== (config.guard ?? 'off') ||
    Object.keys(draft.budgets).some((key) => Number(draft.budgets[key]) !== Number(config.budgets[key]));

  const save = async () => {
    setBusy(true);
    try {
      await api.saveConfig({ project: project.path, config: draft });
      setStatus({ tone: 'ok', message: 'Written to plumbline.config.json.' });
    } catch (error) {
      const problems = error.body?.problems?.join('; ');
      setStatus({ tone: 'stop', message: problems ? `${error.message}: ${problems}` : error.message });
    } finally {
      setBusy(false);
    }
  };

  const budget = (key, label, hint, step = 1) =>
    html`<${Field} label=${label} hint=${hint}>
      <input
        type="number"
        min="0"
        step=${step}
        value=${draft.budgets[key] ?? 0}
        onInput=${(event) => setDraft({ ...draft, budgets: { ...draft.budgets, [key]: Number(event.target.value) } })}
      />
    <//>`;

  const enabledTools = Object.entries(config.tools ?? {})
    .filter(([, on]) => on)
    .map(([name]) => name);

  return html`<div class="stack">
    ${status ? html`<div class=${`card notice ${status.tone}`} role="status">${status.message}</div>` : null}
    ${(config.problems ?? []).length > 0
      ? html`<div class="card notice warn">
          This config was corrected on read: ${config.problems.join('; ')}. Plumbline failed safe to the stricter setting.
        </div>`
      : null}

    <${Card}
      title="Operating switches"
      actions=${html`<div class="row">
        ${dirty ? html`<${Pill} tone="accent">unsaved<//>` : null}
        <button type="button" class="btn sm primary" disabled=${!dirty || busy} onClick=${save}>${busy ? 'Saving…' : 'Save'}</button>
      </div>`}
    >
      <${Field}
        label="Mode"
        hint="Agentic governs every session. Regular keeps the rules but makes the autonomous machinery opt-in."
      >
        <${Segmented}
          value=${draft.mode}
          onChange=${(mode) => setDraft({ ...draft, mode })}
          options=${[
            { value: 'agentic', label: 'Agentic' },
            { value: 'regular', label: 'Regular' },
          ]}
        />
      <//>
      <${Field} label=${html`<${Term} k="watchdog">Watchdog<//>`} hint="Supervises unattended runs and waits out usage limits.">
        <${Segmented}
          value=${draft.watchdog}
          onChange=${(watchdog) => setDraft({ ...draft, watchdog })}
          options=${[
            { value: 'on', label: 'On' },
            { value: 'off', label: 'Off' },
          ]}
        />
      <//>
      <${Field}
        label="Completion guard"
        hint="Refuses to end a turn when a run records completion with no passing gate behind it. Reads files only — it never runs your gates."
      >
        <${Segmented}
          value=${draft.guard}
          onChange=${(guard) => setDraft({ ...draft, guard })}
          options=${[
            { value: 'off', label: 'Off' },
            { value: 'on', label: 'On' },
          ]}
        />
      <//>
      ${budget('maxCostUsd', 'Cost ceiling', 'US dollars per run, summed from the ledger.', 0.5)}
      ${budget('maxHours', 'Time ceiling', 'Wall-clock hours before the run stops on its own.', 0.5)}
      ${budget('maxIterations', 'Attempt ceiling', 'Attempts recorded in the ledger before the run stops.')}
      ${budget('windDownPct', html`<${Term} k="winddown">Wind-down<//>`, 'Percent of a ceiling after which no new work starts.')}
    <//>

    <${Card} title="Gates" flush=${true}>
      <p class="small muted" style="margin:0;padding:14px 16px 6px">
        A <${Term} k="gate">gate<//> is executed by <code>plumb check --gates</code>, so it is edited in${' '}
        <code>plumbline.config.json</code> and never over HTTP.
      </p>
      ${(config.gates ?? []).length === 0
        ? html`<p class="empty">No gates defined. Nothing here can prove work is done mechanically.</p>`
        : html`<div class="table-wrap">
            <table class="data">
              <thead>
                <tr><th>Name</th><th>Command</th></tr>
              </thead>
              <tbody>
                ${config.gates.map(
                  (gate) => html`<tr key=${gate.name}>
                    <td class="mono">${gate.name}</td>
                    <td><${Copy} text=${gate.command.join(' ')} /></td>
                  </tr>`,
                )}
              </tbody>
            </table>
          </div>`}
    <//>

    <${Card} title="Installed here">
      <dl class="kv">
        <dt>Path</dt>
        <dd class="mono truncate">${project.path}</dd>
        <dt>Rules</dt>
        <dd>${config.rules.core} managed · ${config.rules.project} yours</dd>
        <dt>Enabled tools</dt>
        <dd>${enabledTools.length ? enabledTools.join(', ') : 'none (AGENTS.md only)'}</dd>
        ${config.questions ? html`<dt>Questions</dt><dd>${config.questions}</dd>` : null}
        ${config.notify ? html`<dt>Notifications</dt><dd>${config.notify}</dd>` : null}
        <dt>Check it</dt>
        <dd><${Copy} text="plumb doctor" /></dd>
      </dl>
    <//>
  </div>`;
}
