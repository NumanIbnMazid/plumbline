/**
 * Shared vocabulary and presentational primitives.
 *
 * `html` is re-exported from here so no view has to know where the view layer
 * physically lives — swapping the vendored bundle is a one-line change.
 */
import { html, useEffect, useState } from '../vendor/preact.js';

export { html } from '../vendor/preact.js';

/** The dashboard teaches its own vocabulary rather than assuming it. */
export const GLOSSARY = {
  A0: 'A0 — a note for you. Useful context, no decision needed; the run keeps going.',
  A1: 'A1 — a decision is needed. One thread is parked; every independent thread keeps moving.',
  A2: 'A2 — stop. Continuing would be unsafe, so the run checkpointed and halted until you decide.',
  M0: 'M0 interactive — you are present. Checkpoints at phase ends.',
  M1: 'M1 supervised — you are reachable within hours. Checkpoints after each unit; watchdog optional.',
  M2: 'M2 unattended — you are away. Never waits on a question, checkpoints every 30 minutes, watchdog required.',
  active: 'active — work is in progress and nothing is waiting on you.',
  paused: 'paused — the owner paused this run. The watchdog waits before another launch without spending an attempt.',
  parked: 'parked — an A1 is open, so one thread waits while independent work continues.',
  stopped: 'stopped — an A2 halted the run, or a ceiling was reached. It needs you.',
  complete: 'complete — the backlog is empty and completion was recorded with gate evidence.',
  idle: 'idle — governance is installed and no run is currently open.',
  agentic: 'agentic mode — the workflow governs every session in that project.',
  regular: 'regular mode — the rules still apply, but the autonomous machinery is opt-in.',
  gate: 'A gate is a command that proves work is done — tests, typecheck, lint. No gates means "done" cannot be proven mechanically.',
  winddown:
    'Wind-down threshold — past this share of a ceiling the run stops starting new work and finishes or checkpoints what is in flight.',
  watchdog:
    'Watchdog — supervises an unattended run from outside, waiting out usage limits and retrying crashes.',
  resumes:
    'Resumes — times the supervisor waited out a usage limit and relaunched from the checkpoint.',
  spend: 'Recorded spend — summed from the run ledger. "Not recorded" means nothing wrote cost, which is not the same as free.',
  heartbeat: 'Heartbeat — the supervisor writes one while it is alive. A stale heartbeat means the run is not being watched right now.',
  managed: 'Managed file — Plumbline replaces it on upgrade. Lasting changes belong in .plumbline/project/ instead.',
};

/** A term with an explanation, reachable by keyboard as well as by pointer. */
export function Term({ k, children }) {
  const tip = GLOSSARY[k];
  if (!tip) return html`<span>${children ?? k}</span>`;
  return html`<span class="term" tabindex="0" role="note" data-tip=${tip}>${children ?? k}</span>`;
}

export const TONE = { complete: 'ok', stopped: 'stop', parked: 'park', paused: 'warn', active: 'accent', idle: '' };

/** Only A1 and A2 entries wait on the owner; A0 is an informational note. */
export function actionableAttention(run) {
  return (run?.attention ?? []).filter((entry) => entry.level !== 'A0');
}

export function runKey(run) {
  return `${run?.project ?? ''}::${run?.runId ?? ''}`;
}

export function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
}

