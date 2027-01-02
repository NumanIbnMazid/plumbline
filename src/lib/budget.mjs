import { parseStamp } from './time.mjs';
import { modePolicy } from './modes.mjs';

/**
 * What this run has spent, and which ceiling it is nearest.
 *
 * One implementation, because there were about to be four. The watchdog checked
 * ceilings between attempts, the guard checked nothing, `status` rendered a
 * number, and the dashboard rendered a different one — and each would have
 * drifted from the others the first time a rule changed.
 *
 * The important asymmetry: **elapsed time and attempts are always known, and
 * cost only sometimes is.** Most agent CLIs report no usage at all, so a cost
 * ceiling is the one limit that can silently fail to exist. It must never be
 * the only thing standing between a run and a runaway, and a run with no
 * recorded cost must never be rendered as free.
 */

export function budgetState(run, config, { now = Date.now() } = {}) {
  const ceilings = config?.budgets ?? {};
  const policy = modePolicy(run.mode);

  const spentUsd = run.budget?.spentUsd ?? 0;
  const costRecorded = run.budget?.costRecorded === true;
  const costPartial = run.budget?.costPartial === true;
  const entriesPriced = Number(run.budget?.entriesPriced) || 0;
  const entriesTotal = Number(run.budget?.entriesTotal) || 0;
  const costStatus = run.budget?.costStatus ?? (!costRecorded ? 'unrecorded' : costPartial ? 'partial' : 'recorded');
  const startedMs = parseStamp(run.started);
  const elapsedHours = startedMs === null ? null : Math.max(0, (now - startedMs) / 3_600_000);
  const attempts = run.attempts ?? 0;

  const windDownPct = Number(ceilings.windDownPct) || 80;
  const limits = [];

  const consider = (name, used, limit, unit) => {
    if (!limit || limit <= 0 || used === null) return;
    limits.push({
      name,
      used,
      limit,
      unit,
      pct: Math.min(100, (used / limit) * 100),
      reached: used >= limit,
    });
  };

  // Cost only counts as a limit when somebody recorded it. Treating an
  // unrecorded ledger as "$0 of $25 spent" would report a run at 0% while it
  // burned the ceiling, which is worse than having no cost limit at all.
  if (costRecorded) consider('cost', spentUsd, Number(ceilings.maxCostUsd), 'usd');
  consider('time', elapsedHours, Number(ceilings.maxHours), 'hours');
  consider('iterations', attempts, Number(ceilings.maxIterations), 'attempts');

  const nearest = limits.reduce((worst, entry) => (!worst || entry.pct > worst.pct ? entry : worst), null);
  const reached = limits.find((entry) => entry.reached) ?? null;
  const windingDown = Boolean(nearest && nearest.pct >= windDownPct);

  return {
    spentUsd,
    costRecorded,
    costPartial,
    costStatus,
    entriesPriced,
    entriesTotal,
    elapsedHours,
    attempts,
    limits,
    nearest,
    reached,
    windDownPct,
    windingDown,
    // The mode decides whether wind-down is a refusal or a warning. Blocking an
    // attended session's every turn at 80% would make the guard something
    // people switch off, and a guard that is off enforces nothing.
    windDownEnforced: policy.windDown === 'mandatory',
    // What every surface prints, so none of them can invent its own wording.
    costLabel: !costRecorded
      ? 'cost not recorded'
      : costPartial
        ? `$${spentUsd.toFixed(2)} (partial)`
        : `$${spentUsd.toFixed(2)}`,
  };
}

/** One line for `status`, `doctor`, and the closing report. */
export function describeBudget(state) {
  if (state.limits.length === 0) {
    return state.costRecorded ? `${state.costLabel}, no ceilings configured` : 'cost not recorded, no ceilings configured';
  }
  const near = state.nearest;
  const used = near.name === 'cost' && state.costPartial ? `${formatUsed(near)} (partial)` : formatUsed(near);
  const headline = `${near.name} ${used} of ${formatLimit(near)} (${Math.round(near.pct)}%)`;
  if (state.reached) return `${headline} — ceiling reached`;
  if (state.windingDown) return `${headline} — winding down`;
  return headline;
}

