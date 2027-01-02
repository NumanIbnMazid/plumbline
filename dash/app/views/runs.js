import {
  Bar,
  Card,
  Copy,
  Empty,
  Pill,
  StatePill,
  Term,
  actionableAttention,
  ago,
  byUrgency,
  formatRunSpend,
  html,
  plural,
  runKey,
} from '../ui.js';
import { useEffect, useRef, useState } from '../../vendor/preact.js';
import { api, resolveSelectedRun } from '../state.js';

const COLUMNS = [
  {
    key: 'needs-you',
    label: 'Needs you',
    match: (run) => actionableAttention(run).length > 0 || run.state === 'stopped',
  },
  {
    key: 'active',
    label: 'In progress',
    match: (run) => ['active', 'paused', 'parked'].includes(run.state),
  },
  {
    key: 'complete',
    label: 'Complete',
    match: (run) => run.state === 'complete',
  },
];

function backlog(run) {
  const total = run.progress.done + run.progress.inflight + run.progress.notStarted;
  return { total, pct: total > 0 ? (run.progress.done / total) * 100 : 0 };
}

export function unitRows(run) {
  return run?.unitProgress ?? [];
}

function UnitProgress({ run }) {
  const units = unitRows(run);
  if (units.length === 0) {
    return html`<${Card} title="Unit progress"><${Empty}>No plan.json units recorded for this run.<//><//>`;
  }
  const gateLabel = (gate) => {
    if (gate.status === 'not-recorded') return 'not recorded';
    return `${gate.status}${gate.names.length ? ` · ${gate.names.join(', ')}` : ''}`;
  };
  return html`<${Card} title="Unit progress" flush=${true}>
    <p class="small progress-goal"><strong>Goal:</strong> ${run.goal || 'not recorded'}</p>
    <div class="table-wrap">
      <table class="data unit-progress">
        <thead><tr><th>Unit</th><th>State</th><th>Owner role</th><th>Gate</th><th>Findings</th><th>Commit</th></tr></thead>
        <tbody>
          ${units.map(
            (unit) => html`<tr key=${unit.unit}>
              <td><div class="mono">${unit.unit}</div>${unit.summary ? html`<div class="tiny muted">${unit.summary}</div>` : null}</td>
              <td><${Pill} tone=${unit.state === 'done' ? 'ok' : unit.state === 'in-flight' ? 'accent' : ''}>${unit.state}<//></td>
              <td class="tiny">${unit.role}</td>
              <td class="tiny">${gateLabel(unit.gate)}<div class="muted">${unit.sources.gate ?? 'no linked source'}</div></td>
              <td class="tiny">${unit.findings.length ? plural(unit.findings.length, 'finding', 'findings') : 'none recorded'}</td>
              <td class="mono tiny">${unit.commit ?? 'not recorded'}</td>
            </tr>`,
          )}
        </tbody>
      </table>
    </div>
    <p class="tiny muted progress-note">Per-unit gates and commits are shown only when their evidence names the unit; a later run-wide pass is never borrowed.</p>
  <//>`;
}

function Summary({ run }) {
  const [summary, setSummary] = useState(null);
  useEffect(() => {
    let cancelled = false;
    setSummary(null);
    api
      .summary(run.runId, run.project)
      .then((result) => !cancelled && setSummary(result))
      .catch((error) => !cancelled && setSummary({ error: error.message }));
    return () => {
      cancelled = true;
    };
  }, [run.runId, run.project]);

  if (!summary) return html`<${Card} title="Session summary"><p class="small muted" style="margin:0">Assembling from run files…</p><//>`;
  if (summary.error) return html`<${Card} title="Session summary"><${Empty}>Could not assemble the summary: ${summary.error}<//><//>`;
  const verification = summary.verification.absent
    ? 'none recorded'
    : `${summary.verification.passed.length} passed · ${summary.verification.failed.length} failed`;
  return html`<${Card} title="Session summary">
    <dl class="kv summary-kv">
      <dt>Outcome</dt><dd>${summary.outcome.status}${summary.outcome.detail ? ` — ${summary.outcome.detail}` : ''}</dd>
      <dt>Window</dt><dd>${summary.window.label}</dd>
      <dt>Changes</dt><dd>${summary.changes.summary || summary.changes.unavailable || 'none recorded'}</dd>
      <dt>Verification</dt><dd>${verification}</dd>
      <dt>Findings</dt><dd>${summary.findings.absent ? 'none recorded' : `${summary.findings.items.length} recorded`}</dd>
      <dt>Decisions</dt><dd>${summary.decisions.absent ? 'none recorded' : `${summary.decisions.items.length} recorded`}</dd>
      <dt>Owner attention</dt><dd>${summary.attention.absent ? 'none recorded' : `${summary.attention.items.length} open`}</dd>
      <dt>Remaining</dt><dd>${summary.remaining.absent ? 'none recorded' : `${summary.remaining.inflight.length} in flight · ${summary.remaining.notStarted.length} not started`}</dd>
      <dt>Cost</dt><dd>${summary.cost.label}</dd>
    </dl>
    <p class="tiny muted" style="margin:10px 0 0">Deterministic schema v${summary.schemaVersion}; every value comes from the source-labelled summary API.</p>
  <//>`;
}

