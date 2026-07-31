/**
 * Why a supervised run stopped.
 *
 * "It stopped" is not a report. Every exit from the supervisor names one of
 * these, the journal records it, and the notification carries it — because the
 * owner's first question at 8am is always which of these happened, and the
 * answer changes what they do next.
 */
export const STOP_REASONS = {
  complete: 'the backlog is empty and the gates passed',
  attention: 'an A2 was raised — continuing would be unsafe',
  ceiling: 'a budget ceiling was reached',
  horizon: 'the configured day horizon was reached',
  'repeated-failure': 'the same fault survived repeated attempts',
  hung: 'an attempt stopped producing output and was killed',
  'no-progress': 'attempts exited cleanly while changing nothing',
  'supervisor-lost': 'the supervisor itself was stopped',
  'single-shot': 'the watchdog is off, so the run was not resumed',
};

export function describeStop(reason, detail = '') {
  const known = STOP_REASONS[reason];
  const text = known ? `${reason}: ${known}` : `stopped: ${reason}`;
  return detail ? `${text} (${detail})` : text;
}

/**
 * Did this attempt change anything at all?
 *
 * A tool that exits zero having done nothing would otherwise loop forever at
 * full price — the circuit breaker only counted non-zero exits, so the most
 * expensive failure mode was the one it could not see.
 */
export function madeProgress(before, after) {
  if (after.head !== before.head) return true;
  if (after.events > before.events) return true;
  if (after.checkpointMs > before.checkpointMs) return true;
  if (after.done > before.done) return true;
  return false;
}
