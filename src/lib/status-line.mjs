import { HEALTH_ICON, activitySummary } from './events.mjs';
import { budgetState } from './budget.mjs';

/**
 * One line that says what is happening, everywhere a line is all there is room for.
 *
 * The dashboard can afford panels and the HUD can afford a paragraph per agent.
 * A status line gets a single row of a terminal that is already full of other
 * things, and it is the only surface the owner sees *without asking for it* —
 * which makes it the one that decides whether governance feels present or
 * theoretical.
 *
 * Composition lives here rather than in the CLI so the two current consumers
 * (`plumb hud --line` and the tool status-line hook) share the same answer,
 * especially for cost, where the honest answer is sometimes not a number.
 */

/**
 * Optional segments are dropped whole when the line does not fit. Required
 * identity segments are abbreviated only after the optional detail is gone.
 *
 * A status line cut mid-word reads as a bug in the tool, and the fragment left
 * behind is often the misleading half ("$0.4" of "$0.42 of $10"). Dropping whole
 * segments in a declared order means a narrow terminal shows less, never
 * something wrong.
 *
 * `keep` marks project, run, active count, and owner attention. Those four are
 * the answer to "is governance here, and does it need me?"; budget and model
 * detail are useful only after that answer fits.
 */
export const SEGMENT_ORDER = ['project', 'run', 'health', 'progress', 'budget', 'mode', 'attention', 'model'];

const DROP_ORDER = ['model', 'mode', 'budget', 'progress'];

/** Terminals lie about width less often than they omit it. 80 is the safe floor. */
export const DEFAULT_WIDTH = 80;

const OPEN_RUN_STATES = new Set(['active', 'parked', 'stopped']);

/** One definition of open, shared by every surface that renders run activity. */
export function openRuns(runs) {
  return runs.filter((run) =>
    OPEN_RUN_STATES.has(run.state)
      || run.attention?.some((entry) => entry.level === 'A1' || entry.level === 'A2'),
  );
}

/**
 * What the tool told us about the session it is drawing this line for.
 *
 * Every tool that has a status line hands the hook a JSON payload on stdin, and
 * every tool uses different keys. Rather than a per-tool parser — which would
 * need updating each time a vendor renames a field — this reads the handful of
 * shapes that exist today and returns nothing at all for anything it does not
 * recognise. A status line that fails to render is worse than one missing the
 * model name.
 */
export function toolContext(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    // A tool that changes its payload format must not blank the status line.
    return {};
  }
  if (!payload || typeof payload !== 'object') return {};
  const model =
    text(payload.model?.display_name) || text(payload.model?.name) || text(payload.model) || text(payload.modelName);
  return {
    model,
    sessionId: text(payload.session_id) || text(payload.sessionId),
    cwd: text(payload.workspace?.current_dir) || text(payload.cwd),
  };
}

/**
 * Build the segments for the runs that are still open.
 *
 * Pure over already-read runs on purpose: `openRuns` owns what "open" means,
 * while the caller pays for the disk reads. That pure boundary keeps
 * composition testable without a repository or a process-wide filesystem
 * fixture.
 */
export function statusSegments(runs, config, { tool = {}, now = Date.now() } = {}) {
  const open = openRuns(runs);
  const project = text(config?.projectName) || 'project';
  const segments = [{ key: 'project', text: `⚖ ${project}`, keep: true }];

  if (open.length === 0) {
    segments.push({ key: 'progress', text: 'no run open' });
    if (tool.model) segments.push({ key: 'model', text: tool.model });
    return segments;
  }

  // The newest run leads. An owner with two runs open cares about the one they
  // just started, and a line that names both fits in neither terminal nor head.
  const run = open[0];
  const others = open.length - 1;
  const runName = text(run.runId);
  segments.push({ key: 'run', text: others > 0 ? `${runName} (+${others})` : runName, keep: true });

  const activity = activitySummary(run.agents ?? []);
  const icon = activity.critical > 0 ? HEALTH_ICON.critical : activity.warning > 0 ? HEALTH_ICON.warning : HEALTH_ICON.healthy;
  segments.push({ key: 'health', text: `${icon} ${activity.active} active`, keep: true });

  const p = run.progress ?? { done: 0, inflight: 0, notStarted: 0 };
  const total = p.done + p.inflight + p.notStarted;
  segments.push({ key: 'progress', text: `${p.done}/${total} done` });

  const budget = budgetState(run, config, { now });
  segments.push({ key: 'budget', text: budgetSegment(budget) });

  const watchdog = run.supervisor ? 'watched' : 'unwatched';
  segments.push({ key: 'mode', text: `${run.mode} ${watchdog}` });

  // Attention is last in the line and first in what survives truncation: it is
  // the only segment that asks the owner for something.
  const waiting = open.flatMap((entry) => entry.attention.filter((item) => item.level !== 'A0'));
  if (waiting.length > 0) {
    const worst = waiting.some((item) => item.level === 'A2') ? 'A2' : 'A1';
    segments.push({ key: 'attention', text: `⚠ ${waiting.length} needs you (${worst})`, keep: true });
  }
  if (tool.model) segments.push({ key: 'model', text: tool.model });
  return segments;
}

/**
 * Cost, or the honest absence of it.
 *
 * `$0.00` on an unmetered run is the specific lie this project exists to
 * prevent, and a status line is where it would be most believed — it looks like
 * a live meter. So an unmetered run says so, in the four characters there is
 * room for, and the wind-down marker is appended rather than replacing the
 * figure: knowing you are past the threshold matters more than the exact
 * percentage, but not instead of it.
 */