export function createFindingRequestGate() {
  let generation = 0;
  return {
    begin: (name) => ({ name, generation: ++generation }),
    cancel: () => { generation += 1; },
    isCurrent: (request, name) => request.generation === generation && request.name === name,
  };
}

function Findings({ run }) {
  const [open, setOpen] = useState(null);
  const [body, setBody] = useState(null);
  const requests = useRef(null);
  if (!requests.current) requests.current = createFindingRequestGate();
  if (!run.findings?.length) return html`<${Card} title="Findings"><${Empty}>No finding artifacts recorded for this run.<//><//>`;

  const show = async (finding) => {
    if (open === finding.name) {
      requests.current.cancel();
      setOpen(null);
      setBody(null);
      return;
    }
    setOpen(finding.name);
    setBody(null);
    const request = requests.current.begin(finding.name);
    try {
      const result = await api.finding(run.runId, run.project, finding.name);
      if (requests.current.isCurrent(request, finding.name)) setBody({ ...result, name: finding.name });
    } catch (error) {
      if (requests.current.isCurrent(request, finding.name)) setBody({ name: finding.name, error: error.message });
    }
  };

  return html`<${Card} title="Findings" flush=${true}>
    ${run.findings.map(
      (finding) => html`<div class="finding" key=${finding.name}>
        <button type="button" class="doc-item" aria-current=${String(open === finding.name)} onClick=${() => show(finding)}>
          <span><span class="mono">${finding.name}</span><span class="tiny muted finding-excerpt">${finding.excerpt || 'No excerpt recorded.'}</span></span>
          <span class="path">${finding.role}/${finding.unit}</span>
        </button>
        ${open === finding.name
          ? body?.name === finding.name && body?.error
            ? html`<p class="notice stop">${body.error}</p>`
            : html`<pre class="finding-body">${body?.name === finding.name ? body.markdown : 'Reading…'}</pre>`
          : null}
      </div>`,
    )}
  <//>`;
}

export function AttentionAnswer({ run, entry, index = 0 }) {
  const [answer, setAnswer] = useState('');
  const [status, setStatus] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    if (!answer.trim()) return;
    setStatus('Saving…');
    try {
      await api.controlRun({
        action: 'answer',
        project: run.project ?? '',
        runId: run.runId,
        entryId: entry.entryId,
        question: entry.question,
        answer,
      });
      setAnswer('');
      setStatus('Answer recorded.');
    } catch (error) {
      setStatus(error.message);
    }
  };
  const inputId = `answer-${encodeURIComponent(run.project ?? '')}-${run.runId}-${index}`;
  return html`<form class="control-form" onSubmit=${submit}>
    <label class="tiny" for=${inputId}>Your answer</label>
    <div class="control-row">
      <input
        id=${inputId}
        type="text"
        maxlength="4096"
        value=${answer}
        onInput=${(event) => setAnswer(event.currentTarget.value)}
      />
      <button type="submit" class="btn primary sm" disabled=${!answer.trim() || status === 'Saving…'}>Record answer</button>
    </div>
    ${status ? html`<span class="tiny muted" role="status">${status}</span>` : null}
  </form>`;
}

