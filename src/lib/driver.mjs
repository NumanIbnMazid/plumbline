import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { stamp } from './time.mjs';

/**
 * Who is allowed to decide what this run does next.
 *
 * `lock.mjs` already refuses a second `plumb watch`, and that was enough while
 * Plumbline was the only thing that could resume a run. It is not any more.
 * Every host now ships something that keeps work moving on its own — a goal
 * runner, a persistence mode, a native loop — and none of them can see
 * Plumbline's lock, any more than Plumbline can see theirs.
 *
 * So both engines look correctly held, from inside each engine, while the same
 * backlog gets resumed twice. Duplicated workers are the cheap version of that
 * failure. The expensive version is duplicated outward actions: two runs of the
 * same deploy, two of the same message, and a ledger that reports half the real
 * spend because each engine only counted its own.
 *
 * A lease is deliberately weaker than a lock and that is the point. Plumbline
 * cannot stop another tool from driving, and pretending otherwise would be the
 * kind of enforcement claim that is a lie the first time it matters. What it
 * can do is make the situation *visible and decided*: one driver is recorded,
 * a second is told who holds it, and anything that cannot answer the question
 * takes the safer role.
 */

/** The role a participant takes. Only one `driver` may hold the lease. */
export const DRIVER_ROLES = ['driver', 'observer'];

const DEFAULT_TTL_MINUTES = 30;

export function driverFile(dir) {
  return join(dir, 'driver.json');
}

export function readDriver(dir) {
  const file = driverFile(dir);
  if (!existsSync(file)) return null;
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    // A torn lease is not a held lease. Treating it as held would strand the
    // run behind a file nobody can read; treating it as absent lets the next
    // claimant record itself and say so.
    return null;
  }
}

/**
 * Is this lease still speaking for someone?
 *
 * Expiry rather than process liveness, because the holder is usually another
 * tool in another process tree that Plumbline has no way to signal or inspect.
 * A heartbeat that stopped is the only evidence available, so it is the only
 * evidence used — and it is reported as exactly that rather than as proof the
 * engine is gone.
 */
export function driverLiveness(lease, { now = Date.now() } = {}) {
  if (!lease) return { live: false, why: 'no lease recorded' };
  const expires = Date.parse(String(lease.expires ?? '').replace(' ', 'T'));
  if (!Number.isFinite(expires)) return { live: false, why: 'lease has no readable expiry' };
  if (expires <= now) {
    const minutes = Math.round((now - expires) / 60000);
    return { live: false, why: `heartbeat stopped ${minutes}m ago (lease expired)` };
  }
  return { live: true, why: `${lease.engine} holds it until ${lease.expires}` };
}

/**
 * Take the continuation lease, or be told who has it.
 *
 * An observer never contends: recording what happened is not deciding what
 * happens next, so any number of them may watch a run somebody else is
 * driving. That asymmetry is the whole reason the role is in the lease rather
 * than inferred from who wrote last.
 */
export function claimDriver(dir, {
  engine,
  session = '',
  owner = '',
  role = 'driver',
  ttlMinutes = DEFAULT_TTL_MINUTES,
  takeover = false,
  now = Date.now(),
} = {}) {
  if (!String(engine ?? '').trim()) {
    throw new Error('a driver lease needs an engine name — "who is resuming this run" has to have an answer');
  }
  if (!DRIVER_ROLES.includes(role)) {
    throw new Error(`driver role must be one of: ${DRIVER_ROLES.join(', ')}`);
  }

  const existing = readDriver(dir);
  const liveness = driverLiveness(existing, { now });

  if (role === 'observer') {
    return { role: 'observer', engine, driving: false, heldBy: liveness.live ? existing : null };
  }

  if (existing && existing.role === 'driver' && liveness.live && !takeover) {
    const sameHolder = existing.engine === engine && existing.session === session && session !== '';
    if (!sameHolder) {
      const error = new Error(
        `${existing.engine} is already driving this run (${liveness.why}). `
        + 'Two engines resuming the same backlog duplicate workers and outward actions, and each ledger '
        + 'only counts its own half. Let that one finish, run as an observer, or pass takeover if you know it is gone.',
      );
      error.heldBy = existing;
      throw error;
    }
  }

  const lease = {
    engine,
    role: 'driver',
    session,
    owner,
    started: existing?.engine === engine && existing?.session === session ? existing.started : stamp(new Date(now)),
    heartbeat: stamp(new Date(now)),
    expires: stamp(new Date(now + ttlMinutes * 60_000)),
    // Lineage, not a replacement. Knowing that this lease took over from a
    // stalled one is what tells a later reader whether a duplicated action was
    // possible during the handover.
    lineage: [
      ...(Array.isArray(existing?.lineage) ? existing.lineage : []),
      ...(existing && existing.engine !== engine
        ? [{ engine: existing.engine, session: existing.session, until: existing.expires, reason: takeover ? 'takeover' : liveness.why }]
        : []),
    ].slice(-10),
  };
  writeFileSync(driverFile(dir), `${JSON.stringify(lease, null, 2)}\n`);
  return { role: 'driver', engine, driving: true, lease };
}

/** Keep the lease alive. A driver that stops doing this releases it by expiry. */
export function touchDriver(dir, { ttlMinutes = DEFAULT_TTL_MINUTES, now = Date.now() } = {}) {
  const lease = readDriver(dir);
  if (!lease) return null;
  const next = { ...lease, heartbeat: stamp(new Date(now)), expires: stamp(new Date(now + ttlMinutes * 60_000)) };
  writeFileSync(driverFile(dir), `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

export function releaseDriver(dir, { engine = null } = {}) {
  const lease = readDriver(dir);
  if (!lease) return false;
  // Never release somebody else's lease. A driver that exits should not be
  // able to clear the one that replaced it after a takeover.
  if (engine && lease.engine !== engine) return false;
  rmSync(driverFile(dir), { force: true });
  return true;
}

/**
 * What to report when an adapter cannot answer whether its host is driving.
 *
 * The safe answer is the non-driving one. A tool that might already be
 * resuming this run, plus a Plumbline that assumes it is not, is the exact
 * pair that produces two of everything — so an unknown always resolves to
 * observer, and says why.
 */
export function unknownDriverState(engine, reason) {
  return {
    engine,
    role: 'observer',
    driving: false,
    unknown: true,
    why: reason || `${engine} does not expose whether it is driving; Plumbline will record, not schedule`,
  };
}

/** One line for `plumb status`, `doctor`, and the dashboard. */
export function describeDriver(dir, { now = Date.now() } = {}) {
  const lease = readDriver(dir);
  if (!lease) return null;
  const liveness = driverLiveness(lease, { now });
  return {
    engine: lease.engine,
    role: lease.role,
    session: lease.session,
    live: liveness.live,
    why: liveness.why,
    tookOverFrom: lease.lineage?.length ? lease.lineage.at(-1) : null,
  };
}
