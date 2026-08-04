import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listRuns } from './runs.mjs';
import { windDownBlocker } from './budget.mjs';

/**
 * The enforcement half of the tool's central promise.
 *
 * "A check passes only if its command ran here and succeeded" has always been a
 * rule that nothing could enforce — the session hook injects it and then hopes.
 * A `Stop` hook is the other half: it can refuse to let a turn end and hand the
 * agent a reason.
 *
 * Two decisions keep this from being worse than the problem.
 *
 * It never runs gates. A full suite on every turn end would cost minutes in a
 * real repository and would fire on ordinary conversation. Everything here is
 * reading small files, so it is fast enough to run constantly and cannot fail
 * in a way that blocks work for reasons unrelated to the work.
 *
 * It only blocks on a contradiction the run itself recorded — completion
 * claimed with no passing gate evidence behind it. That is not a matter of
 * taste, it is the one failure this whole system exists to prevent, and the
 * agent can clear it two honest ways: run the gates, or stop claiming the run
 * is finished.
 */
export function stopGuard(paths, config) {
  if (config.guard !== 'on') return { block: false, reason: 'guard is off' };

  // Wind-down, checked in every mode and enforced where the mode makes it
  // mandatory. It used to live only inside the watchdog loop, which meant only
  // unattended runs had it — that is, not the common case.
  for (const run of listRuns(paths)) {
    if (run.state === 'complete' || run.state === 'stopped') continue;
    const blocker = windDownBlocker(run, config);
    if (blocker) return { block: true, runId: run.runId, message: blocker.message };
  }

  // A checkpoint far past its mode's limit is a contradiction the run recorded
  // about itself: the mode says progress is durable within N minutes, the file
  // says it is not, and an interruption right now loses everything since.
  //
  // Deliberately generous — 8x, not 1x. Blocking at the limit would fire during
  // ordinary work, and a guard that interrupts normal work gets silenced within
  // a week; this fires only for a run nobody is checkpointing at all. Measured
  // against the case that motivated it: a run went 6013 minutes against a 30
  // minute limit, 200x over, while every other signal looked healthy.
  for (const run of listRuns(paths)) {
    if (run.state === 'complete' || run.state === 'stopped') continue;
    const { ageMinutes, limitMinutes, stale } = run.checkpoint ?? {};
    if (!stale || !Number.isFinite(ageMinutes) || !Number.isFinite(limitMinutes)) continue;
    if (limitMinutes <= 0 || ageMinutes < limitMinutes * 8) continue;
    return {
      block: true,
      runId: run.runId,
      message:
        `${run.runId} has a checkpoint ${ageMinutes}m old and its mode allows ${limitMinutes}m. ` +
        'Everything since it was written is lost if this session is interrupted.\n' +
        `Write down where the work actually stands, then finish:\n` +
        `  ${join(run.dir, 'checkpoint.md')}`,
    };
  }

  for (const run of listRuns(paths)) {
    const completionFile = join(run.dir, 'completion.json');
    if (!existsSync(completionFile)) continue;

    let completion;
    try {
      completion = JSON.parse(readFileSync(completionFile, 'utf8'));
    } catch {
      return {
        block: true,
        runId: run.runId,
        message:
          `${run.runId} has an unreadable completion.json. A completion record that cannot be parsed ` +
          'is not evidence of anything. Fix or remove it before finishing.',
      };
    }

    // A run the supervisor merely inferred was done is not making a claim about
    // gates, so it is not a contradiction. The watchdog records that as
    // `inferred: true`; `evidence: "inferred"` is the older shape and is still
    // honoured, because a guard that blocks the one case it was designed to
    // allow is worse than no guard.
    if (completion.inferred === true || completion.evidence === 'inferred') continue;

    const passed = run.gates.filter((gate) => gate.ok);
    if (passed.length === 0 && config.gates.length > 0) {
      return {
        block: true,
        runId: run.runId,
        message:
          `${run.runId} records completion, but its verification log holds no passing gate. ` +
          `A check passes only if its command ran here and succeeded.\n` +
          `Either run the gates and record the result:\n` +
          `  plumb run gate ${run.runId}\n` +
          'or remove the completion record, because the run is not finished.',
      };
    }
  }
  return { block: false, reason: 'nothing claims completion without evidence' };
}
