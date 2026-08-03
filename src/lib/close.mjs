import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseStamp, stamp } from './time.mjs';
import { appendEvent, appendJournal, appendVerification, findRun } from './runs.mjs';
import { budgetState, describeBudget } from './budget.mjs';
import { releaseLock } from './lock.mjs';
import { readPlan } from './plan.mjs';

/**
 * Closing a run, once, in a way that proves itself.
 *
 * Opening a run was one command. Closing one was artisanal: hand-write
 * `completion.json` in the right shape, remember to run the gates first,
 * remember that `verification.jsonl` must hold the evidence, update the
 * checkpoint, clear the heartbeat. Nothing checked the backlog was empty, and
 * nothing produced the record the completion guard validates — the guard could
 * refuse a bad completion but nothing made a good one.
 *
 * The dogfood evidence was this repository's own runs: two of four completed
 * runs in one week had their completion record written by hand, one of them in
 * a shape the guard then mishandled for a day, because nothing canonical
 * produced the file.
 */

/** How stale recorded gate evidence may be before `--recorded` refuses it. */
export const EVIDENCE_MAX_MINUTES = 60;

export function outstandingWork(run) {
  const progress = run.progress ?? {};
  const items = [];
  if (progress.inflight > 0) items.push(`${progress.inflight} in flight`);
  if (progress.notStarted > 0) items.push(`${progress.notStarted} not started`);
  // The plan is the other half of the truth: a unit nobody ever started is
  // outstanding even when the checkpoint forgot to say so.
  const plan = readPlan(run.dir);
  const unplannedRemaining = plan.units.length > 0 ? plan.units.length - (progress.done ?? 0) : 0;
  return { items, count: (progress.inflight ?? 0) + (progress.notStarted ?? 0), unplannedRemaining };
}

/** Gate evidence already on file, and whether it is fresh enough to trust. */
export function recordedEvidence(run, { now = Date.now(), maxMinutes = EVIDENCE_MAX_MINUTES } = {}) {
  const passing = (run.gates ?? []).filter((gate) => gate.ok);
  if (passing.length === 0) return { ok: false, why: 'no passing gate is recorded for this run' };
  const newest = passing
    .map((gate) => parseStamp(gate.ts))
    .filter((ms) => ms !== null)
    .sort((a, b) => b - a)[0];
  if (newest === undefined) return { ok: false, why: 'recorded gates carry no readable timestamp' };
  const ageMinutes = Math.round((now - newest) / 60_000);
  if (ageMinutes > maxMinutes) {
    return {
      ok: false,
      ageMinutes,
      why: `the newest passing gate is ${ageMinutes}m old, past the ${maxMinutes}m window — run them again`,
    };
  }
  return { ok: true, ageMinutes, gates: passing.map((gate) => gate.gate) };
}

/**
 * Close a run.
 *
 * Refuses while work remains, because "done" that leaves a backlog is the exact
 * claim this whole harness exists to prevent. `--incomplete` is the honest way
 * out: it records a distinct state rather than dressing an abandonment up as a
 * completion.
 */