export function ago(stamp) {
  if (!stamp) return '';
  const then = new Date(String(stamp).replace(' ', 'T'));
  if (Number.isNaN(then.getTime())) return String(stamp);
  const secs = Math.max(0, Math.round((Date.now() - then.getTime()) / 1000));
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`;
  if (secs < 86_400) return `${Math.round(secs / 3600)}h ago`;
  return `${Math.round(secs / 86_400)}d ago`;
}

/** Truthful run spend label: distinguishes unrecorded, measured zero, partial, and complete. */
export function formatRunSpend(budget) {
  if (!budget?.costRecorded) return { text: 'not recorded', muted: true, partial: false };
  const amount = `$${Number(budget.spentUsd || 0).toFixed(2)}`;
  if (budget.costPartial) {
    return {
      text: `${amount} (partial)`,
      muted: false,
      partial: true,
      detail: `${budget.entriesPriced}/${budget.entriesTotal} entries priced`,
    };
  }
  return { text: amount, muted: false, partial: false };
}

/** Aggregate 7-day spend across readable projects without turning unknown spend into $0.00. */
export function summarizeSpend7d(projects) {
  let total = 0;
  let recordedRuns = 0;
  let unpricedRuns = 0;
  let partialRuns = 0;
  let runs7d = 0;
  for (const project of projects) {
    const stats = project.stats ?? {};
    runs7d += stats.runs7d ?? 0;
    const hasStatsFlags = typeof stats.spendRecorded7d === 'boolean';
    if (hasStatsFlags) {
      if (stats.spendRecorded7d) {
        total += Number(stats.spendUsd7d) || 0;
        recordedRuns += (stats.pricedRuns7d ?? 0) + (stats.partialRuns7d ?? 0);
      }
      partialRuns += stats.partialRuns7d ?? 0;
      unpricedRuns += stats.unpricedRuns7d ?? 0;
    } else {
      // Fallback for older payloads that lack the new stats fields.
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      for (const run of project.runs ?? []) {
        const started = new Date(String(run.started ?? '').replace(' ', 'T')).getTime();
        if (Number.isNaN(started) || started < cutoff) continue;
        if (run.budget?.costRecorded) {
          total += Number(run.budget.spentUsd) || 0;
          recordedRuns += 1;
          if (run.budget.costPartial) partialRuns += 1;
        } else {
          unpricedRuns += 1;
        }
      }
    }
  }
  if (recordedRuns === 0) {
    return {
      recorded: false,
      partial: false,
      value: 'Not recorded',
      note: runs7d === 0 ? 'no runs in 7 days' : `${plural(runs7d, 'run', 'runs')} unpriced`,
    };
  }
  const missing = unpricedRuns + partialRuns;
  const amount = `$${total.toFixed(2)}`;
  if (missing > 0) {
    return {
      recorded: true,
      partial: true,
      value: amount,
      note: `partial · ${plural(missing, 'run', 'runs')} unpriced`,
    };
  }
  return {
    recorded: true,
    partial: false,
    value: amount,
    note: total === 0 ? 'measured $0.00 in ledgers' : 'from run ledgers',
  };
}

/** Anything waiting on the owner sorts first, then stopped/paused, then live work, then complete. */
export function byUrgency(a, b) {
  const rank = (run) => {
    const open = actionableAttention(run);
    if (open.some((entry) => entry.level === 'A2') || run.state === 'stopped') return 0;
    if (open.length > 0 || run.state === 'parked') return 1;
    if (run.state === 'paused') return 2;
    if (run.state === 'active') return 3;
    return 4;
  };
  return rank(a) - rank(b) || String(b.lastActivity).localeCompare(String(a.lastActivity));
}

export function Pill({ tone = '', children }) {
  return html`<span class=${`pill ${tone}`}>${children}</span>`;
}

export function StatePill({ state }) {
  return html`<span class=${`pill ${TONE[state] ?? ''}`}><i class="dot" /><${Term} k=${state}>${state}<//></span>`;
}

export function Bar({ pct, tone = '' }) {
  const width = Math.max(0, Math.min(100, Number(pct) || 0));
  return html`<div class=${`bar ${tone}`}><i style=${`width:${width}%`} /></div>`;
}

export function Card({ title, actions, children, flush = false }) {
  return html`<section class="card">
    ${title
      ? html`<header class="card-head">
          <h2>${title}</h2>
          ${actions ? html`<div class="spacer" />${actions}` : null}
        </header>`
      : null}
    <div class=${flush ? 'card-body flush' : 'card-body'}>${children}</div>
  </section>`;
}

export function Empty({ children }) {
  return html`<p class="empty">${children}</p>`;
}

/** A copyable command. Clipboard failures are reported, never swallowed. */
export function Copy({ text }) {
  const [state, setState] = useState('');
  useEffect(() => {
    if (!state) return undefined;
    const timer = setTimeout(() => setState(''), 1400);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('press ⌘C');
    }
  };
  return html`<span class="row"
    ><code class="truncate">${text}</code
    ><button type="button" class="copy" onClick=${copy}>${state || 'copy'}</button></span
  >`;
}

export function Segmented({ value, options, onChange, disabled = false }) {
  return html`<div class="seg">
    ${options.map(
      (option) => html`<button
        type="button"
        aria-pressed=${String(option.value === value)}
        disabled=${disabled}
        onClick=${() => onChange(option.value)}
      >
        ${option.label}
      </button>`,
    )}
  </div>`;
}
