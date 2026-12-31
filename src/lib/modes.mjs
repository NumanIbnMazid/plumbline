/**
 * What a run's operating mode actually changes.
 *
 * `50-runs-and-resume.md` opens with a table that sets the defaults for
 * everything else in a run — how questions are handled, how often the
 * checkpoint must be current, how many workers may run at once, how strict the
 * budget is, where an escalation goes, and whether a supervisor is required.
 *
 * For a long time `createRun` validated the mode, wrote it to the manifest, and
 * nothing read it again. Every row of that table was unimplemented, so M2 — the
 * mode that exists precisely *because the failure profile changes when nobody is
 * watching* — behaved exactly like M0.
 *
 * This module is the one place that table lives in code. Every consumer reads
 * the policy rather than reimplementing a row of it, because six copies of "M2
 * allows ten workers" is five chances to disagree.
 */

export const RUN_MODES = ['M0', 'M1', 'M2'];

/**
 * The table, verbatim.
 *
 * `checkpointMaxMinutes` is null for M0 and M1 on purpose. Their cadences are
 * "at phase ends" and "after each unit" — real obligations, but not measurable
 * against a clock, and inventing a number here would mean reporting staleness
 * the rules never asked for. Only M2 states a duration, so only M2 gets a
 * check. An honest gap beats a fabricated threshold.
 */
const POLICIES = {
  M0: {
    mode: 'M0',
    label: 'interactive',
    owner: 'present, replies in minutes',
    questions: 'decide',
    questionsNote: 'decide and record; ask only what must be asked',
    checkpointCadence: 'at phase ends',
    checkpointMaxMinutes: null,
    fanOut: null,
    fanOutNote: 'as needed',
    budget: 'judgment',
    windDown: 'advisory',
    escalation: ['ask', 'attention', 'notification'],
    watchdog: 'no',
  },
  M1: {
    mode: 'M1',
    label: 'supervised',
    owner: 'reachable, replies in hours',
    questions: 'decide',
    questionsNote: 'decide and record; ask only what must be asked, and keep working',
    checkpointCadence: 'after each unit',
    checkpointMaxMinutes: null,
    fanOut: 6,
    fanOutNote: 'practical 5, hard cap 6',
    budget: 'declared',
    windDown: 'advisory',
    escalation: ['attention', 'tracker', 'notification'],
    watchdog: 'optional',
  },
  M2: {
    mode: 'M2',
    label: 'unattended',
    owner: 'away — overnight or days',
    questions: 'never-wait',
    questionsNote: 'never wait: assume conservatively and record it',
    checkpointCadence: 'after each unit, and at least every 30 minutes',
    checkpointMaxMinutes: 30,
    fanOut: 10,
    fanOutNote: 'practical 5, hard cap 10; none after wind-down',
    budget: 'enforced',
    windDown: 'mandatory',
    escalation: ['attention', 'tracker', 'notification'],
    watchdog: 'required',
  },
};

/** The policy for a mode. An unknown mode falls back to the strictest. */
export function modePolicy(mode) {
  // Failing safe here means failing *stricter*: a run whose mode cannot be read
  // is treated as unattended, because the cost of over-governing an interactive
  // run is a little noise and the cost of under-governing an unattended one is
  // a lost night.
  return POLICIES[mode] ?? POLICIES.M2;
}

/**
 * How many workers this run may have in flight right now.
 *
 * Wind-down is not a suggestion at any mode — "stop spawning new workers" is
 * the first line of the rule — so it floors the ceiling at zero everywhere,
 * including M0. What the mode changes is the ceiling before that point.
 */
export function fanOutCeiling(mode, { windingDown = false } = {}) {
  if (windingDown) return 0;
  return modePolicy(mode).fanOut;
}

/**
 * Is this checkpoint too old for its mode?
 *
 * Returns null when the mode states no duration, which is not the same as
 * "fresh" — callers must render the distinction rather than treating null as a
 * pass. A run whose cadence cannot be measured is a run nobody can be told is
 * stale, and saying so is the honest report.
 */
export function checkpointStaleness(mode, lastUpdatedMs, { now = Date.now() } = {}) {
  const policy = modePolicy(mode);
  if (policy.checkpointMaxMinutes === null) return null;
  if (!Number.isFinite(lastUpdatedMs)) return null;
  const ageMinutes = Math.max(0, (now - lastUpdatedMs) / 60000);
  return {
    ageMinutes: Math.round(ageMinutes),
    limitMinutes: policy.checkpointMaxMinutes,
    stale: ageMinutes > policy.checkpointMaxMinutes,
  };
}

/**
 * Is this run missing the supervision its mode requires?
 *
 * Only M2 requires one, and only when the owner has left the watchdog on — the
 * switch is theirs, and a project that turned it off has said what it wants.
 */
export function supervisionGap(run, config) {
  if (modePolicy(run.mode).watchdog !== 'required') return null;
  if (config?.watchdog === 'off') return null;
  if (run.state === 'complete' || run.state === 'stopped') return null;
  const beat = run.supervisor;
  if (beat && beat.state !== 'stopped') return null;
  return {
    runId: run.runId,
    what: `${run.runId} is unattended (M2) with no supervisor recorded`,
    fix: `launch it under the watchdog so a usage-limit cut resumes itself: plumb watch ${run.runId} -- <your agent command>`,
  };
}

/** One line describing what this mode is currently enforcing. */
export function describeMode(mode) {
  const p = modePolicy(mode);
  return (
    `${p.mode} ${p.label} — owner ${p.owner}; questions: ${p.questionsNote}; ` +
    `checkpoint ${p.checkpointCadence}; fan-out ${p.fanOutNote}; ` +
    `budget ${p.budget}, wind-down ${p.windDown}; ` +
    `escalation ${p.escalation.join(' + ')}; watchdog ${p.watchdog}`
  );
}