export async function closeRun(paths, config, runId, options = {}) {
  const {
    reason = '',
    incomplete = false,
    useRecorded = false,
    now = Date.now(),
    runGatesFn,
  } = options;

  const run = findRun(paths, runId);
  if (completionExists(run.dir)) {
    return { closed: false, why: `${runId} is already closed` };
  }

  const outstanding = outstandingWork(run);
  if (outstanding.count > 0 && !incomplete) {
    const error = new Error(
      `${runId} still has work open (${outstanding.items.join(', ')}). ` +
        'Finish it, or close it honestly with --incomplete --reason "why".',
    );
    error.outstanding = outstanding;
    throw error;
  }
  if (incomplete && !reason.trim()) {
    throw new Error('closing a run with work outstanding needs --reason: an unexplained abandonment is not a record');
  }

  // Evidence, one of exactly two honest ways.
  let evidence;
  if (useRecorded) {
    const recorded = recordedEvidence(run, { now });
    if (!recorded.ok) {
      const error = new Error(`cannot close on recorded evidence: ${recorded.why}`);
      error.evidence = recorded;
      throw error;
    }
    evidence = { source: 'recorded', gates: recorded.gates, ageMinutes: recorded.ageMinutes };
  } else if (config.gates.length === 0) {
    evidence = { source: 'none', note: 'no gates are configured in this project, so none could be run' };
  } else {
    const results = await runGatesFn(paths, config);
    for (const result of results) {
      appendVerification(run.dir, { gate: result.gate, command: result.command, ok: result.ok });
      appendEvent(run.dir, { verb: 'gate', actor: 'verifier', object: result.gate, detail: result.ok ? 'pass' : 'FAIL', ms: result.ms });
    }
    const failed = results.filter((result) => !result.ok);
    if (failed.length > 0) {
      const error = new Error(
        `cannot close ${runId}: ${failed.map((f) => f.gate).join(', ')} failed. ` +
          'Fix the cause, or close with --incomplete and say so. Editing a gate to make it pass is not one of the options.',
      );
      error.failed = failed;
      throw error;
    }
    evidence = { source: 'ran', gates: results.map((result) => result.gate), at: stamp(new Date(now)) };
  }

  const budget = budgetState(run, config, { now });
  const record = {
    completedAt: stamp(new Date(now)),
    inferred: false,
    state: incomplete ? 'closed-incomplete' : 'complete',
    reason: reason.trim() || 'backlog empty and gates proven',
    evidence,
    outstanding: outstanding.count,
    unitsDone: run.progress?.done ?? 0,
    spend: budget.costLabel,
  };
  writeFileSync(join(run.dir, 'completion.json'), `${JSON.stringify(record, null, 2)}\n`);
  appendJournal(run.dir, `run closed (${record.state}): ${record.reason}`);
  appendEvent(run.dir, { verb: 'done', object: runId, detail: record.state });

  // The supervisor is not coming back, so neither the heartbeat nor the lock
  // should suggest otherwise.
  rmSync(join(run.dir, 'heartbeat.json'), { force: true });
  releaseLock(run.dir);

  return { closed: true, record, run: findRun(paths, runId), budget };
}

/** The closing report, assembled from files rather than written. */
export function closingReport(result) {
  const { record, run, budget } = result;
  const lines = [
    `${run.runId} — ${record.state}`,
    `  ${run.goal}`,
    '',
    `  units done      ${record.unitsDone}${record.outstanding ? `, ${record.outstanding} left open` : ''}`,
    `  gates           ${describeEvidence(record.evidence)}`,
    `  spend           ${describeBudget(budget)}`,
  ];
  if (run.decisions?.length) lines.push(`  decisions       ${run.decisions.length} taken without the owner`);
  if (run.findings?.length) lines.push(`  findings        ${run.findings.length} recorded`);
  if (run.lessons?.length) {
    const unpromoted = run.lessons.filter((lesson) => !lesson.promoted).length;
    lines.push(`  lessons         ${run.lessons.length} recorded${unpromoted ? `, ${unpromoted} awaiting promotion` : ''}`);
  }
  const open = (run.attention ?? []).filter((entry) => entry.level !== 'A0');
  if (open.length) lines.push(`  needs you       ${open.map((entry) => `[${entry.level}] ${entry.question}`).join('; ')}`);
  return lines.join('\n');
}

function describeEvidence(evidence) {
  if (evidence.source === 'ran') return `${evidence.gates.join(', ')} ran here and passed`;
  if (evidence.source === 'recorded') return `${evidence.gates.join(', ')} passed ${evidence.ageMinutes}m ago (recorded)`;
  return evidence.note ?? 'none';
}

export function completionExists(dir) {
  return existsSync(join(dir, 'completion.json'));
}