function formatUsed(limit) {
  if (limit.unit === 'usd') return `$${limit.used.toFixed(2)}`;
  if (limit.unit === 'hours') return `${limit.used.toFixed(1)}h`;
  return String(limit.used);
}

function formatLimit(limit) {
  if (limit.unit === 'usd') return `$${limit.limit}`;
  if (limit.unit === 'hours') return `${limit.limit}h`;
  return String(limit.limit);
}

/**
 * Why a turn should not end yet.
 *
 * Wind-down is the single most valuable budget rule — it turns a hard cut from
 * a catastrophe into an interruption — and it was previously enforced only
 * inside the watchdog loop, which means only for unattended runs, which means
 * not for the common case.
 */
export function windDownBlocker(run, config, options) {
  const state = budgetState(run, config, options);
  if (!state.windingDown || !state.windDownEnforced) return null;
  const outstanding = (run.progress?.notStarted ?? 0) + (run.progress?.inflight ?? 0);
  if (outstanding === 0) return null;
  return {
    runId: run.runId,
    state,
    message:
      `${run.runId} is past its wind-down threshold (${describeBudget(state)}) with ${outstanding} unit(s) ` +
      `still open, and ${run.mode} makes wind-down mandatory.\n` +
      'Wind down rather than starting more: stop spawning workers, stop starting units, finish or ' +
      'checkpoint what is in flight, and write a wind-down note in the journal. Reaching the ceiling ' +
      'should then be a non-event.\n' +
      'If the ceiling is wrong, raise it in plumbline.config.json — that is the owner\'s call, not yours.',
  };
}

/**
 * Where the money went.
 *
 * The ledger answered "how much" and nothing else, so the routing rule in
 * `40-budget.md` could not be checked: nobody could tell whether mechanical
 * work had run on the strongest model, which is the most common and most
 * expensive budget mistake there is.
 *
 * Three cuts, because those are the three questions actually asked after a long
 * night: which model class, which role, and which phase.
 */
export function ledgerReport(lines) {
  const recorded = lines.filter((line) => line.costRecorded);
  const group = (key) => {
    const buckets = new Map();
    for (const line of lines) {
      // An unattributed line is counted as unknown rather than dropped: hiding
      // it would make the roll-up add up to less than the total and quietly
      // understate the run.
      const name = line[key] ?? 'unattributed';
      const bucket = buckets.get(name) ?? { name, costUsd: 0, tokens: 0, ms: 0, units: 0, costRecorded: false };
      bucket.costUsd += line.costUsd;
      bucket.tokens += line.tokens;
      bucket.ms += line.ms;
      bucket.units += 1;
      bucket.costRecorded = bucket.costRecorded || line.costRecorded;
      buckets.set(name, bucket);
    }
    return [...buckets.values()]
      .map((bucket) => ({ ...bucket, costUsd: Number(bucket.costUsd.toFixed(4)) }))
      .sort((a, b) => b.costUsd - a.costUsd || b.units - a.units);
  };

  return {
    lines: lines.length,
    // Two different facts: how many lines exist, and how many carry a cost.
    // Reporting only the first is how an unmetered run looks measured.
    recorded: recorded.length,
    unpriced: lines.length - recorded.length,
    partial: recorded.length > 0 && recorded.length < lines.length,
    costUsd: Number(recorded.reduce((sum, line) => sum + line.costUsd, 0).toFixed(4)),
    tokens: lines.reduce((sum, line) => sum + line.tokens, 0),
    byTier: group('tier'),
    byModel: group('model'),
    byRole: group('role'),
    byPhase: group('phase'),
    byTool: group('tool'),
    // The share of lines that say nothing about what ran them. A high number
    // means the other cuts are describing a minority of the run.
    unattributed: lines.filter((line) => !line.tier && !line.model).length,
  };
}
