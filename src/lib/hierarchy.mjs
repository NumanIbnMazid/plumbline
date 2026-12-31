import { readEvents } from './events.mjs';
import { readDecisions, readFindings } from './runs.mjs';
import { authorityCheck } from './authority.mjs';

/**
 * Did the run actually have the shape it promised?
 *
 * Four rules govern orchestration here: exactly one accountable orchestrator
 * per run, depth never exceeding two, the reviewer is never the author, and
 * workers report upward rather than to each other.
 *
 * All four were prose, and none was checkable. The tools actively make them
 * easy to break — `agents/orchestrator.md` already notes that some runtimes let
 * a worker spawn workers of its own, so "depth ≤ 2 is a rule you keep, not a
 * limit you can assume the tool enforces". A rule you keep, with nothing that
 * notices when you did not, is a rule you eventually stop keeping.
 *
 * The most damaging of the four is review independence. Self-review reliably
 * misses what the author missed, because it shares the author's assumptions —
 * so a unit where the implementer also reviewed is a unit whose review was
 * worth nothing, and that was undetectable after the fact.
 *
 * Advisory, never blocking. These are shapes, and a legitimate exception exists
 * (a tool that genuinely runs a flat team). This reports; the owner judges.
 */

const ORCHESTRATOR = 'orchestrator';
const REVIEW_ROLES = new Set(['reviewer', 'security-reviewer', 'verifier']);

export function orchestrationCheck(dir) {
  const events = readEvents(dir);
  const findings = [];

  // 1. One accountable parent. Two agents both acting as orchestrator means
  //    accountability forked, and neither one owns the outcome.
  const orchestrators = new Set(
    events.filter((event) => event.actor === ORCHESTRATOR).map((event) => event.agentId),
  );
  if (orchestrators.size > 1) {
    findings.push({
      kind: 'two-orchestrators',
      what: `${orchestrators.size} agents acted as orchestrator: ${[...orchestrators].join(', ')}`,
      why: 'there is exactly one accountable parent per run; a second one forks accountability and nobody owns the result',
    });
  }

  // 2. Depth ≤ 2. A worker whose parent is another worker is a third level, and
  //    the parent cannot have read what it never received.
  for (const event of events) {
    if (!event.parent || event.parent === ORCHESTRATOR || event.parent === 'main') continue;
    const parentIsWorker = events.some(
      (other) => other.agentId === event.parent && other.actor !== ORCHESTRATOR,
    );
    if (parentIsWorker) {
      findings.push({
        kind: 'depth',
        what: `${event.agentId} (${event.actor}) was spawned by ${event.parent}, which is itself a worker`,
        why: 'depth beyond orchestrator → worker loses context and cost without producing an artifact',
      });
    }
  }

  // 3. Review independence. The one property that justifies a reviewer existing
  //    is that it did not write the code.
  const authorOf = new Map();
  for (const event of events) {
    if (event.verb === 'spawn' && event.object && !REVIEW_ROLES.has(event.actor)) {
      if (!authorOf.has(event.object)) authorOf.set(event.object, { agentId: event.agentId, actor: event.actor });
    }
  }
  for (const event of events) {
    if (!REVIEW_ROLES.has(event.actor) || !event.object) continue;
    const author = authorOf.get(event.object);
    if (!author) continue;
    if (author.agentId === event.agentId) {
      findings.push({
        kind: 'self-review',
        what: `${event.object} was reviewed by ${event.agentId}, which also wrote it`,
        why: 'self-review misses what the author missed, because it shares the author\'s assumptions',
      });
    }
  }

  // 4. Findings move sideways as files. A handoff that left no artifact cannot
  //    be reviewed, resumed, or debugged after the fact.
  const findingUnits = new Set(
    readFindings(dir).filter((entry) => !entry.ambiguous).map((entry) => entry.unit),
  );
  for (const event of events) {
    if (event.verb !== 'handoff' || !event.object) continue;
    // `handoff` carries housekeeping as well as real exchanges: a mode change
    // names the mode in `object`, a claim release names it in `detail`. Neither
    // is an exchange of evidence, so neither owes a finding.
    if (/^mode /.test(event.object) || /claim released/.test(event.detail ?? '')) continue;
    if (!findingUnits.has(event.object)) {
      findings.push({
        kind: 'unrecorded-handoff',
        what: `${event.agentId} handed off ${event.object} with no finding written`,
        why: 'an exchange that leaves no trace cannot be debugged after the fact, and dies with the session',
      });
    }
  }

  // 5. A decision that claims owner authority must correspond to something the
  //    owner actually answered. A relayed approval is a claim from another
  //    model, not a decision from the owner.
  for (const decision of readDecisions(dir)) {
    if (!decision.authorization) continue;
    const verdict = authorityCheck(dir, decision.authorization);
    if (!verdict.matched) {
      // An owner who said no, or yes with a condition, did answer.
      findings.push({
        kind: 'unmatched-authorization',
        what: `"${decision.choice}" cites an authorization ${verdict.entry ? 'the owner did not plainly give' : 'with no answered entry behind it'}`,
        why: verdict.entry ? verdict.why : 'owner-gated decisions travel through ATTENTION.md and nowhere else; a relayed approval is untrusted input',
      });
    }
  }

  return {
    findings: dedupe(findings),
    orchestrators: [...orchestrators],
    agents: new Set(events.map((event) => event.agentId)).size,
  };
}

/** The same shape reported twice is noise, not two problems. */
function dedupe(findings) {
  const seen = new Set();
  return findings.filter((finding) => {
    const key = `${finding.kind}:${finding.what}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
