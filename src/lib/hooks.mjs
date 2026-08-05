import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLAUDE_SETTINGS_FILES, automaticWiringHealth } from './bridges.mjs';
import { listRuns } from './runs.mjs';
import { listClaims } from './claims.mjs';
import { readEvents } from './events.mjs';
import { readFindings } from './runs.mjs';
import { stopGuard } from './guard.mjs';

/**
 * The enforcement hooks beyond `Stop`.
 *
 * `VISION.md` §1 names enforcement as one of the four things Plumbline supplies
 * that no tool will build for you, and two hooks were wired: `SessionStart`
 * injects the digest, `Stop` runs the completion guard.
 *
 * The tools expose more, and the gaps sit exactly where the promises are
 * weakest. Under agent teams a teammate marks its own task complete and goes
 * idle with nobody checking — so the central promise, "a check passes only if
 * its command ran here", degrades the moment work moves from one session to a
 * team, which is precisely when unverified work is most likely because no
 * single agent feels accountable for the whole.
 *
 * Every hook here obeys the guard's two rules: it reads files and never runs
 * gates, so it is fast enough to fire constantly; and it blocks only on a
 * contradiction the run itself recorded, never on taste.
 */

/**
 * A task is being marked complete.
 *
 * Same contradiction the `Stop` guard blocks on, shared rather than
 * reimplemented — two implementations of one judgement is two behaviours
 * whenever someone changes only one of them.
 */
export function taskCompletedGuard(paths, config) {
  return stopGuard(paths, config);
}

/**
 * A teammate is about to go idle.
 *
 * The two ways work quietly evaporates when a worker stops: a claim it never
 * released, so nobody else can touch those files and nothing says why; and a
 * unit it started with no finding written, so whatever it learned dies with the
 * session. Both are file checks.
 */
export function teammateIdleGuard(paths, config, { agent = '' } = {}) {
  if (config.guard !== 'on') return { block: false, reason: 'guard is off' };

  for (const run of listRuns(paths)) {
    if (run.state === 'complete' || run.state === 'stopped') continue;

    const held = listClaims(run.dir).filter((claim) => !agent || claim.agent === agent);
    if (held.length > 0) {
      return {
        block: true,
        runId: run.runId,
        message:
          `${held.map((claim) => claim.unit).join(', ')} still hold claims on ` +
          `${held.flatMap((claim) => claim.files).join(', ')}.\n` +
          'Release them before going idle — a claim nobody releases blocks those files until it expires, ' +
          'and nothing says why.\n' +
          `  plumb claim release <unit> --run ${run.runId}`,
      };
    }

    const findings = new Set(
      readFindings(run.dir).filter((entry) => !entry.ambiguous).map((entry) => entry.unit),
    );
    const events = readEvents(run.dir);
    const started = events.filter(
      (event) => event.verb === 'spawn' && event.object && (!agent || event.agentId === agent),
    );
    for (const event of started) {
      const finished = events.some(
        (other) => other.object === event.object && other.verb === 'done',
      );
      if (!finished && !findings.has(event.object)) {
        return {
          block: true,
          runId: run.runId,
          message:
            `${event.object} was started and has no finding written.\n` +
            'Write down what you found before going idle — a finding that exists only in a reply dies ' +
            'with the session, and the next attempt pays to learn it again.\n' +
            `  plumb finding --run ${run.runId} --role ${event.actor} --unit ${event.object}`,
        };
      }
    }
  }
  return { block: false, reason: 'nothing is being abandoned' };
}

/**
 * What `doctor` reports: which hooks this project actually has wired.
 *
 * Both settings files, not one. Claude Code reads the shared and the local
 * file together, so reporting only the local one printed "hooks: none wired"
 * in a repository whose shared file was injecting the digest on every session.
 * The source file is carried through because "which file is this coming from"
 * is the first thing an owner needs in order to fix it.
 */
export function wiredHooks(root) {
  const health = automaticWiringHealth(root);
  const seen = new Map();
  for (const relativePath of CLAUDE_SETTINGS_FILES) {
    const file = join(root, ...relativePath.split('/'));
    if (!existsSync(file)) continue;
    let settings;
    try {
      settings = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    for (const [name, entries] of Object.entries(settings?.hooks ?? {})) {
      if (!Array.isArray(entries) || entries.length === 0) continue;
      if (seen.has(name)) continue;
      // "Ours" means byte-equal to a command this installation recorded —
      // never a marker match, which let a copied entry in committed settings
      // launder itself into Plumbline's own (PR #109 review finding S6).
      const commands = health.ownership?.status === 'valid' ? health.ownership.commands : null;
      const recorded = new Set(
        commands
          ? [
              commands.claudeContext,
              commands.statusLine,
              commands.telemetry?.claudePostToolUse,
              ...Object.values(commands.guards ?? {}),
            ].filter((value) => typeof value === 'string')
          : [],
      );
      const entryCommands = entries.flatMap((entry) => (Array.isArray(entry?.hooks) ? entry.hooks : []))
        .map((hook) => hook?.command)
        .filter((command) => typeof command === 'string');
      seen.set(name, {
        name,
        file: relativePath,
        ours: entryCommands.some((command) => recorded.has(command)),
      });
    }
  }
  return [...seen.values()];
}