function RunControls({ run }) {
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const stopInputId = `stop-${encodeURIComponent(run.project ?? '')}-${run.runId}`;
  const act = async (action, fields = {}) => {
    setBusy(true);
    setStatus('Saving…');
    try {
      const result = await api.controlRun({ action, project: run.project ?? '', runId: run.runId, ...fields });
      setStatus(
        action === 'pause'
          ? result.changed ? 'Run paused.' : 'Run was already paused.'
          : action === 'resume'
            ? result.changed ? 'Run resumed.' : 'Run was not paused.'
            : 'Stop recorded. The supervisor will not relaunch this run.',
      );
      if (action === 'stop') setReason('');
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  };

  if (run.state === 'complete') return null;
  return html`<${Card} title="Run controls">
    <p class="small muted control-copy">
      These controls write inert run state. They cannot start an agent or send a command.
    </p>
    <div class="control-row">
      ${run.paused
        ? html`<button type="button" class="btn primary" disabled=${busy} onClick=${() => act('resume')}>Resume run</button>`
        : run.state !== 'stopped'
          ? html`<button type="button" class="btn" disabled=${busy} onClick=${() => act('pause')}>Pause after this attempt</button>`
          : null}
      <${Pill} tone=${run.paused ? 'warn' : run.state === 'stopped' ? 'stop' : ''}>${run.paused ? 'paused' : run.state}<//>
    </div>
    ${run.state !== 'stopped'
      ? html`<form class="control-form stop-control" onSubmit=${(event) => { event.preventDefault(); if (reason.trim()) act('stop', { reason }); }}>
          <label for=${stopInputId}>Stop reason</label>
          <div class="control-row">
            <input
              id=${stopInputId}
              type="text"
              maxlength="4096"
              value=${reason}
              placeholder="What must change before this run continues?"
              onInput=${(event) => setReason(event.currentTarget.value)}
            />
            <button type="submit" class="btn stop-action" disabled=${busy || !reason.trim()}>Stop run</button>
          </div>
        </form>`
      : null}
    ${status ? html`<p class="small muted control-status" role="status">${status}</p>` : null}
  <//>`;
}

function RunCard({ run, onOpen, showProject }) {
  const tone = run.state === 'complete'
    ? 'c-ok'
    : run.state === 'stopped'
      ? 'c-stop'
      : run.state === 'parked'
        ? 'c-park'
        : run.state === 'paused'
          ? 'c-warn'
          : 'c-active';
  const { total, pct } = backlog(run);
  const open = actionableAttention(run);
  const worst = open.find((entry) => entry.level === 'A2') ?? open[0];
  return html`<button type="button" class=${`run-card ${tone}`} onClick=${() => onOpen(run)}>
    <div class="slug truncate">${run.runId}</div>
    ${run.goal ? html`<div class="goal">${run.goal}</div>` : null}
    ${total > 0 ? html`<${Bar} pct=${pct} tone=${run.state === 'complete' ? 'ok' : run.state === 'paused' ? 'warn' : ''} />` : null}
    <div class="meta">
      ${worst ? html`<${Pill} tone=${worst.level === 'A2' ? 'stop' : 'park'}><${Term} k=${worst.level} /><//>` : null}
      ${!worst && (run.state === 'paused' || run.state === 'stopped') ? html`<${StatePill} state=${run.state} />` : null}
      ${total > 0 ? html`<span>${run.progress.done}/${total} done</span>` : null}
      <span>${ago(run.lastActivity)}</span>
      ${showProject && run.projectName ? html`<span class="truncate">· ${run.projectName}</span>` : null}
    </div>
  </button>`;
}

export function RunBoard({ runs, onOpen, showProject = false }) {
  const placed = new Set();
  const columns = COLUMNS.map((column) => {
    const items = runs.filter((run) => !placed.has(run) && column.match(run));
    for (const item of items) placed.add(item);
    return { ...column, items: [...items].sort(byUrgency) };
  });
  return html`<div class="board">
    ${columns.map(
      (column) => html`<div class="column" key=${column.key}>
        <header>${column.label}<span class="n">${column.items.length}</span></header>
        ${column.items.length === 0
          ? html`<p class="empty">Nothing here.</p>`
          : column.items.map(
              (run) => html`<${RunCard} key=${runKey(run)} run=${run} onOpen=${onOpen} showProject=${showProject} />`,
            )}
      </div>`,
    )}
  </div>`;
}

export function RunTable({ runs, onOpen, showProject = false }) {
  if (runs.length === 0) return html`<${Empty}>No runs recorded yet.<//>`;
  const sorted = [...runs].sort(byUrgency);
  return html`<div class="table-wrap">
    <table class="data">
      <thead>
        <tr>
          <th>Run</th>
          ${showProject ? html`<th>Project</th>` : null}
          <th>State</th>
          <th>Backlog</th>
          <th>Spend</th>
          <th>Gates</th>
          <th>Activity</th>
        </tr>
      </thead>
      <tbody>
        ${sorted.map((run) => {
          const { total } = backlog(run);
          const passed = run.gates.filter((gate) => gate.ok).length;
          const spend = formatRunSpend(run.budget);
          return html`<tr class="clickable" key=${runKey(run)} onClick=${() => onOpen(run)}>
            <td>
              <button
                type="button"
                class="row-link mono truncate"
                onClick=${(event) => {
                  event.stopPropagation();
                  onOpen(run);
                }}
              >
                ${run.runId}
              </button>
              ${run.goal ? html`<div class="tiny muted truncate">${run.goal}</div>` : null}
            </td>
            ${showProject ? html`<td class="tiny truncate">${run.projectName ?? run.project}</td>` : null}
            <td><${StatePill} state=${run.state} /></td>
            <td class="mono tiny">${total > 0 ? `${run.progress.done}/${total}` : '—'}</td>
            <td class="mono tiny" title=${spend.detail ?? ''}>
              ${spend.muted ? html`<span class="muted">${spend.text}</span>` : spend.text}
            </td>
            <td class="mono tiny">${run.gates.length > 0 ? `${passed}/${run.gates.length}` : '—'}</td>
            <td class="tiny muted">${ago(run.lastActivity)}</td>
          </tr>`;
        })}
      </tbody>
    </table>
  </div>`;
}

function Lessons({ run }) {
  const [state, setState] = useState({});
  if (!run.lessons || run.lessons.length === 0) return null;

  const promote = async (lesson) => {
    setState({ ...state, [lesson.index]: 'working' });
    try {
      const result = await api.promoteLesson({ project: run.project, runId: run.runId, index: lesson.index });
      setState({ ...state, [lesson.index]: `promoted to ${result.path}` });
    } catch (error) {
      setState({ ...state, [lesson.index]: error.message });
    }
  };

  return html`<${Card} title="What this run learned" flush=${true}>
    ${run.lessons.map(
      (lesson) => html`<div class="attn A0" key=${lesson.index}>
        <div class="q">${lesson.text}</div>
        ${lesson.why ? html`<p class="small" style="margin:5px 0 0">${lesson.why}</p>` : null}
        <div class="row" style="margin-top:8px">
          <span class="where" style="margin:0">${lesson.ts}</span>
          <div style="margin-left:auto">
            ${lesson.promoted
              ? html`<${Pill} tone="ok">in your project rules<//>`
              : state[lesson.index]
                ? html`<span class="tiny muted">${state[lesson.index]}</span>`
                : html`<button type="button" class="btn sm" onClick=${() => promote(lesson)}>
                    Promote to project rules
                  </button>`}
          </div>
        </div>
      </div>`,
    )}
    <p class="small muted" style="margin:0;padding:10px 14px 14px">
      Promoting appends to <code>.plumbline/project/50-lessons.md</code>, which is yours — upgrades never touch it.
    </p>
  <//>`;
}

const STATUS = { A: 'added', M: 'changed', D: 'deleted', R: 'renamed', C: 'copied' };

function Diff({ run }) {
  const [state, setState] = useState(null);
  const [open, setOpen] = useState(null);
  const [patch, setPatch] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setState(null);
    setOpen(null);
    setPatch(null);
    api
      .diff(run.runId, run.project)
      .then((result) => !cancelled && setState(result))
      .catch((error) => !cancelled && setState({ error: error.message }));
    return () => {
      cancelled = true;
    };
  }, [run.runId, run.project]);

  const show = async (file) => {
    if (open === file) {
      setOpen(null);
      return;
    }
    setOpen(file);
    setPatch(null);
    try {
      setPatch(await api.diff(run.runId, run.project, file));
    } catch (error) {
      setPatch({ patch: `Could not read that diff: ${error.message}` });
    }
  };

  if (!state) return html`<${Card} title="What changed"><p class="muted small" style="margin:0">Reading…</p><//>`;
  if (state.error || state.unavailable) {
    return html`<${Card} title="What changed">
      <p class="muted small" style="margin:0">${state.error ?? state.unavailable}</p>
    <//>`;
  }

  return html`<${Card} title="What changed" flush=${true} actions=${state.summary ? html`<span class="tiny muted">${state.summary}</span>` : null}>
    ${!state.baseKnown
      ? html`<div class="notice warn">
          This run has no recorded starting commit, so its diff cannot be separated from other work. Runs created from
          now on record one.
        </div>`
      : null}
    ${state.files.length === 0
      ? html`<${Empty}>No tracked file changed.<//>`
      : state.files.map(
          (entry) => html`<div key=${entry.path} style="border-bottom:1px solid var(--line)">
            <button
              type="button"
              class="doc-item"
              aria-current=${String(open === entry.path)}
              onClick=${() => show(entry.path)}
            >
              <span class="mono">${entry.path}</span>
              <span class="path">${STATUS[entry.status[0]] ?? entry.status}</span>
            </button>
            ${open === entry.path
              ? html`<pre
                  class="mono tiny"
                  style="margin:0;padding:10px 14px;overflow-x:auto;background:var(--panel-2);white-space:pre"
                >
${patch ? patch.patch : 'Reading…'}${patch?.truncated ? '\n\n… truncated. Read the rest with git.' : ''}</pre
                >`
              : null}
          </div>`,
        )}
  <//>`;
}

