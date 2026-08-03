/**
 * Shared vocabulary and presentational primitives.
 *
 * `html` is re-exported from here so no view has to know where the view layer
 * physically lives — swapping the vendored bundle is a one-line change.
 */
import { html, useEffect, useState } from '../vendor/preact.js';

export { html } from '../vendor/preact.js';

/** The dashboard should teach its own vocabulary rather than assume it. */
export const GLOSSARY = {
  A0: 'A0 — a note for you. Useful context, no decision needed; the run keeps going.',
  A1: 'A1 — a decision is needed. One thread is parked; every independent thread keeps moving.',
  A2: 'A2 — stop. Continuing would be unsafe, so the run checkpointed and halted until you decide.',
  M0: 'M0 interactive — you are present. The agent asks freely and checkpoints at phase ends.',
  M1: 'M1 supervised — you are reachable within hours. Checkpoints after each unit; watchdog optional.',
  M2: 'M2 unattended — you are away. It never waits on a question, checkpoints constantly, and the watchdog is required.',
  active: 'active — work is in progress and nothing is waiting on you.',
  paused: 'paused — the owner paused this run. The watchdog waits before another launch and does not consume an attempt.',
  parked: 'parked — an A1 is open, so one thread waits while the rest continues.',
  stopped: 'stopped — an A2 halted the run, or a ceiling was reached. It needs you.',
  complete: 'complete — the backlog is empty and completion was recorded with gate evidence.',
  idle: 'idle — governance is installed and no run is currently open.',
  agentic: 'agentic mode — the workflow governs every session in that project.',
  regular: 'regular mode — the rules still apply, but the autonomous machinery is opt-in.',
  gate: 'A gate is a command that proves work is done — tests, typecheck, lint. No gates means "done" cannot be proven mechanically.',
  winddown:
    'Wind-down threshold — past this share of a ceiling the run stops starting new work and finishes or checkpoints what is in flight, so hitting the ceiling costs one unit instead of a night.',
  watchdog:
    'Watchdog — supervises an unattended run from outside, waiting out usage limits and retrying crashes so a cut resumes itself.',
  resumes:
    'Resumes — times the supervisor waited out a usage limit and relaunched from the checkpoint. Normal operation on a long run, not a fault.',
  spend: 'Recorded spend — summed from the run ledger. "No spend recorded" means nothing wrote it, which is not the same as free.',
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

/** Anything waiting on the owner sorts first, then live work, then the rest. */
export function byUrgency(a, b) {
  const rank = (run) => {
    if (run.attention.some((entry) => entry.level === 'A2')) return 0;
    if (run.attention.length > 0) return 1;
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
