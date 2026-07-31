import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stamp } from './time.mjs';
import { appendEvent, readEvents } from './events.mjs';
import { appendBudget } from './runs.mjs';
import { readPlan } from './plan.mjs';

/**
 * Changing role, skill, or model tier mid-run — recorded, or it did not happen.
 *
 * `30-orchestration.md` says a rotation happens at a boundary, never mid-unit,
 * and is always recorded with the trigger that forced it. The `rotate` verb
 * existed and nothing else did, so the most expensive kind — escalating from a
 * cheap model to a strong one — left no trace at all, and "why did this run
 * cost four times the estimate" had no answer.
 */

export const KINDS = ['role', 'skill', 'model'];

/**
 * The only three reasons to rotate.
 *
 * A closed list rather than free text, because "it felt stuck" is how a run
 * ends up on the strongest model for everything. Each of these is a fact
 * somebody can check afterwards.
 */
export const TRIGGERS = {
  phase: 'a phase boundary — planning to implementation, implementation to verification',
  'repeated-failure': 'two consecutive failures on the same unit',
  'gate-failure': 'a gate failed for a cause outside this role\'s competence',
};

export function rotationsFile(dir) {
  return join(dir, 'rotations.jsonl');
}

export function readRotations(dir) {
  const file = rotationsFile(dir);
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/**
 * Is this unit mid-flight?
 *
 * A unit that has started and has no gate recorded is in flight, and rotating
 * it silently is how work gets redone: the new worker cannot tell which half it
 * inherited. `--abandon` is how you say out loud that you are dropping it.
 */
export function unitInFlight(dir, unit) {
  if (!unit) return false;
  const events = readEvents(dir);
  const started = events.some((event) => event.verb === 'spawn' && event.object === unit);
  if (!started) return false;
  const finished = events.some(
    (event) => event.object === unit && (event.verb === 'done' || (event.verb === 'gate' && event.detail === 'pass')),
  );
  return !finished;
}

export function recordRotation(dir, { kind, from, to, trigger, unit = '', abandon = false, actor = 'orchestrator' }) {
  if (!KINDS.includes(kind)) throw new Error(`rotation kind must be one of: ${KINDS.join(' ')}`);
  if (!(trigger in TRIGGERS)) {
    throw new Error(
      `rotation trigger must be one of: ${Object.keys(TRIGGERS).join(' ')}. ` +
        'A rotation with no trigger is a preference, and preferences are how a run ends up on the strongest model for everything.',
    );
  }
  if (!String(to ?? '').trim()) throw new Error('a rotation needs something to rotate to');

  if (unit && unitInFlight(dir, unit) && !abandon) {
    throw new Error(
      `${unit} is in flight. Finish it, or say --abandon out loud. A half-finished unit handed to a ` +
        'different role or model is how work gets silently redone: the new worker cannot tell which half it inherited.',
    );
  }

  const entry = {
    ts: stamp(),
    kind,
    from: String(from ?? '').trim() || 'unset',
    to: String(to).trim(),
    trigger,
    unit,
    abandoned: Boolean(unit && abandon),
    actor,
  };
  appendFileSync(rotationsFile(dir), `${JSON.stringify(entry)}\n`);
  appendEvent(dir, {
    verb: 'rotate',
    actor,
    object: `${kind}: ${entry.from} -> ${entry.to}`,
    detail: trigger,
  });
  // A tier escalation belongs in the ledger too, where the money is: an
  // unexplained escalation is how a budget disappears without anyone being able
  // to say when.
  if (kind === 'model') {
    appendBudget(dir, {
      unit: unit || 'rotation',
      outcome: 'rotation',
      tier: entry.to,
      model: entry.to,
      note: `tier ${entry.from} -> ${entry.to} (${trigger})`,
    });
  }
  return entry;
}

/**
 * What the rotations say about the run.
 *
 * The interesting question is not how often something rotated but whether it
 * helped: an escalation to a stronger tier that was never followed by a passing
 * gate is the one worth learning from, because it cost more and bought nothing.
 */
export function rotationAudit(dir) {
  const rotations = readRotations(dir);
  const events = readEvents(dir);
  const findings = [];

  for (const rotation of rotations) {
    if (rotation.kind !== 'model') continue;
    // Position in the append-only log, not the timestamp. Stamps are
    // second-granular, so a gate recorded in the same second as the rotation
    // compares as "not after" and the finding fires on a run that was fine.
    const rotatedAt = events.findIndex(
      (event) =>
        event.verb === 'rotate' &&
        event.object === `${rotation.kind}: ${rotation.from} -> ${rotation.to}` &&
        event.detail === rotation.trigger,
    );
    const passedAfter = events.some(
      (event, index) => index > rotatedAt && event.verb === 'gate' && event.detail === 'pass',
    );
    if (!passedAfter) {
      findings.push({
        kind: 'escalation-without-result',
        what: `model rotated ${rotation.from} -> ${rotation.to} (${rotation.trigger}) with no passing gate after it`,
        why: 'an escalation that did not help cost more and bought nothing — that is the one worth learning from',
      });
    }
  }

  // A unit rotated more than once is a unit nobody has understood yet.
  const perUnit = new Map();
  for (const rotation of rotations) {
    if (!rotation.unit) continue;
    perUnit.set(rotation.unit, (perUnit.get(rotation.unit) ?? 0) + 1);
  }
  for (const [unit, count] of perUnit) {
    if (count >= 3) {
      findings.push({
        kind: 'churn',
        what: `${unit} rotated ${count} times`,
        why: 'repeated rotation on one unit usually means the unit is wrong, not the worker',
      });
    }
  }

  const planned = new Set(readPlan(dir).units.map((unit) => unit.slug));
  for (const rotation of rotations) {
    if (rotation.unit && !planned.has(rotation.unit)) {
      findings.push({
        kind: 'unplanned-unit',
        what: `${rotation.unit} was rotated but is not in the plan`,
        why: 'a unit nobody declared owns no files, so nothing could refuse an overlap with it',
      });
    }
  }

  return { rotations, findings };
}