export function RunDetail({ run, onBack, backLabel = '← All runs' }) {
  const { total, pct } = backlog(run);
  const passed = run.gates.filter((gate) => gate.ok).length;
  const beat = run.supervisor;
  const spend = formatRunSpend(run.budget);
  const openAttention = actionableAttention(run);
  const notes = (run.attention ?? []).filter((entry) => entry.level === 'A0');

  return html`<div class="stack">
    <div class="row">
      <button type="button" class="btn ghost" onClick=${onBack}>${backLabel}</button>
      <${StatePill} state=${run.state} />
      <${Pill}><${Term} k=${run.mode}>${run.mode}<//><//>
      ${run.projectName ? html`<${Pill}>${run.projectName}<//>` : null}
      ${run.ticket ? html`<${Pill}>${run.ticket}<//>` : null}
    </div>

    <${Card} title=${run.runId}>
      ${run.goal ? html`<p style="margin:0 0 12px">${run.goal}</p>` : null}
      ${total > 0 ? html`<${Bar} pct=${pct} tone=${run.state === 'complete' ? 'ok' : run.state === 'paused' ? 'warn' : ''} />` : null}
      <dl class="kv" style="margin-top:14px">
        <dt>Backlog</dt>
        <dd>${total > 0 ? `${run.progress.done} done · ${run.progress.inflight} in flight · ${run.progress.notStarted} not started` : 'no checkpoint yet'}</dd>
        <dt><${Term} k="spend">Spend<//></dt>
        <dd>
          ${run.budget.costRecorded
            ? `${spend.detail ? `$${Number(run.budget.spentUsd || 0).toFixed(2)} (partial: ${spend.detail})` : spend.text}${run.budget.pct ? ` — ${run.budget.pct}% of ceiling` : ''}`
            : 'not recorded'}
        </dd>
        <dt><${Term} k="gate">Gates<//></dt>
        <dd>${run.gates.length > 0 ? `${passed} of ${run.gates.length} passing` : 'none run here yet'}</dd>
        <dt><${Term} k="resumes">Resumes<//></dt>
        <dd>${run.resumes} · ${plural(run.attempts, 'attempt', 'attempts')}</dd>
        <dt>Started</dt>
        <dd>${run.started || '—'}</dd>
        <dt>Last activity</dt>
        <dd>${ago(run.lastActivity)} <span class="muted tiny">${run.lastActivity}</span></dd>
        <dt><${Term} k="heartbeat">Supervisor<//></dt>
        <dd>${beat ? `${beat.state ?? 'running'} · ${ago(beat.ts)}` : html`<span class="muted">not supervised</span>`}</dd>
      </dl>
    <//>

    ${openAttention.length > 0
      ? html`<${Card} title="Waiting on you" flush=${true}>
          ${openAttention.map(
            (entry, index) => html`<div class=${`attn ${entry.level}`} key=${entry.entryId || index}>
              <div class="q">${entry.question}</div>
              ${entry.why ? html`<p class="small" style="margin:6px 0 0">${entry.why}</p>` : null}
              ${entry.recommendation ? html`<p class="small" style="margin:4px 0 0"><strong>Recommended:</strong> ${entry.recommendation}</p>` : null}
              ${entry.needed ? html`<p class="small" style="margin:4px 0 0"><strong>Needed from you:</strong> ${entry.needed}</p>` : null}
              <div class="where">${entry.level} · ${entry.ts}${entry.raisedBy ? ` · raised by ${entry.raisedBy} via ${entry.raisedVia || 'unknown'}` : ''}</div>
              <${AttentionAnswer} run=${run} entry=${entry} index=${index} />
            </div>`,
          )}
        <//>`
      : null}

    ${notes.length > 0
      ? html`<${Card} title="Notes (A0)" flush=${true}>
          ${notes.map(
            (entry, index) => html`<div class="attn A0" key=${entry.entryId || index}>
              <div class="q">${entry.question}</div>
              ${entry.why ? html`<p class="small" style="margin:5px 0 0">${entry.why}</p>` : null}
              <div class="where">A0 · ${entry.ts} · no action required</div>
            </div>`,
          )}
        <//>`
      : null}

    <${RunControls} run=${run} />

    <${Summary} run=${run} />

    <${UnitProgress} run=${run} />

    <${Findings} run=${run} />

    <${Diff} run=${run} />

    <${Lessons} run=${run} />

    ${run.gates.length > 0
      ? html`<${Card} title="Verification log" flush=${true}>
          <div class="table-wrap">
            <table class="data">
              <thead>
                <tr><th>Gate</th><th>Result</th><th>When</th></tr>
              </thead>
              <tbody>
                ${run.gates
                  .slice()
                  .reverse()
                  .map(
                    (gate, index) => html`<tr key=${index}>
                      <td class="mono">${gate.gate}</td>
                      <td><${Pill} tone=${gate.ok ? 'ok' : 'stop'}>${gate.ok ? 'passed' : 'failed'}<//></td>
                      <td class="tiny muted">${gate.ts}</td>
                    </tr>`,
                  )}
              </tbody>
            </table>
          </div>
        <//>`
      : null}

    <${Card} title="Continue or hand off">
      <p class="small muted" style="margin:0 0 8px">
        Say <em>continue the plumbline run</em> in any wired tool, or print a portable handoff brief:
      </p>
      <${Copy} text=${`plumb handoff ${run.runId}`} />
    <//>
  </div>`;
}

/** The runs view: board and table are the same data at two densities. */
export function RunsView({ runs, showProject, route, onOpenRun, onBack, backLabel }) {
  const [localOpen, setLocalOpen] = useState(null);
  const [layout, setLayout] = useState('board');

  const open = route?.run
    ? resolveSelectedRun(runs, route)
    : localOpen
      ? runs.find((run) => runKey(run) === localOpen)
      : null;

  const handleOpen = (run) => {
    if (onOpenRun) onOpenRun(run);
    else setLocalOpen(runKey(run));
  };
  const handleBack = () => {
    if (onBack) onBack();
    else setLocalOpen(null);
  };

  if (open) return html`<${RunDetail} key=${runKey(open)} run=${open} onBack=${handleBack} backLabel=${backLabel} />`;

  return html`<div class="stack">
    ${route?.run
      ? html`<div class="card notice warn">
          Could not find run <code>${route.run}</code> in the current view.
          <button type="button" class="btn sm ghost" style="margin-left:8px" onClick=${handleBack}>Clear</button>
        </div>`
      : null}
    <div class="row">
      <span class="small muted">${plural(runs.length, 'run', 'runs')}</span>
      <div style="margin-left:auto" class="row">
        <button type="button" class=${`btn sm ${layout === 'board' ? 'primary' : ''}`} aria-pressed=${String(layout === 'board')} onClick=${() => setLayout('board')}>Board</button>
        <button type="button" class=${`btn sm ${layout === 'table' ? 'primary' : ''}`} aria-pressed=${String(layout === 'table')} onClick=${() => setLayout('table')}>Table</button>
      </div>
    </div>
    ${runs.length === 0
      ? html`<${Card}><${Empty}>No runs here yet. Ask any wired tool to start work and it will open one.<//><//>`
      : layout === 'board'
        ? html`<${RunBoard} runs=${runs} onOpen=${handleOpen} showProject=${showProject} />`
        : html`<${Card} flush=${true}><${RunTable} runs=${runs} onOpen=${handleOpen} showProject=${showProject} /><//>`}
  </div>`;
}