function budgetSegment(budget) {
  const base = budget.costRecorded ? (budget.costLabel ?? `$${budget.spentUsd.toFixed(2)}`) : 'cost n/r';
  if (!budget.nearest) return base;
  const pct = Math.round(budget.nearest.pct);
  const marker = budget.reached ? ' ⛔' : budget.windingDown ? ' 🌙' : '';
  return `${base} · ${budget.nearest.name} ${pct}%${marker}`;
}

/** Render exactly one physical line within the caller's terminal width. */
export function renderLine(segments, { width = DEFAULT_WIDTH } = {}) {
  const parsedWidth = Number(width);
  const limit = Number.isFinite(parsedWidth) ? Math.max(0, Math.floor(parsedWidth)) : DEFAULT_WIDTH;
  const kept = segments.map((segment) => ({ ...segment, text: text(segment.text) }));
  const join = () => kept.map((segment) => segment.text).join(' · ');
  for (const key of DROP_ORDER) {
    if (visualWidth(join()) <= limit) break;
    const index = kept.findIndex((segment) => segment.key === key && !segment.keep);
    if (index !== -1) kept.splice(index, 1);
  }
  if (visualWidth(join()) <= limit) return join();

  const targets = kept.map((segment) => visualWidth(segment.text));
  const separators = Math.max(0, kept.length - 1) * visualWidth(' · ');
  let excess = targets.reduce((sum, value) => sum + value, 0) + separators - limit;
  const shrink = (key, floor) => {
    const index = kept.findIndex((segment) => segment.key === key);
    if (index === -1 || excess <= 0 || targets[index] <= floor) return;
    const amount = Math.min(excess, targets[index] - floor);
    targets[index] -= amount;
    excess -= amount;
  };
  shrink('run', 20);
  shrink('project', 20);
  shrink('attention', 7);
  shrink('health', 5);
  for (const key of ['run', 'project', 'attention', 'health']) shrink(key, 1);
  for (let index = 0; excess > 0 && index < targets.length; index += 1) {
    const amount = Math.min(excess, targets[index]);
    targets[index] -= amount;
    excess -= amount;
  }

  const compact = kept
    .map((segment, index) => compactSegment(segment, targets[index]))
    .filter(Boolean)
    .join(' · ');
  return visualWidth(compact) <= limit ? compact : clipEnd(compact, limit);
}

/** The whole job: runs in, one line out. */
export function statusLine(runs, config, options = {}) {
  return renderLine(statusSegments(runs, config, options), options);
}

/**
 * Width as a terminal counts it, not as JavaScript does.
 *
 * The status line is mostly emoji, and `'⚖'.length` is 1 while a terminal draws
 * it in two columns. Measuring by code units would let the line overflow and
 * wrap — which on most terminals eats the row below, the one the owner was
 * reading.
 */
export function visualWidth(text) {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0);
    width += code >= 0x1100 && (code <= 0x115f || code === 0x2329 || code === 0x232a
      || (code >= 0x2e80 && code <= 0xa4cf)
      || (code >= 0xac00 && code <= 0xd7a3)
      || (code >= 0xf900 && code <= 0xfaff)
      || (code >= 0xfe30 && code <= 0xfe6f)
      || (code >= 0xff00 && code <= 0xff60)
      || (code >= 0xffe0 && code <= 0xffe6)
      || (code >= 0x1f300 && code <= 0x1f9ff)
      || (code >= 0x2600 && code <= 0x27bf))
      ? 2
      : 1;
  }
  return width;
}

function text(value) {
  return typeof value === 'string'
    ? value
      .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
      .replace(/[\u0080-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
    : '';
}

function compactSegment(segment, width) {
  if (width <= 0) return '';
  const value = text(segment.text);
  if (visualWidth(value) <= width) return value;
  if (segment.key === 'run') return clipMiddle(value, width);
  if (segment.key === 'project') {
    const name = value.replace(/^⚖\s*/, '');
    return width > 3 ? `⚖ ${clipEnd(name, width - 3)}` : clipEnd(value, width);
  }
  if (segment.key === 'health') {
    const match = /^(\S+)\s+(\d+)\s+active$/.exec(value);
    if (match) {
      for (const candidate of [`${match[1]} ${match[2]}a`, `${match[2]}a`]) {
        if (visualWidth(candidate) <= width) return candidate;
      }
    }
  }
  if (segment.key === 'attention') {
    const match = /^⚠\s+(\d+)\s+needs you\s+\((A[12])\)$/.exec(value);
    if (match) {
      for (const candidate of [`⚠ ${match[1]} needs you ${match[2]}`, `⚠ ${match[1]} ${match[2]}`, match[2]]) {
        if (visualWidth(candidate) <= width) return candidate;
      }
    }
  }
  return clipEnd(value, width);
}

function clipEnd(value, width) {
  if (width <= 0) return '';
  if (visualWidth(value) <= width) return value;
  if (width === 1) return '…';
  return `${takeStart(value, width - 1)}…`;
}

function clipMiddle(value, width) {
  if (width <= 0) return '';
  if (visualWidth(value) <= width) return value;
  if (width <= 2) return clipEnd(value, width);
  const available = width - 1;
  const left = Math.ceil(available / 2);
  const right = Math.floor(available / 2);
  return `${takeStart(value, left)}…${takeEnd(value, right)}`;
}

function takeStart(value, width) {
  let result = '';
  for (const char of value) {
    if (visualWidth(result + char) > width) break;
    result += char;
  }
  return result;
}

function takeEnd(value, width) {
  let result = '';
  for (const char of [...value].reverse()) {
    if (visualWidth(char + result) > width) break;
    result = char + result;
  }
  return result;
}
