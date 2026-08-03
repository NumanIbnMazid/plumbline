import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stamp } from './time.mjs';
import { appendEvent } from './events.mjs';
import { appendJournal, writeAttention } from './runs.mjs';
import { readPlan, unitsOverlap } from './plan.mjs';

/**
 * How parallel units come back together.
 *
 * T3's landing rule was written and unimplemented, so parallel implementation
 * had no defined way to become one branch — and what happened instead was
 * whatever the orchestrator improvised at 4am. The failure modes are the
 * expensive ones: a unit lands without its gate running because it passed on
 * its own branch before three others landed underneath it; two units land in an
 * order that breaks both, and the breakage is blamed on whichever was second; a
 * conflicted unit is dropped and its context lost, so the re-run rediscovers
 * the same conflict.
 *
 * Claims prevent concurrent edits and worktrees isolate the work. Neither says
 * how the work rejoins, which is where parallel runs actually lose their gains.
 */

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function tryGit(root, args) {
  try {
    return { ok: true, out: git(root, args) };
  } catch (error) {
    return { ok: false, out: `${error.stdout ?? ''}${error.stderr ?? ''}`.trim() || error.message };
  }
}

export function queueFile(dir) {
  return join(dir, 'queue.jsonl');
}

export function readQueue(dir) {
  const file = queueFile(dir);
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

function append(dir, entry) {
  appendFileSync(queueFile(dir), `${JSON.stringify({ ts: stamp(), ...entry })}\n`);
}

export function queueAdd(dir, unit, { branch } = {}) {
  if (!SLUG.test(String(unit ?? ''))) throw new Error('queue unit must be lowercase kebab-case');
  const plan = readPlan(dir);
  if (plan.units.length > 0 && !plan.units.some((entry) => entry.slug === unit)) {
    throw new Error(`${unit} is not in the plan, so nothing knows which files it owns or what it may land beside`);
  }
  append(dir, { event: 'queued', unit, branch: branch ?? `wt/${unit}` });
  appendEvent(dir, { verb: 'handoff', object: unit, detail: 'queued to land' });
  return { unit, branch: branch ?? `wt/${unit}` };
}

/** Units still waiting, in the order they were queued. */
export function pending(dir) {
  // Last event wins, in log order. Treating a unit as settled forever once it
  // was evicted meant re-queueing it did nothing at all — every retry was
  // silently ignored, which is the opposite of what an eviction is for.
  const state = new Map();
  for (const entry of readQueue(dir)) {
    if (entry.event === 'queued') state.set(entry.unit, entry);
    else state.delete(entry.unit);
  }
  return [...state.values()];
}

/** How many times this unit has been evicted — the storm signal. */
export function evictionCount(dir, unit) {
  return readQueue(dir).filter((entry) => entry.event === 'evicted' && entry.unit === unit).length;
}

/**
 * Land what can land, evict what cannot.
 *
 * An eviction that records nothing is a unit that will fail the same way twice,
 * so every one captures the conflicting paths, the failing gate with its
 * output, and the commit range.
 */
export async function queueRun(paths, config, dir, { integration = 'main', runGatesFn, maxEvictions = 3 } = {}) {
  const plan = new Map(readPlan(dir).units.map((unit) => [unit.slug, unit]));
  const results = [];
  const landedThisPass = [];

  for (const entry of pending(dir)) {
    const unit = plan.get(entry.unit);

    // Units touching the same files land sequentially, never in one pass. The
    // plan already knows which those are, so the queue does not have to guess.
    const clash = landedThisPass.find((other) => unit && plan.get(other) && unitsOverlap(plan.get(other), unit));
    if (clash) {
      results.push({ unit: entry.unit, outcome: 'deferred', why: `overlaps ${clash}, which landed in this pass` });
      continue;
    }

    const rebase = tryGit(paths.root, ['rebase', integration, entry.branch]);
    if (!rebase.ok) {
      const conflicts = tryGit(paths.root, ['diff', '--name-only', '--diff-filter=U']);
      tryGit(paths.root, ['rebase', '--abort']);
      const record = {
        event: 'evicted',
        unit: entry.unit,
        reason: 'conflict',
        paths: conflicts.ok ? conflicts.out.split('\n').filter(Boolean) : [],
        output: rebase.out.split('\n').slice(-12).join('\n'),
        range: `${integration}..${entry.branch}`,
      };
      append(dir, record);
      appendEvent(dir, { verb: 'handoff', object: entry.unit, detail: 'evicted: conflict' });
      results.push({ unit: entry.unit, outcome: 'evicted', why: 'conflict', paths: record.paths });
      continue;
    }

    // Gates run on the rebased working tree, never on the branch as it was: a
    // unit that passed on its own branch has not been tested against what
    // landed underneath it while it waited.
    const gates = runGatesFn ? await runGatesFn(paths, config) : [];
    const red = gates.filter((gate) => !gate.ok);
    if (red.length > 0) {
      tryGit(paths.root, ['checkout', integration]);
      const record = {
        event: 'evicted',
        unit: entry.unit,
        reason: 'gate',
        gates: red.map((gate) => gate.gate),
        output: red.map((gate) => gate.tail ?? '').join('\n').split('\n').slice(-12).join('\n'),
        range: `${integration}..${entry.branch}`,
      };
      append(dir, record);
      appendEvent(dir, { verb: 'gate', actor: 'verifier', object: entry.unit, detail: 'FAIL' });
      results.push({ unit: entry.unit, outcome: 'evicted', why: `gate ${red.map((g) => g.gate).join(', ')}` });
      continue;
    }

    // `git rebase <integration> <branch>` leaves HEAD on the unit branch, so the
    // fast-forward has to be done from the integration branch. Merging without
    // returning first found nothing to fast-forward and evicted every clean
    // unit — the queue landed nothing at all.
    const back = tryGit(paths.root, ['checkout', integration]);
    if (!back.ok) {
      append(dir, { event: 'evicted', unit: entry.unit, reason: 'checkout', output: back.out });
      results.push({ unit: entry.unit, outcome: 'evicted', why: `could not return to ${integration}` });
      continue;
    }
    const merge = tryGit(paths.root, ['merge', '--ff-only', entry.branch]);
    if (!merge.ok) {
      append(dir, { event: 'evicted', unit: entry.unit, reason: 'merge', output: merge.out });
      results.push({ unit: entry.unit, outcome: 'evicted', why: 'merge refused' });
      continue;
    }
    const landedCommit = tryGit(paths.root, ['rev-parse', 'HEAD']);
    append(dir, {
      event: 'landed',
      unit: entry.unit,
      branch: entry.branch,
      commit: landedCommit.ok ? landedCommit.out : null,
      gates: gates.map((gate) => ({ gate: gate.gate, ok: gate.ok === true })),
    });
    appendEvent(dir, { verb: 'done', object: entry.unit, detail: 'landed' });
    results.push({ unit: entry.unit, outcome: 'landed' });
    landedThisPass.push(entry.unit);
  }

  // The playbook says persistent conflict is an A1, and this is where that gets
  // enforced rather than hoped for: rebasing forever is how a night disappears.
  for (const result of results) {
    if (result.outcome !== 'evicted') continue;
    const count = evictionCount(dir, result.unit);
    if (count < maxEvictions) continue;
    const history = readQueue(dir).filter((entry) => entry.event === 'evicted' && entry.unit === result.unit);
    writeAttention(dir, {
      level: 'A1',
      question: `${result.unit} has been evicted ${count} times — restructure it, or land it by hand?`,
      why: 'Repeated eviction means the unit overlaps something it should not, or its gate is failing for a cause the queue cannot fix.',
      recommendation: 'Read the recorded conflicts below, split the unit so it stops overlapping, and re-queue it.',
      alternatives: history.map((entry) => `${entry.ts}: ${entry.reason} ${(entry.paths ?? []).join(' ')}`).join(' | '),
      needed: 'A decision on this unit.',
      parked: `${result.unit} and anything that overlaps it.`,
      continuing: 'Every other queued unit.',
    });
    appendJournal(dir, `queue: ${result.unit} evicted ${count} times, A1 raised`);
    result.stormed = true;
  }
  return results;
}
