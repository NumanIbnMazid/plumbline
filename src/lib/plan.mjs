import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stamp } from './time.mjs';
import { appendEvent, readEvents } from './events.mjs';
import { fanOutCeiling } from './modes.mjs';

/**
 * Who is doing what, and which files they own.
 *
 * "Parallelise automatically" was a paragraph of prose and nothing else, and
 * the gap it left was structural rather than cosmetic: nothing knew which units
 * were independent, so parallelism could not be decided, over-staffing could not
 * be seen after the fact, and a claim (`claims.mjs`) had nothing to be checked
 * against except other claims.
 *
 * Declaring ownership at plan time is where the decision actually belongs.
 * Claims enforce it at edit time; this is what they enforce.
 */

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * What kind of work a unit is — the routing rule in `40-budget.md`, applied at
 * plan time instead of remembered at spawn time.
 *
 * `deterministic` is the interesting one: it means "no model at all". A codemod,
 * a formatter, a schema validation. Spending a model on it is the cheapest
 * mistake to make and the easiest to miss.
 */
export const WORK_CLASSES = {
  design: 'strong',
  implementation: 'standard',
  mechanical: 'cheap',
  deterministic: null,
};

/** The practical ceiling, whatever the mode allows. */
export const READABLE_CONCURRENCY = 5;

export function planFile(dir) {
  return join(dir, 'plan.json');
}

export function readPlan(dir) {
  const file = planFile(dir);
  if (!existsSync(file)) return { units: [] };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return { units: Array.isArray(parsed?.units) ? parsed.units : [] };
  } catch {
    return { units: [] };
  }
}

function writePlan(dir, plan) {
  writeFileSync(planFile(dir), `${JSON.stringify(plan, null, 2)}\n`);
}

/**
 * Turn a glob into a matcher.
 *
 * Deliberately small: `**` crosses directories, `*` and `?` do not, everything
 * else is literal. A trailing slash means "this directory", which is the form
 * people actually type, and it behaves as `dir/**`.
 */
