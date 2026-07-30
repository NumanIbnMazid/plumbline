import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseStamp, stamp } from './time.mjs';
import { appendEvent } from './events.mjs';
import { patternsOverlap, readPlan } from './plan.mjs';

/**
 * Advisory locks on files, so two workers cannot edit the same thing.
 *
 * This is the failure that is silent and expensive: the second worker
 * overwrites the first, the gate still passes because the tests do not cover
 * the lost change, and the loss surfaces days later attributed to something
 * else. It is the single most likely way multi-agent work corrupts itself.
 *
 * Plumbline cannot intercept another tool's writes, so this is advisory — a
 * rule agents are ruled into honouring. What it *can* do is arbitrate, because
 * a claim is a file and files are what this harness is good at. The plan
 * (`plan.mjs`) declares ownership; this refuses the overlap at the moment
 * someone tries to take it.
 */

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const DEFAULT_TTL_MINUTES = 60;

function claimsDir(dir) {
  return join(dir, 'claims');
}

/**
 * Live claims only.
 *
 * Expiry is what stops a dead worker holding the tree hostage. A crashed agent
 * cannot release its own claim, and without a TTL the first crash would block
 * that file for the rest of the run — turning a recoverable fault into a
 * permanent one.
 */
export function listClaims(dir, { now = Date.now(), includeExpired = false } = {}) {
  const folder = claimsDir(dir);
  if (!existsSync(folder)) return [];
  const claims = [];
  for (const name of readdirSync(folder)) {
    if (!name.endsWith('.json')) continue;
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(join(folder, name), 'utf8'));
    } catch {
      continue;
    }
    const takenMs = parseStamp(parsed.taken);
    const ttlMinutes = Number(parsed.ttlMinutes) || DEFAULT_TTL_MINUTES;
    const expiresMs = takenMs === null ? now : takenMs + ttlMinutes * 60_000;
    const expired = expiresMs <= now;
    if (expired && !includeExpired) continue;
    claims.push({
      unit: parsed.unit ?? name.replace(/\.json$/, ''),
      files: Array.isArray(parsed.files) ? parsed.files : [],
      agent: parsed.agent ?? 'unknown',
      taken: parsed.taken ?? '',
      ttlMinutes,
      expired,
      expiresIn: Math.round((expiresMs - now) / 60_000),
    });
  }
  return claims.sort((a, b) => (a.unit < b.unit ? -1 : 1));
}

/**
 * Take a claim, or refuse it.
 *
 * Re-claiming the same unit is idempotent rather than an error: a worker that
 * retries a unit after a failure has not done anything wrong, and making it an
 * error would teach people to skip claiming.
 */
export function takeClaim(dir, { unit, files, agent = 'main', ttlMinutes = DEFAULT_TTL_MINUTES, now = Date.now() }) {
  if (!SLUG.test(String(unit ?? ''))) {
    throw new Error('claim unit must be lowercase kebab-case — it names a unit in the plan');
  }
  // A unit already in the plan need not restate what it owns. Retyping a file
  // list is how the plan and the claim drift apart.
  const planned = readPlan(dir).units.find((entry) => entry.slug === unit);
  const paths = (files?.length ? files : planned?.files ?? []).map((f) => String(f).trim()).filter(Boolean);
  if (paths.length === 0) {
    throw new Error(
      `claim ${unit} names no files, and the plan does not either. ` +
        'A claim over nothing cannot refuse anything.',
    );
  }

  for (const held of listClaims(dir, { now })) {
    if (held.unit === unit) continue;
    for (const mine of paths) {
      for (const theirs of held.files) {
        if (patternsOverlap(mine, theirs)) {
          const error = new Error(
            `${unit} cannot claim ${mine}: ${held.unit} holds ${theirs} (taken ${held.taken}, ` +
              `expires in ${held.expiresIn}m). Land ${held.unit} first, or split the units so they do not overlap.`,
          );
          error.conflict = { unit: held.unit, mine, theirs };
          throw error;
        }
      }
    }
  }

  mkdirSync(claimsDir(dir), { recursive: true });
  const record = { unit, files: paths, agent, taken: stamp(new Date(now)), ttlMinutes };
  writeFileSync(join(claimsDir(dir), `${unit}.json`), `${JSON.stringify(record, null, 2)}\n`);
  appendEvent(dir, { verb: 'claim', actor: agent, object: unit, detail: paths.join(' ') });
  return record;
}

export function releaseClaim(dir, unit) {
  const file = join(claimsDir(dir), `${unit}.json`);
  if (!existsSync(file)) return false;
  rmSync(file);
  appendEvent(dir, { verb: 'handoff', object: unit, detail: 'claim released' });
  return true;
}

/**
 * Drop claims whose time is up.
 *
 * Called from `plumb status` rather than from a daemon: reaping needs to happen
 * regularly and Plumbline installs no background process, so it rides on the
 * command an owner or an agent already runs.
 */
export function reapClaims(dir, { now = Date.now() } = {}) {
  const expired = listClaims(dir, { now, includeExpired: true }).filter((claim) => claim.expired);
  for (const claim of expired) {
    rmSync(join(claimsDir(dir), `${claim.unit}.json`), { force: true });
  }
  return expired.map((claim) => claim.unit);
}
