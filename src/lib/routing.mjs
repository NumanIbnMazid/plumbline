import { WORK_CLASSES, readPlan } from './plan.mjs';
import { readLedger } from './runs.mjs';

/**
 * Model routing: a policy the run follows, and a saving somebody can check.
 *
 * `40-budget.md` states the rule — strongest for design and review, mid-tier
 * for implementation, cheapest for mechanical, no model at all for anything
 * deterministic; start low and escalate on evidence.
 *
 * Every part of it was unenforced and unmeasured. `models` ships **empty**, so
 * the tiers the agent roles declare resolve to nothing and every delegate
 * inherits the session model: the routing rule is inert in a fresh install and
 * nothing said so. Nothing recorded which tier ran which unit, so the most
 * common and most expensive mistake — mechanical work on the strongest model —
 * was invisible. And the 30–50% saving was a claim with no baseline.
 *
 * A cost optimisation nobody can measure is a cost optimisation nobody can
 * trust.
 */

export const TIER_ORDER = ['cheap', 'standard', 'strong'];

/** Which tiers the owner has actually mapped, and what that costs them. */
export function tierStatus(config) {
  const models = config?.models ?? {};
  const mapped = TIER_ORDER.filter((tier) => String(models[tier] ?? '').trim());
  const unmapped = TIER_ORDER.filter((tier) => !String(models[tier] ?? '').trim());
  return {
    mapped,
    unmapped,
    // Plumbline never guesses an identifier: a stale one does not degrade, it
    // stops the agent from starting. But silence about an empty map is how the
    // routing rule stays inert forever without anyone noticing.
    inert: unmapped.length === TIER_ORDER.length,
    why:
      unmapped.length === 0
        ? 'every tier is mapped, so delegates route by tier'
        : `${unmapped.join(', ')} unmapped — delegates asking for ${unmapped.length === 1 ? 'it' : 'them'} inherit the session model, so the routing rule does not apply to them`,
  };
}

/** A model identifier that is obviously not one. Plumbline still never guesses. */
export function validateModels(config) {
  const problems = [];
  for (const tier of TIER_ORDER) {
    const value = String(config?.models?.[tier] ?? '').trim();
    if (!value) continue;
    if (/\s/.test(value)) problems.push(`models.${tier} contains whitespace — that is not an identifier`);
    else if (value.length < 3) problems.push(`models.${tier} is too short to be an identifier`);
  }
  return problems;
}

/**
 * Did the run route the way the plan said it should?
 *
 * Both directions, because the two most common budget mistakes are opposites:
 * running mechanical work on the strongest model, and letting the cheapest one
 * make architectural decisions.
 */
export function routingAudit(dir) {
  const plan = readPlan(dir);
  const byUnit = new Map(plan.units.map((unit) => [unit.slug, unit]));
  const findings = [];

  for (const line of readLedger(dir)) {
    const unit = byUnit.get(line.unit);
    if (!unit) continue;
    const expected = WORK_CLASSES[unit.workClass];

    if (expected === null) {
      // `deterministic` means no model at all — a codemod, a formatter, a
      // schema check. Spending a model on it is the cheapest mistake to make
      // and the easiest to miss.
      if (line.costRecorded || line.model || line.tier) {
        findings.push({
          kind: 'model-on-deterministic',
          what: `${line.unit} is planned as deterministic and recorded model spend${line.tier ? ` (${line.tier})` : ''}`,
          why: 'deterministic work needs no model at all; a script would have done it for nothing',
        });
      }
      continue;
    }
    if (!line.tier) continue;

    const wanted = TIER_ORDER.indexOf(expected);
    const used = TIER_ORDER.indexOf(line.tier);
    if (used > wanted) {
      findings.push({
        kind: 'over-tier',
        what: `${line.unit} is ${unit.workClass} work and ran on ${line.tier}, not ${expected}`,
        why: 'running mechanical work on the strongest model is the most common and most expensive budget mistake',
      });
    } else if (used < wanted) {
      findings.push({
        kind: 'under-tier',
        what: `${line.unit} is ${unit.workClass} work and ran on ${line.tier}, not ${expected}`,
        why: 'letting the cheapest model make a decision it cannot make is the same mistake pointing the other way',
      });
    }
  }
  return findings;
}

/**
 * What routing bought, against the honest counterfactual.
 *
 * Not a vendor price table — the run's own recorded rates. If every unit had
 * run on the most expensive tier this run actually used, what would it have
 * cost? That ratio is the measurable version of the 30–50% claim, computed per
 * run rather than asserted in a README, and it reports "not measurable" rather
 * than a flattering number when the ledger cannot support it.
 */
export function routingSaving(dir) {
  const lines = readLedger(dir).filter((line) => line.costRecorded && line.tokens > 0 && line.tier);
  if (lines.length === 0) {
    return { measurable: false, why: 'no ledger line carries a cost, a token count, and a tier' };
  }
  const rateByTier = new Map();
  for (const line of lines) {
    const rate = line.costUsd / line.tokens;
    const seen = rateByTier.get(line.tier);
    rateByTier.set(line.tier, seen === undefined ? rate : Math.max(seen, rate));
  }
  const dearest = [...rateByTier.values()].reduce((worst, rate) => Math.max(worst, rate), 0);
  if (rateByTier.size < 2) {
    return {
      measurable: false,
      why: `only one tier (${[...rateByTier.keys()][0]}) appears in the ledger, so there is nothing to compare against`,
    };
  }
  const actual = lines.reduce((sum, line) => sum + line.costUsd, 0);
  const counterfactual = lines.reduce((sum, line) => sum + line.tokens * dearest, 0);
  return {
    measurable: true,
    actualUsd: Number(actual.toFixed(4)),
    allStrongUsd: Number(counterfactual.toFixed(4)),
    savedPct: Number((((counterfactual - actual) / counterfactual) * 100).toFixed(1)),
    tiers: [...rateByTier.keys()],
  };
}