function globToRegExp(pattern) {
  const normalised = pattern.endsWith('/') ? `${pattern}**` : pattern;
  let out = '';
  for (let i = 0; i < normalised.length; i += 1) {
    const c = normalised[i];
    if (c === '*') {
      if (normalised[i + 1] === '*') {
        out += '.*';
        i += 1;
      } else {
        out += '[^/]*';
      }
    } else if (c === '?') out += '[^/]';
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`);
}

/** The part of a pattern before its first wildcard — always a real path. */
function literalPrefix(pattern) {
  const wildcard = pattern.search(/[*?]/);
  return wildcard === -1 ? pattern : pattern.slice(0, wildcard);
}

function isPathPrefix(a, b) {
  if (a === b) return true;
  const dir = a.endsWith('/') ? a : `${a}/`;
  return b.startsWith(dir);
}

/**
 * Could these two patterns ever name the same file?
 *
 * Conservative by construction: an overlap missed is two workers overwriting
 * each other, and an overlap wrongly reported only costs a wave. So a directory
 * prefix counts, `src/` overlaps `src/a.js`, and anything ambiguous is an
 * overlap.
 */
export function patternsOverlap(a, b) {
  if (a === b) return true;
  if (globToRegExp(a).test(b) || globToRegExp(b).test(a)) return true;
  if (globToRegExp(a).test(literalPrefix(b)) || globToRegExp(b).test(literalPrefix(a))) return true;
  // The path-prefix fallback is for two literal paths — `src/lib` against
  // `src/lib/a.js`. It must not run when either side has a wildcard: the
  // literal prefix of `src/*.js` is `src/`, which would then swallow every file
  // in the tree and make every unit overlap every other. A directory pattern
  // needs no fallback anyway, because a trailing slash already expands to `**`.
  const wild = /[*?]/;
  if (wild.test(a) || wild.test(b) || a.endsWith('/') || b.endsWith('/')) return false;
  return isPathPrefix(a, b) || isPathPrefix(b, a);
}

export function unitsOverlap(a, b) {
  for (const pa of a.files ?? []) {
    for (const pb of b.files ?? []) {
      if (patternsOverlap(pa, pb)) return { a: pa, b: pb };
    }
  }
  return null;
}

export function addUnit(dir, unit) {
  const slug = String(unit.slug ?? '').trim();
  if (!SLUG.test(slug)) throw new Error('unit slug must be lowercase kebab-case, e.g. export-fidelity');
  const plan = readPlan(dir);
  if (plan.units.some((existing) => existing.slug === slug)) {
    throw new Error(`unit ${slug} is already in the plan — pick another slug, or edit plan.json`);
  }
  const files = (unit.files ?? []).map((f) => String(f).trim()).filter(Boolean);
  if (files.length === 0) {
    throw new Error(
      `unit ${slug} declares no files. A unit that owns nothing cannot be checked for overlap, ` +
        'which is the whole point of declaring them.',
    );
  }
  const workClass = unit.workClass ? String(unit.workClass) : 'implementation';
  if (!(workClass in WORK_CLASSES)) {
    throw new Error(`unknown work class ${workClass}; use one of: ${Object.keys(WORK_CLASSES).join(' ')}`);
  }
  const needs = (unit.needs ?? []).map((n) => String(n).trim()).filter(Boolean);
  for (const need of needs) {
    if (!plan.units.some((existing) => existing.slug === need)) {
      throw new Error(`unit ${slug} needs ${need}, which is not in the plan yet — add it first`);
    }
  }
  const entry = {
    slug,
    role: String(unit.role ?? 'implementer').trim(),
    files,
    needs,
    workClass,
    tier: WORK_CLASSES[workClass],
    gate: String(unit.gate ?? '').trim(),
    added: stamp(),
  };
  plan.units.push(entry);
  writePlan(dir, plan);
  appendEvent(dir, {
    verb: 'claim',
    actor: entry.role,
    object: slug,
    detail: `planned: ${files.join(' ')}`,
  });
  return entry;
}

/**
 * Group units into waves that may run concurrently.
 *
 * Two constraints, both hard. A unit waits for everything it needs. And two
 * units that touch the same files never share a wave — that is the rule that
 * makes parallelism safe rather than hopeful, and it is applied here rather
 * than trusted to whoever is staffing at the time.
 */
export function waves(units) {
  const remaining = [...units];
  const done = new Set();
  const result = [];

  while (remaining.length > 0) {
    const ready = remaining.filter((unit) => (unit.needs ?? []).every((need) => done.has(need)));
    if (ready.length === 0) {
      // A dependency cycle, or a need naming a unit that was removed. Report it
      // as its own wave rather than looping: a plan that cannot be scheduled is
      // information, not a crash.
      result.push({ blocked: true, units: remaining.splice(0, remaining.length) });
      break;
    }
    const wave = [];
    for (const unit of ready) {
      if (wave.some((chosen) => unitsOverlap(chosen, unit))) continue;
      wave.push(unit);
    }
    for (const unit of wave) {
      done.add(unit.slug);
      remaining.splice(remaining.indexOf(unit), 1);
    }
    result.push({ blocked: false, units: wave });
  }
  return result;
}

/**
 * How many workers this wave justifies.
 *
 * Three ceilings, and the lowest wins: what the mode allows, how many units are
 * genuinely independent, and how much the parent can actually read. The last is
 * the one people ignore — unread work is unverified work.
 */
export function recommendedConcurrency(mode, wave, { windingDown = false } = {}) {
  const byMode = fanOutCeiling(mode, { windingDown });
  const byWave = wave?.units?.length ?? 0;
  if (byMode === 0) return { count: 0, limitedBy: 'wind-down' };
  const candidates = [
    { count: byWave, limitedBy: 'independent units' },
    { count: READABLE_CONCURRENCY, limitedBy: 'what one parent can read' },
  ];
  if (byMode !== null) candidates.push({ count: byMode, limitedBy: `${mode} fan-out ceiling` });
  return candidates.reduce((lowest, entry) => (entry.count < lowest.count ? entry : lowest));
}

/**
 * The plan against what actually happened.
 *
 * A plan nobody reconciles is a wish. These three questions are answerable from
 * the event log alone, and each names a different way a run drifts from the
 * shape it committed to.
 */
export function planCheck(dir, mode) {
  const plan = readPlan(dir);
  const planned = new Set(plan.units.map((unit) => unit.slug));
  const events = readEvents(dir);

  const started = new Set();
  for (const event of events) {
    if (event.verb === 'spawn' && event.object) started.add(event.object);
  }

  const findings = [];
  for (const slug of started) {
    if (!planned.has(slug) && slug !== '' && !/^\d{8}-/.test(slug)) {
      findings.push({
        kind: 'unplanned',
        what: `${slug} was started but is not in the plan`,
        why: 'a unit nobody declared owns no files, so nothing could have refused an overlap with it',
      });
    }
  }
  for (const unit of plan.units) {
    if (!started.has(unit.slug)) {
      findings.push({
        kind: 'not-started',
        what: `${unit.slug} is planned and has not started`,
        why: 'not a problem on its own; a problem if the run believes it is finished',
      });
    }
  }

  const schedule = waves(plan.units);
  for (const wave of schedule) {
    if (wave.blocked) {
      findings.push({
        kind: 'unschedulable',
        what: `${wave.units.map((u) => u.slug).join(', ')} cannot be scheduled`,
        why: 'a dependency cycle, or a need naming a unit that is not in the plan',
      });
    }
  }

  return { plan, schedule, findings, concurrency: recommendedConcurrency(mode, schedule[0]) };
}

/**
 * Keep the checkpoint backlog and the plan in step.
 *
 * Generated lines have a recognisable shape and only those are rewritten;
 * anything the owner or an agent wrote by hand under the same heading survives
 * untouched. A sync that ate hand-written backlog would be worse than no sync,
 * because the backlog is what a resuming stranger reads first.
 */
const GENERATED = /^- \[[a-z0-9-]+\] /;

export function syncCheckpoint(dir) {
  const file = join(dir, 'checkpoint.md');
  if (!existsSync(file)) return { written: false, reason: 'no checkpoint' };
  const plan = readPlan(dir);
  const events = readEvents(dir);
  const started = new Set(events.filter((e) => e.verb === 'spawn').map((e) => e.object));

  const lines = readFileSync(file, 'utf8').split('\n');
  const heading = lines.findIndex((line) => /^##\s+Not started\s*$/.test(line));
  if (heading === -1) return { written: false, reason: 'no "Not started" section' };
  let end = heading + 1;
  while (end < lines.length && !/^##\s+/.test(lines[end])) end += 1;

  const handWritten = lines
    .slice(heading + 1, end)
    .filter((line) => line.trim() && !GENERATED.test(line) && !/\(fill in during planning\)/.test(line));

  const generated = plan.units
    .filter((unit) => !started.has(unit.slug))
    .map((unit) => `- [${unit.slug}] ${unit.role} — ${unit.files.join(' ')}`);

  const body = [...generated, ...handWritten];
  lines.splice(heading + 1, end - heading - 1, ...(body.length ? [...body, ''] : ['']));
  writeFileSync(file, lines.join('\n'));
  return { written: true, generated: generated.length, preserved: handWritten.length };
}
