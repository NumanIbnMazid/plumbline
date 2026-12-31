import { existsSync, readFileSync, readSync, readdirSync, watch as watchFiles, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { join, relative } from 'node:path';
import { readConfig } from '../lib/config.mjs';
import { signatureFor } from '../lib/provenance.mjs';
import { agentCatalog, createRunAgent, listRunAgents, retireRunAgents } from '../lib/agents.mjs';
import { checkInstall, runGates } from '../lib/check.mjs';
import { sessionDigest } from '../lib/context.mjs';
import { startDashboard } from '../lib/dash.mjs';
import { install, planInstall, upgrade } from '../lib/install.mjs';
import { applyWirePlan, describePlan, planWire } from '../lib/wire.mjs';
import { HOME_DIR, findProjectRoot, packageVersion, projectPaths } from '../lib/paths.mjs';
import { agentNames, commandNames } from '../lib/rules.mjs';
import {
  appendDecision,
  appendEvent,
  appendJournal,
  appendLesson,
  appendSpend,
  appendVerification,
  createRun,
  decisionKey,
  findRun,
  listRuns,
  liveAgents,
  readLedger,
  runStats,
  setRunMode,
  writeAttention,
  writeFinding,
} from '../lib/runs.mjs';
import { HEALTH_ICON, VERBS } from '../lib/events.mjs';
import { DEFAULT_WIDTH, openRuns, statusLine, toolContext } from '../lib/status-line.mjs';
import { RUN_MODES, describeMode, supervisionGap } from '../lib/modes.mjs';
import { DEFAULT_TTL_MINUTES, listClaims, reapClaims, releaseClaim, takeClaim } from '../lib/claims.mjs';
import { classifyTree, recordTree, resumeAdvice } from '../lib/reconcile.mjs';
import { describeLock } from '../lib/lock.mjs';
import { budgetState, describeBudget, ledgerReport } from '../lib/budget.mjs';
import { routingAudit, routingSaving, tierStatus, validateModels } from '../lib/routing.mjs';
import { PROMISE, loop, persistenceOf } from '../lib/loop.mjs';
import { createWorktree, listWorktrees, removeWorktree, stashRisk } from '../lib/worktree.mjs';
import { evictionCount, pending, queueAdd, queueRun, readQueue } from '../lib/queue.mjs';
import { closeRun, closingReport } from '../lib/close.mjs';
import { buildSessionSummary, renderSessionSummary } from '../lib/session-summary.mjs';
import { orchestrationCheck } from '../lib/hierarchy.mjs';
import { KINDS, TRIGGERS, readRotations, recordRotation, rotationAudit } from '../lib/rotation.mjs';
import { answerAttention, answeredEntries, authorityCheck } from '../lib/authority.mjs';
import {
  addUnit,
  planCheck,
  readPlan,
  recommendedConcurrency,
  syncCheckpoint,
  unitsOverlap,
  waves,
} from '../lib/plan.mjs';
import { watch, watchAsService } from '../lib/watchdog.mjs';
import { installService, listServices, uninstallService } from '../lib/service.mjs';
import { doctor } from '../lib/doctor.mjs';
import { stopGuard } from '../lib/guard.mjs';
import { taskCompletedGuard, teammateIdleGuard } from '../lib/hooks.mjs';
import { selfUpdate, updateStatus } from '../lib/selfupdate.mjs';
import { findWaiting, inboxId, looseNotes, projectHome, shortId, waitingItems, withoutRepeats } from '../lib/inbox.mjs';
import { DEFAULT_LOG_DAYS, formatBytes, prunable, prune } from '../lib/prune.mjs';
import { forgetProject, listProjects, pruneProjects, registryPath } from '../lib/registry.mjs';
import {
  MAX_TELEMETRY_INPUT_BYTES,
  TOOL_TELEMETRY_FORMATS,
  ingestToolTelemetry,
  readTelemetrySource,
} from '../lib/tool-telemetry.mjs';

const HELP = `plumbline ${packageVersion()} — governance harness for autonomous AI coding agents

  plumb init [--dry-run]     install or repair governance in this project
  plumb context              print the session digest (used interactively and by Claude)
  plumb context --format gemini-hook|codex-hook|cursor-hook
                             emit that tool's SessionStart hook JSON only
  plumb guard stop|task-completed|teammate-idle
                             refuse to finish on unproven or abandoned work (hooks)
  plumb check [--gates]      verify the governance surface; --gates also runs them
  plumb doctor               diagnose the environment and tool wiring
  plumb status               show runs, budgets, and anything awaiting the owner
  plumb inbox [--project]    everything waiting on you, in every project
                             (--project limits it to this one)
  plumb answer <id> "..."    answer one item from the inbox, from any folder
  plumb ask "question" --why "..." --needed "..." [--recommend "..."]
            [--alternatives "..."] [--stop] [--run ID]
                             put something in the owner's inbox and notify them;
                             --stop also stops the run
  plumb run new <slug> --goal "..." [--ticket ID] [--mode M0|M1|M2]
                             default M0 (attended); "plumb watch" promotes to M2
  plumb run show <runId>
  plumb run close <runId> [--incomplete --reason "..."] [--recorded]
                             prove the backlog is empty and the gates pass, then close
  plumb summary <runId> [--json] [--since "YYYY-MM-DD HH:MM:SS"]
                             one evidence-derived page for this run
  plumb run mode <runId> [M0|M1|M2]
                             what this mode enforces, or change it
  plumb agent new <name> --run ID --why "what the catalog was missing"
                             a specialist for this run only; retires with it
  plumb agent list [--run ID]
  plumb run lesson <runId> --note "..." [--why "..."]
                             record something this project should remember
  plumb event <verb> [--actor R] [--object X] [--detail T] [--agent ID] [--observed]
                             record what an agent is doing, so the status line
                             and the dashboard can show it
  plumb event ingest (--from F | --stdin) --format NAME
                             aggregate tool-native telemetry without retaining
                             tool inputs, outputs, transcripts, or raw calls
  plumb finding --role R --unit U [--file F]
                             write down what a worker found, before it returns
  plumb decide --question Q --choice C --reason R --evidence E
                             record a decision taken instead of escalated
  plumb plan [add <unit> --files "a,b" [--role R] [--needs U] [--class C]]
  plumb plan [check|sync]    who owns which files, and what may run at once
  plumb claim <unit> [--files "a,b"] [--agent ID] | release <unit> | list
                             the unit follows "claim" directly; there is no "take" verb
                             refuse two agents editing the same file
  plumb resume check [--run ID]
                             whose uncommitted changes are these, before you write
  plumb spend --unit U [--cost N] [--tokens N] [--model M] [--role R]
                             record what a unit cost, from whoever knows
  plumb budget [--run ID]    where the money went: by model tier, role, phase
  plumb models [--run ID]    tier map, routing audit, and what routing saved
  plumb queue add <unit> | run | status
                             land parallel units through gates, or evict them
  plumb worktree new <unit> | list | remove <unit> [--force]
                             a worktree that is actually ready to work in
  plumb loop [--run ID] -- <command...>
                             a governed loop: completion promise, ceilings,
                             circuit breaker, context bridge, per-iteration gates
  plumb orchestration [--run ID]
                             did the run have the shape it promised?
  plumb rotate --kind role|skill|model --to X --trigger T [--unit U]
  plumb rotate list|audit    changing role, skill, or model, on the record
  plumb authority answer --question Q --answer A
  plumb authority check --claim "..."
                             owner authority lives in answered entries, not in
                             what another agent says was approved
  plumb hud [--line|--watch] what the agents on this run are doing right now
  plumb status-line          one line for your tool's status bar (reads its JSON on stdin)
  plumb watch <runId> [--takeover] [--quiet] -- <agent command...>
                             keep working while scope remains: waits out usage
                             limits, retries crashes, and stops when the work is
                             done, the owner is needed, or a ceiling is reached
  plumb service install <runId> -- <cmd>   keep it running across reboots
  plumb service list|uninstall <runId>
  plumb dash [--port N] [--project]
                             open the local dashboard (every registered project
                             by default; --project limits it to this one)
  plumb update [--check|--all]
                             pull the newer Plumbline, then refresh this project
                             (--all refreshes every registered project)
  plumb projects [prune|forget <path>]
                             every project Plumbline is installed in
  plumb wire [--tool claude|cursor|codex|gemini|all] [--dry-run] [--yes]
                             merge the managed hook into tool settings that
                             already exist — "init" only creates, so this is
                             what governs a project the tool configured first.
                             Shows the exact change and asks before writing.
                             --force also wires a git-tracked settings file,
                             which publishes machine-local paths to everyone
                             who clones it; it needs a person, so it refuses
                             --yes. Neither flag is for an agent to reach for
  plumb prune [--days N] [--dry-run]
                             delete raw output logs of finished runs older than
                             N days (14). Evidence is never touched
  plumb upgrade [--dry-run]  refresh the managed layer, keep your project layer
  plumb version

Read the rules it installs: ${HOME_DIR}/core/ and ${HOME_DIR}/project/
Docs: https://github.com/NumanIbnMazid/plumbline`;

/** Commands that can show their plan without acting on it. */
const HAS_PREVIEW = new Set(['init', 'wire', 'prune', 'upgrade', 'service']);

export async function main(argv) {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    out(HELP);
    return 0;
  }
  if (command === 'version' || command === '--version' || command === '-v') {
    out(packageVersion());
    return 0;
  }

  // An ignored --dry-run is worse than none: the person thinks nothing happened.
  // Everything after "--" belongs to the command Plumbline launches.
  const own = rest.includes('--') ? rest.slice(0, rest.indexOf('--')) : rest;
  const previews = HAS_PREVIEW.has(command) && (command !== 'service' || own[0] === 'install');
  if (own.includes('--dry-run') && !previews) {
    err(`"plumb ${command}" has no preview, so --dry-run was refused and nothing was done.`);
    return 1;
  }

  const { root } = findProjectRoot();
  const paths = projectPaths(root);
  const config = readConfig(paths.config);

  switch (command) {
    case 'init':
      return cmdInit(root, rest);
    case 'context':
      return cmdContext(paths, config, rest);
    case 'guard':
      return cmdGuard(paths, config, rest);
    case 'check':
      return cmdCheck(paths, config, rest);
    case 'doctor':
      return cmdDoctor(paths, config);
    case 'status':
      return cmdStatus(paths, config);
    case 'run':
      return cmdRun(paths, config, rest);
    case 'agent':
      return cmdAgent(paths, config, rest);
    case 'summary':
      return cmdSummary(paths, rest);
    case 'plan':
      return cmdPlan(paths, config, rest);
    case 'claim':
      return cmdClaim(paths, rest);
    case 'resume':
      return cmdResume(paths, rest);
    case 'spend':
      return cmdSpend(paths, rest);
    case 'budget':
      return cmdBudget(paths, config, rest);
    case 'models':
      return cmdModels(paths, config, rest);
    case 'loop':
      return cmdLoop(paths, config, rest);
    case 'worktree':
      return cmdWorktree(paths, config, rest);
    case 'queue':
      return cmdQueue(paths, config, rest);
    case 'orchestration':
      return cmdOrchestration(paths, rest);
    case 'rotate':
      return cmdRotate(paths, rest);
    case 'ask':
      return cmdAsk(paths, rest);
    case 'inbox':
      return cmdInbox(root, rest);
    case 'answer':
      return cmdAnswer(root, rest);
    case 'authority':
      return cmdAuthority(paths, rest);
    case 'event':
      return cmdEvent(paths, config, rest);
    case 'finding':
      return cmdFinding(paths, rest);
    case 'decide':
      return cmdDecide(paths, rest);
    case 'hud':
      return cmdHud(paths, config, rest);
    case 'status-line':
      return cmdStatusLine(paths, config, rest);
    case 'watch':
      return cmdWatch(paths, config, rest);
    case 'service':
      return cmdService(paths, config, rest);
    case 'dash':
      return cmdDash(paths, config, rest);
    case 'wire':
      return cmdWire(root, config, rest);
    case 'prune':
      return cmdPrune(paths, rest);
    case 'upgrade':
      return cmdUpgrade(root, rest);
    case 'update':
      return cmdUpdate(root, rest);
    case 'projects':
      return cmdProjects(rest);
    default:
      err(`unknown command: ${command}`);
      out(HELP);
      return 1;
  }
}

/**
 * Merge the managed wiring into settings that already exist.
 *
 * Separate from `init` because it does something `init` must never do: edit a
 * file Plumbline did not create. That is the owner's call every time, so the
 * exact change is printed and a confirmation is required — and without a
 * terminal to ask on, it refuses rather than assuming consent.
 */
function cmdWire(root, config, rest) {
  // `flag()` returns undefined when the next token is another flag, so a bare
  // `--tool` silently meant "all four tools" — the opposite of narrowing.
  if (rest.includes('--tool') && flag(rest, '--tool') === undefined) {
    err('--tool needs a value: plumb wire --tool claude|cursor|codex|gemini (omit --tool to wire every enabled tool).');
    return 1;
  }
  const tool = flag(rest, '--tool') ?? 'all';
  const dryRun = rest.includes('--dry-run');
  const assumeYes = rest.includes('--yes');
  const force = rest.includes('--force');
  if (force && assumeYes) {
    // --force writes machine-local absolute paths into shared git history. That
    // is a decision, not a default, so it may not be taken by a script or by an
    // agent that hit the non-TTY refusal and reached for --yes.
    err('--force cannot be combined with --yes: writing machine-local paths into a tracked file needs a person.');
    return 1;
  }

  let planned;
  try {
    planned = planWire(root, config, { tool });
  } catch (error) {
    err(error.message);
    return 1;
  }

  const actionable = [];
  for (const plan of planned.plans) {
    if (plan.blocked) {
      out(`  ${plan.tool.padEnd(8)} refused — ${plan.blocked}`);
      continue;
    }
    if (!plan.changed) {
      out(`  ${plan.tool.padEnd(8)} already current — ${plan.relativePath}`);
      continue;
    }
    if (plan.tracked && !force) {
      // The managed command carries absolute machine paths and a content hash
      // of this checkout. Committing that into shared history hands every
      // teammate a command that cannot work on their machine.
      out(`  ${plan.tool.padEnd(8)} refused — ${plan.relativePath} is tracked in git, and the wiring command contains machine-local paths`);
      out(`           untrack it (git rm --cached ${plan.relativePath}) so it stays machine-local, or repeat with --force to wire it anyway`);
      continue;
    }
    actionable.push(plan);
  }

  if (actionable.length === 0) {
    out('Nothing to wire.');
    return 0;
  }

  for (const plan of actionable) {
    out('');
    out(`${plan.tool} — ${plan.exists === false ? 'create' : 'merge into'} ${plan.relativePath}`);
    for (const line of describePlan(plan)) out(`  ${line}`);
    if (plan.duplicate) {
      out(`  note: ${plan.duplicate.file} also injects the digest, so after this change it runs twice.`);
      out('        Remove that hook once you are satisfied this one works.');
    }
  }

  if (dryRun) {
    out('');
    out('--dry-run: nothing was written.');
    return 0;
  }

  if (!assumeYes) {
    if (!process.stdin.isTTY) {
      out('');
      err('refusing to edit your settings without a confirmation. Re-run with --yes, or from a terminal.');
      return 1;
    }
    out('');
    if (!confirm(`Apply ${actionable.length} change(s)? [y/N] `)) {
      out('Nothing was written.');
      return 0;
    }
  }

  out('');
  for (const plan of actionable) {
    let result;
    try {
      result = applyWirePlan(root, plan);
    } catch (error) {
      if (error?.code !== 'PLUMBLINE_PUBLICATION_CONFLICT') throw error;
      err(`${plan.relativePath} changed while you were deciding, so nothing was written to it.`);
      err('Re-run "plumb wire" to see the change against the file as it is now.');
      return 1;
    }
    out(`  ${result.action.padEnd(12)} ${plan.relativePath}`);
  }
  out('');
  out('Run "plumb doctor" to confirm the digest is now injected by Plumbline.');
  return 0;
}

/** A single y/N answer read from the terminal, with no dependency. */
function confirm(prompt) {
  process.stdout.write(prompt);
  const buffer = Buffer.alloc(8);
  let bytes = 0;
  try {
    bytes = readSync(0, buffer, 0, buffer.length, null);
  } catch {
    return false;
  }
  return /^y(es)?$/i.test(buffer.slice(0, bytes).toString('utf8').trim());
}

function cmdPrune(paths, rest) {
  let days = DEFAULT_LOG_DAYS;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '--dry-run') continue;
    if (rest[i] === '--days' && /^\d+$/.test(rest[i + 1] ?? '')) {
      days = Number(rest[i + 1]);
      i += 1;
      continue;
    }
    err('usage: plumb prune [--days N] [--dry-run]');
    return 1;
  }
  const dryRun = rest.includes('--dry-run');
  const entries = dryRun ? prunable(paths, { days }) : prune(paths, { days });
  for (const entry of entries) out(`  ${formatBytes(entry.bytes).padStart(9)}  ${entry.runId}/${entry.name}`);
  const total = formatBytes(entries.reduce((sum, entry) => sum + entry.bytes, 0));
  if (entries.length === 0) out(`Nothing to prune: no finished run has logs older than ${days} day(s).`);
  else out(dryRun ? `Would free ${total}. Nothing was deleted.` : `Freed ${total}. Checkpoints, journals, and other evidence were kept.`);
  return 0;
}

function cmdInit(root, rest) {
  const force = rest.includes('--force');
  if (force && rest.includes('--yes')) {
    // --force resets the owner's config. That is a decision, not a default, so
    // it may not be taken by a script or by an agent that hit a refusal and
    // reached for --yes. (`assumeYes` was referenced here before it existed in
    // this scope — plumb init --force crashed with a ReferenceError.)
    err('--force cannot be combined with --yes: resetting owner configuration needs a person.');
    return 1;
  }
  if (rest.includes('--dry-run')) {
    const plan = planInstall(root, { force });
    out(`Plumbline ${packageVersion()} — would ${plan.fresh ? 'install into' : 'refresh'} ${root}`);
    out('');
    for (const entry of plan.actions) out(`  ${entry.action.padEnd(42)} ${entry.item}`);
    out('');
    for (const entry of plan.tightenable ?? []) {
      out(`  would tighten ${entry.path} from ${entry.actual.toString(8)} to ${entry.intended.toString(8)} (permissions only)`);
    }
    out(`Session hook it would write: ${plan.hookCommand}`);
    if (plan.commands.length > 0) out(`Slash commands it would install: ${plan.commands.join(' ')}`);
    out('Nothing was written. Run "plumb init" to apply.');
    return 0;
  }
  const result = install(root, { force });
  out(`Plumbline ${packageVersion()} — ${result.fresh ? 'installed in' : 'refreshed'} ${root}`);
  out('');
  for (const entry of result.actions) {
    if (entry.action === 'unchanged') continue;
    out(`  ${entry.action.padEnd(16)} ${entry.item}`);
  }
  for (const entry of result.tightened ?? []) {
    out(`  tightened ${entry.path} from ${entry.actual.toString(8)} to ${entry.intended.toString(8)} (permissions only)`);
  }
  out('');
  out(`Rules: ${result.surface.coreCount} managed, ${result.surface.projectCount} project-owned.`);
  out('Next:');
  out(`  1. Put this project's own policy in ${HOME_DIR}/project/ — it is yours and upgrades never touch it.`);
  out('  2. Add verification gates to plumbline.config.json so "done" can be proven.');
  out('  3. Run "plumb check" and then "plumb dash".');
  if (result.actions.some((entry) => /manual refresh required/.test(entry.action))) {
    out('');
    out('Your existing tool settings were left alone, and their hooks are out of date.');
    out('Run "plumb wire" to refresh them. It shows each change and asks first.');
  }
  const commands = commandNames();
  if (commands.length > 0) {
    out('');
    out(`In your agent tool, the workflow is now one keystroke away: ${commands.join(' ')}`);
  }
  const agents = agentNames();
  if (agents.length > 0) {
    out(`Built-in agents installed: ${agents.join(', ')}.`);
    out('  "orchestrator" is the role this session adopts; the rest are workers you delegate to.');
  }
  return 0;
}

function cmdContext(paths, config, rest = []) {
  const digest = sessionDigest(paths, config, { home: HOME_DIR });
  if (rest.length === 0) {
    process.stdout.write(digest);
    return 0;
  }
  // Gemini and Codex both read a SessionStart hook's stdout as JSON and take
  // the digest from `hookSpecificOutput.additionalContext`. The two envelopes
  // are identical today and still have separate flag values, because the flag
  // names which tool's contract is being satisfied — a vendor that changes its
  // envelope then costs one branch here, not a manifest migration.
  if (rest.length === 2 && rest[0] === '--format' && ['gemini-hook', 'codex-hook'].includes(rest[1])) {
    process.stdout.write(`${JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: digest,
      },
    })}\n`);
    return 0;
  }
  // Cursor's `sessionStart` takes a top-level `additional_context` instead.
  // Not a variation on the envelope above — a different one.
  if (rest.length === 2 && rest[0] === '--format' && rest[1] === 'cursor-hook') {
    process.stdout.write(`${JSON.stringify({ additional_context: digest })}\n`);
    return 0;
  }
  throw new Error('usage: plumb context [--format gemini-hook|codex-hook|cursor-hook]');
}

/** How often the guard may send Cursor back to work in one conversation. */
const CURSOR_FOLLOWUPS = 3;

/**
 * Exit 2 is the contract: Claude Code treats it as "block, and give the agent
 * this text". Any other outcome — guard off, nothing wrong, an unexpected
 * error — must exit 0, because a hook that fails closed would make an unrelated
 * bug look like a governance decision.
 */
function cmdGuard(paths, config, rest) {
  const which = rest[0];
  const guards = {
    stop: () => stopGuard(paths, config),
    // A teammate marking its own task complete is the same contradiction the
    // Stop guard blocks on, so it shares the implementation rather than
    // reimplementing the judgement.
    'task-completed': () => taskCompletedGuard(paths, config),
    // The two ways work evaporates when a worker stops: an unreleased claim,
    // and a started unit with nothing written down.
    'teammate-idle': () => teammateIdleGuard(paths, config, { agent: flag(rest, '--agent') ?? '' }),
  };
  const forCursor = flag(rest, '--format') === 'cursor-hook';
  if (!guards[which]) throw new Error(`usage: plumb guard <${Object.keys(guards).join('|')}>`);
  let verdict;
  try {
    // The tool is already continuing because this guard said so. Asking again
    // about something the agent could not resolve would trap it in a loop.
    const event = process.stdin.isTTY ? {} : JSON.parse(readStdin() || '{}');
    // Cursor counts follow-ups over the whole conversation, not per stop, so
    // giving up at the first one would switch the guard off for the rest of it.
    if (event?.stop_hook_active === true || event?.loop_count >= CURSOR_FOLLOWUPS) return 0;
  } catch {
    // No readable event is not a reason to skip the check.
  }
  try {
    verdict = guards[which]();
  } catch {
    return 0;
  }
  if (!verdict.block) return 0;
  if (forCursor) {
    out(JSON.stringify({ followup_message: verdict.message }));
    return 0;
  }
  err(verdict.message);
  return 2;
}

async function cmdCheck(paths, config, rest) {
  const { findings, surface } = checkInstall(paths, config);
  const errors = findings.filter((f) => f.level === 'error');
  const warnings = findings.filter((f) => f.level === 'warn');
  const notes = findings.filter((f) => f.level === 'note');

  // A project with nothing to repair reads "OK" even when notes exist. Notes
  // are things nobody can act on, so letting them suppress the one line that
  // says the install is healthy would be the same mistake as counting them.
  if (errors.length === 0 && warnings.length === 0) {
    out(`OK — governance is in force (${surface.coreCount} managed rules, ${surface.projectCount} project rules).`);
  }
  for (const finding of [...errors, ...warnings]) {
    out(`${finding.level === 'error' ? 'FAIL' : 'warn'}  ${finding.what}`);
    out(`      fix: ${finding.fix}`);
  }
  if (errors.length > 0 || warnings.length > 0) {
    out('');
    out(`${errors.length} error(s), ${warnings.length} warning(s).`);
  }
  if (notes.length > 0) {
    out('');
    out(`${notes.length} note(s) — true, and nothing to repair:`);
    for (const finding of notes) {
      out(`note  ${finding.what}`);
      out(`      ${finding.fix}`);
    }
  }

  if (rest.includes('--gates')) {
    if (config.gates.length === 0) {
      out('No gates configured; nothing to run.');
    } else {
      out('');
      out('Gates:');
      const results = await runGates(paths, config);
      for (const result of results) {
        out(`  ${result.ok ? 'pass' : 'FAIL'}  ${result.gate}  (${result.command.join(' ')}, ${result.ms}ms)`);
        if (!result.ok && result.tail) {
          for (const line of result.tail.split('\n')) out(`        ${line}`);
        }
      }
      if (results.some((result) => !result.ok)) return 1;
    }
  }
  return errors.length > 0 ? 1 : 0;
}

function cmdDoctor(paths, config) {
  const report = doctor(paths, config);
  out(`Plumbline doctor — ${report.summary}`);
  out('');
  for (const section of report.sections) {
    out(`${section.title}`);
    for (const line of section.lines) out(`  ${line}`);
    out('');
  }
  return report.ok ? 0 : 1;
}

function cmdStatus(paths, config) {
  const runs = listRuns(paths);
  const stats = runStats(runs);
  out(`${config.projectName} — mode ${config.mode}, watchdog ${config.watchdog}, persistence ${persistenceOf(config).name}`);
  out(
    `Last 7 days: ${stats.runs7d} run(s), $${stats.spendUsd7d} recorded, gate pass rate ${
      stats.gatePassRate === null ? 'n/a' : `${Math.round(stats.gatePassRate * 100)}%`
    }.`,
  );
  out('');
  // Reaping rides on a command someone already runs: claims must expire
  // regularly and Plumbline installs no daemon to do it.
  for (const run of runs) {
    const dropped = reapClaims(run.dir);
    if (dropped.length > 0) out(`  released ${dropped.length} expired claim(s) on ${run.runId}: ${dropped.join(', ')}`);
  }
  if (runs.length === 0) {
    out('No runs yet. Create one:');
    out('  plumb run new my-slug --goal "What finished work looks like"');
    return 0;
  }
  for (const run of runs.slice(0, 12)) {
    const p = run.progress;
    const total = p.done + p.inflight + p.notStarted;
    const progress = total === 0 ? 'not planned yet' : `${p.done}/${total} done`;
    // "$0" for a run nobody metered would imply it was free, so the ledger's
    // own flag decides which of the two things this is.
    const budget = budgetState(run, config);
    out(`  ${run.state.padEnd(8)} ${run.runId}  [${run.mode}]  ${progress}  ${describeBudget(budget)}`);
    out(`           ${run.goal}`);
    // Only M2 states a duration, so only M2 can be reported stale. A mode with
    // no clock is reported as having no clock rather than as fresh.
    if (run.checkpoint?.stale) {
      out(
        `           ⚠ checkpoint is ${run.checkpoint.ageMinutes}m old; ${run.mode} requires ${run.checkpoint.limitMinutes}m` +
          ' — an interruption now loses everything since.',
      );
    }
    const gap = supervisionGap(run, config);
    if (gap) out(`           ⚠ ${gap.what}\n             ${gap.fix}`);
    for (const item of run.attention) {
      // An A0 is context, not a request. Labelling it "awaiting you" is how a
      // queue stops being read.
      const prefix = item.level === 'A0' ? 'note' : 'AWAITING YOU';
      out(`           [${item.level}] ${prefix}: ${item.question}`);
    }
  }
  return 0;
}

function cmdRun(paths, config, rest) {
  const [sub, ...args] = rest;
  if (sub === 'new') {
    const slug = args.find((arg) => !arg.startsWith('--'));
    if (!slug) throw new Error('usage: plumb run new <slug> --goal "..."');
    const created = createRun(paths, {
      slug,
      goal: flag(args, '--goal') ?? '',
      ticket: flag(args, '--ticket') ?? '',
      mode: flag(args, '--mode'),
      ceilings: { ...config.budgets, windDownPct: config.budgets.windDownPct },
    });
    out(`Created run ${created.runId}`);
    out(`  ${relative(paths.root, created.dir)}/checkpoint.md   <- the resume file; keep it current`);
    out('');
    if (created.manifest.mode === 'M2' && config.watchdog !== 'off') {
      out('Unattended run: launch it under the watchdog so a usage-limit cut resumes itself.');
      out(`  plumb watch ${created.runId} -- <your agent command>`);
    } else {
      out('Start work, and update checkpoint.md after every completed unit.');
    }
    return 0;
  }
  if (sub === 'show') {
    const run = findRun(paths, args[0] ?? '');
    out(JSON.stringify(run, null, 2));
    return 0;
  }
  if (sub === 'gate') {
    const run = findRun(paths, args[0] ?? '');
    return runGates(paths, config).then((results) => {
      for (const result of results) {
        appendVerification(run.dir, { gate: result.gate, command: result.command, ok: result.ok });
        appendEvent(run.dir, {
          verb: 'gate',
          actor: 'verifier',
          object: result.gate,
          detail: result.ok ? 'pass' : 'FAIL',
          ms: result.ms,
        });
        out(`  ${result.ok ? 'pass' : 'FAIL'}  ${result.gate}`);
      }
      return results.some((r) => !r.ok) ? 1 : 0;
    });
  }
  if (sub === 'mode') {
    const run = findRun(paths, args[0] ?? '');
    const next = args[1];
    if (!RUN_MODES.includes(next)) {
      out(`${run.runId} is ${describeMode(run.mode)}`);
      out('');
      out(`Change it with: plumb run mode ${run.runId} <${RUN_MODES.join('|')}>`);
      return next === undefined ? 0 : 1;
    }
    if (next === run.mode) {
      out(`${run.runId} is already ${next}.`);
      return 0;
    }
    // A run genuinely changes mode when the owner goes to bed, and the change
    // is worth as much as the modes themselves: it says when the run started
    // being judged by the stricter table. `setRunMode` writes the manifest and
    // the journal; the boundary event belongs to whoever caused it.
    setRunMode(run.dir, next);
    appendEvent(run.dir, { verb: 'handoff', object: `mode ${next}`, detail: `was ${run.mode}` });
    out(`${run.runId}: ${run.mode} -> ${next}`);
    out(describeMode(next));
    return 0;
  }
  if (sub === 'close') {
    const runId = args.find((arg) => !arg.startsWith('--'));
    if (!runId) throw new Error('usage: plumb run close <runId> [--incomplete --reason "..."] [--recorded]');
    return closeRun(paths, config, runId, {
      reason: flag(args, '--reason') ?? '',
      incomplete: args.includes('--incomplete'),
      useRecorded: args.includes('--recorded'),
      runGatesFn: runGates,
    })
      .then((result) => {
        if (!result.closed) {
          out(result.why);
          return 0;
        }
        out(closingReport(result));
    for (const entry of result.retiredAgents ?? []) {
      if (entry.outcome === 'retired') out(`  retired run agent view  ${entry.path}`);
      if (entry.outcome === 'kept') out(`  KEPT (yours)            ${entry.path} — ${entry.why}`);
    }
        out('');
        // Close is the moment the knowledge is freshest, and the moment it is
        // most likely to be lost.
        out('Anything this run learned that a future session would want?');
        out(`  plumb run lesson ${runId} --note "what to remember" --why "what it cost to learn"`);
        return 0;
      })
      .catch((error) => {
        err(error.message);
        return 1;
      });
  }
  if (sub === 'lesson') {
    const run = findRun(paths, args[0] ?? '');
    const text = flag(args, '--note');
    if (!text) throw new Error('usage: plumb run lesson <runId> --note "what to remember"');
    appendLesson(run.dir, { text, why: flag(args, '--why') ?? '' });
    out('Recorded. It is a candidate, not a rule:');
    out(`  promote it from the dashboard to put it in ${HOME_DIR}/project/, or leave it here.`);
    return 0;
  }
  throw new Error('usage: plumb run new|show|mode|gate|close|lesson ...');
}

async function cmdSummary(paths, rest) {
  const since = flag(rest, '--since');
  if (rest.includes('--since') && since === undefined) {
    throw new Error('usage: plumb summary <runId> [--json] [--since "YYYY-MM-DD HH:MM:SS"]');
  }
  const runId = rest.find((arg, index) => !arg.startsWith('--') && rest[index - 1] !== '--since');
  if (!runId) throw new Error('usage: plumb summary <runId> [--json] [--since "YYYY-MM-DD HH:MM:SS"]');
  const summary = await buildSessionSummary(paths, runId, { since: since ?? '' });
  out(rest.includes('--json') ? JSON.stringify(summary, null, 2) : renderSessionSummary(summary));
  return 0;
}

/**
 * Which run does this command act on?
 *
 * An agent should not have to look up a run id to record what it is doing —
 * every step of friction is a step that gets skipped, and a skipped event is
 * exactly the invisibility these commands exist to remove. So an explicit
 * `--run` wins, a single live run is assumed, and genuine ambiguity is an error
 * that lists the candidates rather than a guess.
 */
function resolveRun(paths, requested) {
  if (requested) return findRun(paths, requested);
  const live = listRuns(paths).filter((run) => run.state === 'active' || run.state === 'parked');
  if (live.length === 1) return live[0];
  if (live.length === 0) {
    throw new Error('no unfinished run here — create one with "plumb run new <slug> --goal ..."');
  }
  throw new Error(
    `more than one run is open; name it with --run <runId>: ${live.map((run) => run.runId).join(', ')}`,
  );
}

function resolveTelemetryRun(paths, requested) {
  if (requested) return findRun(paths, requested);
  const runs = listRuns(paths);
  const active = runs.filter((run) => run.state === 'active');
  if (active.length === 1) return active[0];
  if (active.length === 0) {
    throw new Error('no active run here — automatic telemetry is not attached to parked work');
  }
  throw new Error(
    `more than one active run is open; automatic telemetry needs an explicit run association: ${active.map((run) => run.runId).join(', ')}`,
  );
}

/**
 * The staffing plan: who owns which files, and what may therefore run at once.
 *
 * Written incrementally on purpose. Requiring a complete plan before anything
 * starts would mean guessing the shape of work nobody has looked at yet, which
 * is how plans become fiction that everyone quietly ignores.
 */
function cmdPlan(paths, config, rest) {
  const [sub, ...args] = rest;
  const run = resolveRun(paths, flag(rest, '--run'));

  if (sub === 'add') {
    const slug = args.find((arg) => !arg.startsWith('--'));
    const files = (flag(args, '--files') ?? '').split(',').map((f) => f.trim()).filter(Boolean);
    const unit = addUnit(run.dir, {
      slug,
      role: flag(args, '--role'),
      files,
      needs: (flag(args, '--needs') ?? '').split(',').map((n) => n.trim()).filter(Boolean),
      workClass: flag(args, '--class'),
      gate: flag(args, '--gate'),
    });
    syncCheckpoint(run.dir);
    out(`Added ${unit.slug} (${unit.role}, ${unit.workClass}${unit.tier ? ` → ${unit.tier}` : ', no model'})`);
    out(`  owns: ${unit.files.join(' ')}`);
    // Naming the collision at plan time is the entire point: it is free here and
    // expensive once two workers are editing.
    const plan = readPlan(run.dir);
    const clashes = plan.units.filter((other) => other.slug !== unit.slug && unitsOverlap(other, unit));
    if (clashes.length > 0) {
      out('');
      out(`  Overlaps ${clashes.map((c) => c.slug).join(', ')} — these land sequentially, never in parallel.`);
    }
    return 0;
  }

  if (sub === 'check') {
    const { findings, schedule, concurrency } = planCheck(run.dir, run.mode);
    out(`${run.runId} — ${schedule.length} wave(s), run at most ${concurrency.count} at once (${concurrency.limitedBy})`);
    if (findings.length === 0) {
      out('Plan and event log agree.');
      return 0;
    }
    out('');
    for (const finding of findings) {
      out(`  ${finding.kind.padEnd(14)} ${finding.what}`);
      out(`  ${' '.repeat(14)} ${finding.why}`);
    }
    return findings.some((f) => f.kind === 'unschedulable' || f.kind === 'unplanned') ? 1 : 0;
  }

  if (sub === 'sync') {
    const result = syncCheckpoint(run.dir);
    out(
      result.written
        ? `Checkpoint backlog: ${result.generated} from the plan, ${result.preserved} hand-written line(s) kept.`
        : `Nothing to sync: ${result.reason}.`,
    );
    return 0;
  }

  const { units } = readPlan(run.dir);
  if (units.length === 0) {
    out(`${run.runId} has no plan yet.`);
    out('  plumb plan add <unit> --role implementer --files "src/a.js,test/a.test.js"');
    return 0;
  }
  const schedule = waves(units);
  out(`${run.runId} — ${units.length} unit(s), ${schedule.length} wave(s), mode ${run.mode}`);
  const windingDown = run.budget.pct >= (config.budgets?.windDownPct ?? 80);
  schedule.forEach((wave, index) => {
    const limit = recommendedConcurrency(run.mode, wave, { windingDown });
    out('');
    out(
      wave.blocked
        ? `  wave ${index + 1}: UNSCHEDULABLE — dependency cycle or a missing need`
        : `  wave ${index + 1}: up to ${limit.count} at once (${limit.limitedBy})`,
    );
    for (const unit of wave.units) {
      out(`    ${unit.slug.padEnd(24)} ${unit.role.padEnd(18)} ${unit.workClass.padEnd(14)} ${unit.files.join(' ')}`);
    }
  });
  return 0;
}

/**
 * Claims: the edit-time half of what the plan declares.
 *
 * Refusing an overlap here is cheap; discovering it after two workers have both
 * edited the file is not, because the loser's change is simply gone and the
 * gates stay green.
 */
function cmdClaim(paths, rest) {
  const [sub, ...args] = rest;
  const run = resolveRun(paths, flag(rest, '--run'));

  if (sub === 'release') {
    const unit = args.find((arg) => !arg.startsWith('--'));
    if (!unit) throw new Error('usage: plumb claim release <unit>');
    out(releaseClaim(run.dir, unit) ? `Released ${unit}` : `${unit} held no claim`);
    return 0;
  }

  if (sub === 'list' || sub === undefined) {
    const claims = listClaims(run.dir);
    if (claims.length === 0) {
      out(`${run.runId} — nothing claimed.`);
      return 0;
    }
    out(`${run.runId} — ${claims.length} live claim(s):`);
    for (const claim of claims) {
      out(`  ${claim.unit.padEnd(24)} ${claim.agent.padEnd(12)} expires in ${claim.expiresIn}m  ${claim.files.join(' ')}`);
    }
    return 0;
  }

  // `plumb claim <unit>` is the take form, and it has no verb — which reads as
  // an omission to anyone who has just typed `plumb claim release <unit>` or
  // `plumb plan add <unit>`. Dogfooding produced exactly that: `plumb claim
  // take my-unit --files ...` created a live claim called `take` and silently
  // dropped `my-unit`, so the overlap evidence named a unit that did not exist
  // while the real one was unprotected.
  //
  // A second bare word is the tell. There is no valid take form with two, so
  // rather than guessing which one was meant, both are shown back.
  // A flag's value is not a positional. Counting `--files src/x.mjs` as one
  // rejected every valid claim, which is a worse failure than the one being
  // guarded against.
  const positional = rest.filter((arg, index) => !arg.startsWith('--') && !String(rest[index - 1] ?? '').startsWith('--'));
  if (positional.length > 1) {
    throw new Error(
      `plumb claim takes one unit: "${positional[0]}" and "${positional[1]}" cannot both be it.\n`
      + `  to claim:   plumb claim ${positional[1]} --files "a,b"\n`
      + `  to release: plumb claim release ${positional[1]}\n`
      + '  to inspect: plumb claim list\n'
      + 'There is no "claim take" verb — the unit follows the command directly.',
    );
  }

  const unit = sub;
  try {
    const record = takeClaim(run.dir, {
      unit,
      files: (flag(args, '--files') ?? '').split(',').map((f) => f.trim()).filter(Boolean),
      agent: flag(args, '--agent') ?? 'main',
      ttlMinutes: Number(flag(args, '--ttl')) || DEFAULT_TTL_MINUTES,
    });
    out(`${record.unit} claims ${record.files.join(' ')} for ${record.ttlMinutes}m`);
    return 0;
  } catch (error) {
    // A refusal is the feature, so it reads as a decision rather than a crash.
    if (error.conflict) {
      err(error.message);
      return 1;
    }
    throw error;
  }
}

/**
 * Whose changes are in this tree?
 *
 * Answered before a resuming agent writes anything, because the alternative is
 * an agent working it out unaided at 3am and occasionally getting it wrong in
 * the one direction that cannot be undone.
 */
function cmdResume(paths, rest) {
  const [sub] = rest;
  const run = resolveRun(paths, flag(rest, '--run'));

  if (sub === 'record') {
    const record = recordTree(paths.root, run.dir);
    out(record ? `Recorded HEAD ${record.head.slice(0, 8)} and ${Object.keys(record.dirty).length} dirty path(s)` : 'Not a git repository; nothing recorded.');
    return 0;
  }

  const verdict = classifyTree(paths.root, run.dir);
  out(`${run.runId}: ${verdict.state} — ${verdict.reason}`);
  out('');
  out(resumeAdvice(verdict));
  if (verdict.state !== 'foreign') return 0;

  // An A1 rather than a refusal: independent threads keep moving, and the owner
  // gets a question with the paths already named.
  writeAttention(run.dir, {
    level: 'A1',
    question: `${run.runId} resumed onto changes it cannot account for — are these yours?`,
    why: 'Resetting or stashing them could destroy uncommitted work that is not the run\'s. The run will not touch them.',
    recommendation: 'Review the paths below. Commit or move what is yours, then tell the run to continue.',
    alternatives: 'If they are the run\'s own leftovers from an unrecorded exit, say so and they can be folded into the current unit.',
    needed: 'A decision on these paths.',
    parked: 'Any thread that touches them.',
    continuing: 'Every thread that does not.',
  });
  appendEvent(run.dir, { verb: 'attention', object: 'foreign tree', detail: `${verdict.paths.length} path(s)` });
  out('');
  out('Recorded an A1. Nothing was reset, stashed, or checked out.');
  return 2;
}

/**
 * The ledger, written by whoever knows.
 *
 * Parsing an agent's stdout is a best-effort supplement and never the basis of
 * a ceiling: most tools report nothing, and a ceiling that silently does not
 * exist is worse than no ceiling.
 */
function cmdSpend(paths, rest) {
  const run = resolveRun(paths, flag(rest, '--run'));
  const line = appendSpend(run.dir, {
    unit: flag(rest, '--unit'),
    costUsd: flag(rest, '--cost'),
    tokens: flag(rest, '--tokens'),
    ms: flag(rest, '--ms'),
    model: flag(rest, '--model'),
    tier: flag(rest, '--tier'),
    tool: flag(rest, '--tool'),
    skill: flag(rest, '--skill'),
    agent: flag(rest, '--agent'),
    role: flag(rest, '--role'),
    phase: flag(rest, '--phase'),
    outcome: flag(rest, '--outcome'),
  });
  const state = budgetState(findRun(paths, run.runId), readConfig(paths.config));
  out(`Recorded ${line.unit}: ${line.costRecorded ? `$${line.costUsd}` : 'cost not recorded'}${line.tokens ? `, ${line.tokens} tokens` : ''}`);
  out(`  ${describeBudget(state)}`);
  if (state.windingDown) {
    out('');
    out('  Past the wind-down threshold: stop spawning workers and stop starting units.');
    out('  Finish or checkpoint what is in flight so reaching the ceiling is a non-event.');
  }
  return 0;
}

/**
 * Where the money went.
 *
 * "How much" was already answerable and never the useful question. Without the
 * attribution, the routing rule cannot be checked at all: nobody can tell
 * whether mechanical work ran on the strongest model.
 */
function cmdBudget(paths, config, rest) {
  const run = resolveRun(paths, flag(rest, '--run'));
  const report = ledgerReport(readLedger(run.dir));
  const state = budgetState(run, config);

  out(`${run.runId} — ${describeBudget(state)}`);
  if (report.lines === 0) {
    out('');
    out('Nothing in the ledger yet. Record a unit as it finishes:');
    out(`  plumb spend --run ${run.runId} --unit <slug> --cost <usd> --model <id>`);
    return 0;
  }
  out(
    `  ${report.lines} ledger line(s), ${report.recorded} carrying a cost, ` +
      `${report.tokens.toLocaleString('en-US')} tokens`,
  );
  if (report.unattributed > 0) {
    // Say it before the cuts, not after: a reader who sees the tables first
    // will believe they describe the whole run.
    out(`  ${report.unattributed} line(s) name no model or tier, so the cuts below describe only the rest.`);
  }

  const table = (title, rows) => {
    const real = rows.filter((row) => row.name !== 'unattributed' || row.costUsd > 0);
    if (real.length === 0) return;
    out('');
    out(`  by ${title}`);
    for (const row of real) {
      const cost = row.costRecorded ? `$${row.costUsd.toFixed(2)}` : 'not recorded';
      out(`    ${String(row.name).padEnd(22)} ${cost.padStart(14)}  ${String(row.units).padStart(3)} unit(s)  ${row.tokens ? `${Math.round(row.tokens / 1000)}k tokens` : ''}`);
    }
  };
  table('model tier', report.byTier);
  table('model', report.byModel);
  table('role', report.byRole);
  table('phase', report.byPhase);
  return 0;
}

/**
 * Did the run have the shape it promised?
 *
 * Advisory on purpose. These are shapes, a legitimate exception exists, and a
 * check that refuses work would be silenced within a week. It reports; the
 * owner judges.
 */
function cmdOrchestration(paths, rest) {
  const run = resolveRun(paths, flag(rest, '--run'));
  const { findings, orchestrators, agents } = orchestrationCheck(run.dir);
  out(`${run.runId} — ${agents} agent(s), ${orchestrators.length} acting as orchestrator`);
  if (findings.length === 0) {
    out('Orchestration matches what the rules promise.');
    return 0;
  }
  out('');
  for (const finding of findings) {
    out(`  ${finding.kind.padEnd(20)} ${finding.what}`);
    out(`  ${' '.repeat(20)} ${finding.why}`);
  }
  // Non-zero so a pipeline can notice, without ever refusing the work itself.
  return 1;
}

/**
 * Rotation: at a boundary, never mid-unit, always recorded.
 *
 * The most expensive kind is a tier escalation, and it used to leave no trace,
 * so "why did this run cost four times the estimate" had no answer.
 */
function cmdRotate(paths, rest) {
  const [sub, ...args] = rest;
  const run = resolveRun(paths, flag(rest, '--run'));

  if (sub === 'list') {
    const rotations = readRotations(run.dir);
    if (rotations.length === 0) {
      out(`${run.runId} — nothing rotated.`);
      return 0;
    }
    for (const entry of rotations) {
      out(`  ${entry.ts}  ${entry.kind.padEnd(6)} ${entry.from} -> ${entry.to}  (${entry.trigger})${entry.unit ? `  ${entry.unit}${entry.abandoned ? ' [abandoned]' : ''}` : ''}`);
    }
    return 0;
  }

  if (sub === 'audit') {
    const { rotations, findings } = rotationAudit(run.dir);
    out(`${run.runId} — ${rotations.length} rotation(s)`);
    if (findings.length === 0) {
      out('Nothing worth flagging.');
      return 0;
    }
    out('');
    for (const finding of findings) {
      out(`  ${finding.kind.padEnd(26)} ${finding.what}`);
      out(`  ${' '.repeat(26)} ${finding.why}`);
    }
    return 1;
  }

  try {
    const entry = recordRotation(run.dir, {
      kind: flag(rest, '--kind'),
      from: flag(rest, '--from'),
      to: flag(rest, '--to'),
      trigger: flag(rest, '--trigger'),
      unit: flag(rest, '--unit') ?? '',
      abandon: rest.includes('--abandon'),
      actor: flag(rest, '--actor') ?? 'orchestrator',
    });
    out(`Recorded ${entry.kind} rotation ${entry.from} -> ${entry.to} (${entry.trigger})`);
    if (entry.kind === 'model') out('  Also a ledger line, because a tier escalation is where budgets disappear.');
    if (entry.abandoned) out(`  ${entry.unit} recorded as abandoned rather than silently redone.`);
    return 0;
  } catch (error) {
    err(error.message);
    if (/trigger must be/.test(error.message)) {
      out('');
      for (const [name, meaning] of Object.entries(TRIGGERS)) out(`  ${name.padEnd(18)} ${meaning}`);
    }
    if (/kind must be/.test(error.message)) out(`  kinds: ${KINDS.join(' ')}`);
    return 1;
  }
}

/**
 * Owner authority, checkable.
 *
 * A worker that read an approval in an old issue can honestly and wrongly
 * report "the owner approved this". Without this there was no way to tell that
 * claim from a real one — and it is the highest-consequence rule in the whole
 * multi-agent surface.
 */
function cmdAuthority(paths, rest) {
  const [sub, ...args] = rest;

  if (sub === 'answer') {
    const { values } = strictArgs(args, { values: ['--run', '--question', '--answer', '--by', '--via'] });
    const run = resolveRun(paths, values['--run']);
    try {
      const result = answerAttention(run.dir, {
        question: values['--question'],
        answer: values['--answer'],
        by: values['--by'] ?? 'owner',
        via: values['--via'] ?? 'cli',
      });
      out(`Answered: ${result.question}`);
      out(`  ${result.answer}`);
      return 0;
    } catch (error) {
      err(error.message);
      return 1;
    }
  }

  if (sub === 'check') {
    const { values } = strictArgs(args, { values: ['--run', '--claim'] });
    const run = resolveRun(paths, values['--run']);
    const verdict = authorityCheck(run.dir, values['--claim']);
    if (verdict.matched) {
      out(`Authorized: ${verdict.entry.question}`);
      out(`  answered "${verdict.entry.answer}" by ${verdict.entry.by} via ${verdict.entry.via} at ${verdict.entry.at}`);
      return 0;
    }
    err(`NOT authorized — ${verdict.why}`);
    if (verdict.answered?.length) {
      err('Answered entries in this run:');
      for (const entry of verdict.answered) err(`  ${entry.question} — "${entry.answer}"`);
    }
    return 1;
  }

  const run = resolveRun(paths, flag(rest, '--run'));

  const answered = answeredEntries(run.dir);
  if (answered.length === 0) {
    out(`${run.runId} — nothing has been answered, so nothing here carries the owner's authority.`);
    return 0;
  }
  for (const entry of answered) {
    out(`  [${entry.level}] ${entry.question}`);
    out(`      "${entry.answer}" — ${entry.by} via ${entry.via}, ${entry.at}`);
  }
  return 0;
}

/**
 * Routing: is the rule in force, was it followed, and did it save anything?
 *
 * `models` ships empty, so the tiers agent roles declare resolve to nothing and
 * every delegate inherits the session model. The rule is inert in a fresh
 * install, and nothing said so.
 */
function cmdModels(paths, config, rest) {
  const status = tierStatus(config);
  out(`Model tiers — ${status.why}`);
  for (const tier of ['cheap', 'standard', 'strong']) {
    const value = String(config.models?.[tier] ?? '').trim();
    out(`  ${tier.padEnd(10)} ${value || '(unmapped — delegates inherit the session model)'}`);
  }
  for (const problem of validateModels(config)) out(`  warn: ${problem}`);
  if (status.inert) {
    out('');
    out('  Nothing is mapped, so the routing rule in 40-budget.md does not apply to');
    out('  delegates at all. Plumbline never guesses an identifier — a stale one does');
    out('  not degrade, it stops the agent from starting — so this is yours to fill in.');
  }

  let run;
  try {
    run = resolveRun(paths, flag(rest, '--run'));
  } catch {
    return 0;
  }

  const findings = routingAudit(run.dir);
  out('');
  if (findings.length === 0) {
    out(`${run.runId} — nothing ran on the wrong tier.`);
  } else {
    out(`${run.runId} — ${findings.length} routing finding(s):`);
    for (const finding of findings) {
      out(`  ${finding.kind.padEnd(24)} ${finding.what}`);
      out(`  ${' '.repeat(24)} ${finding.why}`);
    }
  }

  const saving = routingSaving(run.dir);
  out('');
  if (!saving.measurable) {
    // A flattering number beats no number only for marketing. Say what is
    // missing instead.
    out(`  Saving: not measurable — ${saving.why}`);
  } else {
    out(
      `  Saving: $${saving.actualUsd.toFixed(2)} spent against $${saving.allStrongUsd.toFixed(2)} ` +
        `if everything had run on the dearest tier used (${saving.savedPct}% saved)`,
    );
    out(`  Computed from this run's own rates across ${saving.tiers.join(', ')} — not a vendor price list.`);
  }
  return findings.length > 0 ? 1 : 0;
}

/**
 * A governed loop, with the five safeties by construction.
 *
 * Anyone following the rule by hand would implement four of them, and the one
 * they would skip is the circuit breaker — which is the one that stops a bad
 * night costing a fortune.
 */
async function cmdLoop(paths, config, rest) {
  const separator = rest.indexOf('--');
  if (separator === -1) throw new Error('usage: plumb loop [--run ID] -- <command...>');
  const run = resolveRun(paths, flag(rest.slice(0, separator), '--run'));
  const persistence = persistenceOf(config);
  out(`${run.runId} — persistence ${persistence.name}: ${persistence.why}`);
  out(`Emit ${PROMISE} twice in a row when the backlog is genuinely finished.`);
  out('');
  const result = await loop(paths, config, run.runId, rest.slice(separator + 1), { runGatesFn: runGates });
  out('');
  out(`Stopped: ${result.stopped} after ${result.iterations} iteration(s)`);
  return result.stopped === 'complete' ? 0 : result.stopped === 'ceiling' ? 2 : 1;
}

/**
 * Worktrees for T3.
 *
 * An unprovisioned worktree is worse than no worktree: it looks ready, and the
 * failures it produces get attributed to the code rather than to the setup that
 * never ran.
 */
function cmdWorktree(paths, config, rest) {
  const [sub, ...args] = rest;

  if (sub === 'list') {
    const trees = listWorktrees(paths.root);
    if (trees.length === 0) {
      out('No unit worktrees.');
      return 0;
    }
    for (const tree of trees) out(`  ${(tree.branch ?? 'detached').padEnd(24)} ${tree.path}`);
    const risk = stashRisk(paths.root);
    if (risk) {
      out('');
      out(`  ⚠ ${risk.what}`);
      out(`    ${risk.fix}`);
    }
    return 0;
  }

  if (sub === 'remove') {
    const unit = args.find((arg) => !arg.startsWith('--'));
    if (!unit) throw new Error('usage: plumb worktree remove <unit> [--force]');
    const result = removeWorktree(paths, config, unit, { force: args.includes('--force') });
    if (!result.removed) {
      err(result.why);
      return 1;
    }
    out(`Removed ${unit}`);
    return 0;
  }

  if (sub !== 'new') throw new Error('usage: plumb worktree new <unit> | list | remove <unit>');
  const unit = args.find((arg) => !arg.startsWith('--'));
  if (!unit) throw new Error('usage: plumb worktree new <unit>');
  const run = resolveRun(paths, flag(rest, '--run'));
  const existing = listWorktrees(paths.root).length;
  const created = createWorktree(paths, config, run.dir, unit, { index: existing });
  out(`${created.unit} -> ${created.path} (${created.branch})`);
  out(`  copied      ${created.copied.length ? created.copied.join(' ') : 'nothing (no .env to copy)'}`);
  out(`  varied      ${created.env.length ? created.env.join(' ') : 'nothing declared under worktrees.vary'}`);
  out(`  setup       ${created.setup}`);
  if (String(created.setup).startsWith('failed')) {
    out('');
    out('  Setup failed. Fix that before blaming the code — an unprovisioned worktree');
    out('  fails in ways that look exactly like code faults.');
    return 1;
  }
  return 0;
}

/**
 * The merge queue: how parallel units become one branch.
 *
 * Without it, what happens instead is whatever the orchestrator improvises at
 * 4am, and the failure modes are the expensive ones.
 */
async function cmdQueue(paths, config, rest) {
  const [sub, ...args] = rest;
  const run = resolveRun(paths, flag(rest, '--run'));

  if (sub === 'add') {
    const unit = args.find((arg) => !arg.startsWith('--'));
    const entry = queueAdd(run.dir, unit, { branch: flag(args, '--branch') });
    out(`Queued ${entry.unit} (${entry.branch})`);
    return 0;
  }

  if (sub === 'status' || sub === undefined) {
    const waiting = pending(run.dir);
    const history = readQueue(run.dir);
    out(`${run.runId} — ${waiting.length} waiting, ${history.filter((e) => e.event === 'landed').length} landed, ${history.filter((e) => e.event === 'evicted').length} evicted`);
    for (const entry of waiting) out(`  waiting   ${entry.unit.padEnd(24)} ${entry.branch}`);
    for (const entry of history.filter((e) => e.event === 'evicted').slice(-5)) {
      out(`  evicted   ${entry.unit.padEnd(24)} ${entry.reason}${entry.paths?.length ? ` — ${entry.paths.join(' ')}` : ''}`);
    }
    return 0;
  }

  if (sub !== 'run') throw new Error('usage: plumb queue add <unit> | run | status');
  const results = await queueRun(paths, config, run.dir, {
    integration: flag(args, '--integration') ?? 'main',
    runGatesFn: runGates,
  });
  if (results.length === 0) {
    out('Nothing queued.');
    return 0;
  }
  for (const result of results) {
    out(`  ${result.outcome.padEnd(10)} ${result.unit}${result.why ? ` — ${result.why}` : ''}`);
    if (result.stormed) out(`  ${' '.repeat(10)} evicted ${evictionCount(run.dir, result.unit)} times; A1 raised`);
  }
  return results.some((result) => result.outcome === 'evicted') ? 1 : 0;
}

/**
 * The fourth catalog class: a role that exists for one assignment.
 *
 * Deliberately not a general "create an agent" command. It refuses a name the
 * built-in or owner catalog already claims, and it refuses to write anything
 * at all without the evidence that those catalogs were insufficient — because
 * an orchestrator that can mint a specialist for free will mint one instead of
 * reading what it already has.
 */
function cmdAgent(paths, config, rest) {
  const sub = rest.find((arg) => !arg.startsWith('--'));
  const run = resolveRun(paths, flag(rest, '--run'));
  if (sub === 'list') {
    // The whole catalog, in D13's four classes, with the shadowed entries kept
    // visible: a role silently losing to another of the same name is the
    // failure an owner has no way to notice.
    const { entries, selected } = agentCatalog(paths.root, config, run.dir);
    const chosen = new Set(selected.map((entry) => entry.path));
    out(`${run.runId} — ${selected.length} role(s) the orchestrator can choose from:`);
    for (const entry of entries) {
      const marker = chosen.has(entry.path) ? ' ' : '·';
      const origin = entry.host ? `${entry.class} · ${entry.host} · ${entry.origin}` : `${entry.class} · ${entry.origin}`;
      out(`  ${marker} ${entry.name.padEnd(20)} ${origin.padEnd(38)} ${entry.path}`);
    }
    const shadowed = entries.length - selected.length;
    if (shadowed > 0) out(`\n  · ${shadowed} entr(y|ies) shadowed by a higher-precedence role of the same name.`);
    // Only what is provable is claimed. A run-agent view carries a provenance
    // marker and an untransformed install still matches its source byte for
    // byte; an install whose frontmatter was rewritten for the host does not,
    // and guessing from the filename would be the overclaim this whole command
    // exists to avoid.
    const generated = entries.filter((entry) => entry.generated);
    if (generated.length > 0) {
      out(`  ${generated.length} host file(s) are provably Plumbline's own generated views.`);
    }
    const managed = new Set(entries.filter((entry) => entry.class !== 'host-available').map((entry) => entry.name));
    const sameName = entries.filter((entry) => entry.class === 'host-available' && !entry.generated && managed.has(entry.name));
    if (sameName.length > 0) {
      out(`  ${sameName.length} more share a name with a role Plumbline manages — most likely its installed views,`);
      out('  but they carry no provenance, so that is not claimed here.');
    }
    return 0;
  }
  if (sub !== 'new') throw new Error('usage: plumb agent new <name> --why "..." | plumb agent list');
  const name = rest.filter((arg) => !arg.startsWith('--'))[1];
  const result = createRunAgent(paths.root, run.dir, run.runId, {
    name,
    why: flag(rest, '--why'),
    description: flag(rest, '--description'),
    tools: flag(rest, '--tools'),
    model: flag(rest, '--model'),
    config,
  });
  const line = appendEvent(run.dir, {
    verb: 'spawn',
    actor: 'orchestrator',
    object: `run-agent ${result.name}`,
    detail: 'run-scoped specialist created against recorded catalog evidence',
  });
  appendJournal(run.dir, `run-scoped agent ${result.name} created: ${flag(rest, '--why')}`);
  for (const action of result.actions) out(`  ${action.action.padEnd(48)} ${action.item}`);
  out('');
  out(`${result.name} exists for ${run.runId} only. ${signatureFor(line) ?? ''}`);
  out('It retires when the run closes, and only if nobody edited it. Promotion into');
  out('.plumbline/agents/ is your explicit action, never the agent\'s.');
  return 0;
}

function cmdEvent(paths, config, rest) {
  const verb = rest.find((arg) => !arg.startsWith('--'));
  if (!verb) throw new Error(`usage: plumb event <verb>   (verbs: ${VERBS.join(' ')})`);
  if (verb === 'ingest') return cmdEventIngest(paths, config, rest);
  const run = resolveRun(paths, flag(rest, '--run'));
  const line = appendEvent(run.dir, {
    verb,
    actor: flag(rest, '--actor'),
    agentId: flag(rest, '--agent'),
    parent: flag(rest, '--parent'),
    object: flag(rest, '--object'),
    detail: flag(rest, '--detail'),
    tokens: flag(rest, '--tokens'),
    costUsd: flag(rest, '--cost'),
    ms: flag(rest, '--ms'),
    tool: flag(rest, '--tool'),
    model: flag(rest, '--model'),
    skill: flag(rest, '--skill'),
    // `--observed` is how a caller says "Plumbline did not do this, it only
    // saw it". The default is `caused`, because every internal writer of this
    // log is a Plumbline code path that did the thing it is recording.
    source: rest.includes('--observed') ? 'observed' : flag(rest, '--source'),
  });
  const mark = signatureFor(line, { verb: true });
  out(`${run.runId}  ${line.verb}  ${line.actor}${line.object ? `  ${line.object}` : ''}${mark ? `  ${mark}` : ''}`);
  return 0;
}

function cmdEventIngest(paths, config, rest) {
  const bestEffort = rest.includes('--best-effort');
  try {
    // The installed hook may remain in an owner-preserved settings file after
    // the switch changes. The current config still makes it inert immediately.
    if (bestEffort && (!config.tools.claude || config.telemetry.claude !== 'on')) return 0;
    const format = flag(rest, '--format');
    const source = flag(rest, '--from');
    const stdin = rest.includes('--stdin');
    if (!format) {
      throw new Error(`usage: plumb event ingest (--from <path> | --stdin) --format <${TOOL_TELEMETRY_FORMATS.join('|')}>`);
    }
    if (Boolean(source) === stdin) throw new Error('choose exactly one telemetry source: --from <path> or --stdin');
    let run;
    try {
      run = bestEffort
        ? resolveTelemetryRun(paths, flag(rest, '--run'))
        : resolveRun(paths, flag(rest, '--run'));
    } catch (error) {
      if (bestEffort && /more than one active run/.test(error.message)) {
        err(`plumb: telemetry skipped (${error.message})`);
        return 0;
      }
      throw error;
    }
    const text = source ? readTelemetrySource(source) : readStdinBounded(MAX_TELEMETRY_INPUT_BYTES);
    const result = ingestToolTelemetry(run.dir, { format, text });
    if (!bestEffort) {
      out(
        `${run.runId}  telemetry  ${result.accepted} accepted, ${result.rejected} rejected, `
        + `${result.aggregates} aggregate(s)`,
      );
    }
    return 0;
  } catch (error) {
    if (bestEffort) return 0;
    throw error;
  }
}

function readStdinBounded(maxBytes) {
  const chunks = [];
  let total = 0;
  for (;;) {
    const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, maxBytes + 1 - total));
    const count = readSync(0, buffer, 0, buffer.length, null);
    if (count === 0) break;
    total += count;
    if (total > maxBytes) throw new Error(`telemetry input exceeds ${maxBytes} bytes`);
    chunks.push(buffer.subarray(0, count));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function cmdFinding(paths, rest) {
  const run = resolveRun(paths, flag(rest, '--run'));
  const role = flag(rest, '--role');
  const unit = flag(rest, '--unit');
  if (!role || !unit) throw new Error('usage: plumb finding --role <role> --unit <unit> [--file <path>]');
  const file = flag(rest, '--file');
  const body = file ? readFileSync(file, 'utf8') : readStdin();
  if (!body.trim()) {
    throw new Error('nothing to record — pass --file, or pipe the finding in on stdin');
  }
  const written = writeFinding(run.dir, { role, unit, body });
  out(`Recorded ${relative(paths.root, written.file)}`);
  out('It is on disk now, so returning it is insurance rather than the only copy.');
  return 0;
}

function cmdDecide(paths, rest) {
  const run = resolveRun(paths, flag(rest, '--run'));
  const decision = appendDecision(run.dir, {
    question: flag(rest, '--question'),
    choice: flag(rest, '--choice'),
    reason: flag(rest, '--reason'),
    evidence: flag(rest, '--evidence'),
    options: flag(rest, '--options'),
    capability: flag(rest, '--capability'),
    confidence: flag(rest, '--confidence'),
    reversibility: flag(rest, '--reversibility'),
    actor: flag(rest, '--actor'),
    costUsd: flag(rest, '--cost'),
    tokens: flag(rest, '--tokens'),
  });
  out(`Recorded in ${run.runId}: ${decision.choice}`);
  if (decision.confidence === 'low' && ['expensive', 'irreversible'].includes(decision.reversibility)) {
    out('');
    out('Low confidence on something expensive to undo. That pairing is an owner');
    out('decision, not yours — raise an A1 as well, and say what you already did.');
  }
  return 0;
}

/**
 * The observatory, in the terminal.
 *
 * Rendered from the event log rather than from anything live, so it costs a
 * file read, works after the agents are gone, and cannot disagree with the
 * dashboard — both fold the same events through the same function.
 */
function cmdHud(paths, config, rest) {
  if (rest.includes('--watch')) return watchHud(paths, config, rest.filter((arg) => arg !== '--watch'));

  const runs = openRuns(listRuns(paths));
  if (rest.includes('--line')) {
    out(statusLine(runs, config, { width: widthFlag(rest) ?? terminalWidth() }));
    return 0;
  }
  if (runs.length === 0) {
    out(`⚖ ${config.projectName} — no unfinished run.`);
    return 0;
  }

  for (const run of runs) {
    const p = run.progress;
    const agents = liveAgents(run.dir);
    const live = agents.filter((agent) => !agent.finished);
    out(`⚖ ${run.runId} — ${live.length} active, ${p.done}/${p.done + p.inflight + p.notStarted} done`);
    out(`   ${run.goal}`);
    if (agents.length === 0) {
      out('   no agent activity recorded yet (agents emit it with "plumb event")');
    }
    for (const agent of agents) {
      const cost = agent.costRecorded ? `$${agent.costUsd.toFixed(2)}` : 'cost n/r';
      out(
        `   ${HEALTH_ICON[agent.health]} [${agent.agentId}] ${agent.actor.padEnd(18)}` +
          ` ${String(Math.round(agent.elapsedMs / 1000)).padStart(4)}s` +
          ` events:${String(agent.events).padStart(3)}` +
          ` tokens:${agent.tokens ? `${Math.round(agent.tokens / 1000)}k` : '  -'}` +
          ` ${cost}` +
          `  ${agent.verb}${agent.object ? ` ${agent.object}` : ''}` +
          // Once, on the row that is the container — never on every update.
          // An agent read out of the host's own telemetry stays unmarked, which
          // is the whole point: a mark that appears on everything says nothing.
          `${agent.signature ? `  ${agent.signature}` : ''}`,
      );
      if (agent.bottleneck) {
        out(`      └─ bottleneck: ${agent.bottleneck.tool} (${agent.bottleneck.avgMs}ms avg)`);
      }
      if (agent.health === 'critical') {
        out(`      └─ silent for ${Math.round(agent.sinceMs / 60000)}m — nothing will announce this`);
      }
    }
    for (const entry of run.attention.filter((item) => item.level !== 'A0')) {
      out(`   ⚠ [${entry.level}] ${entry.question}`);
    }
  }
  return 0;
}

/** Refresh the HUD when its run files change, until the terminal asks it to stop. */
function watchHud(paths, config, rest) {
  return new Promise((resolve, reject) => {
    let timer = null;
    let closed = false;
    let watcher = null;
    const draw = () => {
      if (process.stdout.isTTY) process.stdout.write('\u001b[2J\u001b[H');
      cmdHud(paths, config, rest);
    };
    const finish = (error = null) => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      watcher?.close();
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
      if (error) reject(error);
      else resolve(0);
    };
    const onSignal = () => finish();
    watcher = watchRunFiles(paths, () => {
      clearTimeout(timer);
      timer = setTimeout(() => runHudDraw(draw, finish), 50);
    });
    watcher.once('error', finish);
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    runHudDraw(draw, finish);
  });
}

/** Keep a failed HUD render on the same controlled teardown path as watcher errors. */
export function runHudDraw(draw, finish) {
  try {
    draw();
    return true;
  } catch (error) {
    finish(error);
    return false;
  }
}

/** Watch run changes portably: polling on Windows, per-directory events elsewhere. */
export function watchRunFiles(paths, onChange, {
  watch = watchFiles,
  platform = process.platform,
  schedule = setInterval,
  cancel = clearInterval,
} = {}) {
  const aggregate = new EventEmitter();
  aggregate.on('error', () => {});
  if (platform === 'win32') {
    let closed = false;
    const timer = schedule(() => {
      if (closed) return;
      try {
        onChange();
      } catch (error) {
        aggregate.emit('error', error);
      }
    }, 250);
    aggregate.close = () => {
      if (closed) return;
      closed = true;
      cancel(timer);
    };
    return aggregate;
  }

  const watchers = new Map();
  let closed = false;

  const add = (dir, root = false) => {
    if (closed || watchers.has(dir)) return;
    let watcher;
    try {
      watcher = watch(dir, {}, () => {
        if (root) {
          try {
            reconcile();
          } catch (error) {
            aggregate.emit('error', error);
            return;
          }
        }
        onChange();
      });
    } catch (error) {
      if (!root && error?.code === 'ENOENT') return;
      throw error;
    }
    watcher.once('error', (error) => aggregate.emit('error', error));
    watchers.set(dir, watcher);
  };
  const reconcile = () => {
    if (!existsSync(paths.runs)) return;
    const current = new Set();
    for (const entry of readdirSync(paths.runs, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = join(paths.runs, entry.name);
      current.add(dir);
      add(dir);
    }
    for (const [dir, watcher] of watchers) {
      if (dir === paths.runs || current.has(dir)) continue;
      watcher.close();
      watchers.delete(dir);
    }
  };
  const closeAll = () => {
    if (closed) return;
    closed = true;
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
  };

  try {
    add(paths.runs, true);
    reconcile();
  } catch (error) {
    closeAll();
    throw error;
  }
  aggregate.close = closeAll;
  return aggregate;
}

/**
 * The status line, as a tool's status-line hook calls it.
 *
 * Distinct from `hud --line` in one way that matters: the tool hands it a JSON
 * payload on stdin describing the session it is drawing for, and the line is
 * better for naming the model. Everything else is the same composer, so the two
 * surfaces cannot drift.
 */
function cmdStatusLine(paths, config, rest) {
  const runs = listRuns(paths);
  const width = widthFlag(rest) ?? terminalWidth();
  out(statusLine(runs, config, { tool: toolContext(readStdin()), width }));
  return 0;
}

/**
 * Put something in front of the owner.
 *
 * One command rather than a file format to remember: agents that were asked to
 * hand-write `ATTENTION.md` wrote a line in the checkpoint instead, and nobody
 * ever saw it.
 */
function cmdAsk(paths, rest) {
  const { words, values, switches } = strictArgs(rest, {
    values: ['--why', '--needed', '--recommend', '--alternatives', '--parked', '--continuing', '--run'],
    switches: ['--stop'],
    words: 1,
  });
  const question = words[0];
  const needed = values['--needed'];
  const why = values['--why'];
  if (!question || !needed || !why) {
    throw new Error('usage: plumb ask "question" --why "what it affects" --needed "what the owner must do" [--recommend "..."] [--stop]');
  }
  const requested = values['--run'];
  const runs = listRuns(paths);
  // What is left for the owner often turns up as a run closes, so with nothing
  // open the latest run carries it.
  const unfinished = runs.filter((entry) => entry.state !== 'complete');
  const moving = unfinished.filter((entry) => entry.state === 'active' || entry.state === 'parked');
  const candidates = [moving, unfinished, runs.slice(0, 1)].find((list) => list.length > 0) ?? [];
  if (!requested && candidates.length > 1) {
    throw new Error(`more than one run is open; name it with --run <runId>: ${candidates.map((entry) => entry.runId).join(', ')}`);
  }
  const run = !requested && candidates.length === 1 ? candidates[0] : resolveRun(paths, requested);
  const level = switches.has('--stop') ? 'A2' : 'A1';
  const asked = {
    question,
    why,
    needed,
    recommendation: values['--recommend'] ?? '',
    alternatives: values['--alternatives'] ?? '',
  };
  const idOf = (entry) => shortId(inboxId(projectHome(paths.root), run.runId, entry.entryId));
  // Asking again changes nothing, unless it now has to stop the run. It is only
  // "again" when all of it is the same: "Publish?" for staging and "Publish?"
  // for production are two decisions, and one yes must not cover both.
  const same = run.attention.find((entry) => entry.level >= level && decisionKey(entry) === decisionKey(asked));
  if (same) {
    out(`Already waiting on the owner (${idOf(same)}): ${same.question}`);
    return 0;
  }
  const { notified } = writeAttention(run.dir, {
    level,
    ...asked,
    parked: level === 'A2' ? 'This run.' : values['--parked'] ?? '',
    continuing: level === 'A2' ? 'Nothing in this run.' : values['--continuing'] ?? 'Everything else.',
  });
  appendEvent(run.dir, { verb: 'attention', object: level, detail: question });
  const entry = findRun(paths, run.runId).attention.findLast((item) => decisionKey(item) === decisionKey(asked));
  out(`In the owner's inbox as ${idOf(entry)}${notified ? ', and a notification was shown' : ' (no notification was shown)'}. Run: ${run.runId}`);
  out('Say it in your reply too, under "Waiting on you".');
  if (level === 'A2') out('This run is stopped. Do nothing further in it until the owner answers.');
  return 0;
}

function cmdInbox(root, rest) {
  const onlyHere = strictArgs(rest, { switches: ['--project'] }).switches.has('--project');
  const items = withoutRepeats(waitingItems(root, { onlyHere }));
  out(items.length === 0 ? 'Nothing is waiting on you.' : `${items.length} waiting on you:`);
  for (const item of items) {
    out('');
    out(`  ${item.id}  ${item.project}${item.level === 'A2' ? '  STOPPED until you answer' : ''}`);
    out(`    ${item.question}`);
    if (item.why) out(`    Why: ${item.why}`);
    if (item.recommendation) out(`    Suggested: ${item.recommendation}`);
    if (item.needed) out(`    Needed from you: ${item.needed}`);
  }
  if (items.length > 0) {
    out('');
    out('Answer with: plumb answer <id> "your answer"   or just tell the agent in chat.');
  }
  const notes = looseNotes(root, { onlyHere });
  if (notes.length > 0) {
    out('');
    out('Notes in recent checkpoints that may be for you (found by wording, so some may be old):');
    for (const note of notes.slice(0, 12)) out(`  ${note.project} / ${note.runId}: ${note.text}`);
    if (notes.length > 12) out(`  ... and ${notes.length - 12} more`);
  }
  return 0;
}

function cmdAnswer(root, rest) {
  const { words, values } = strictArgs(rest, { values: ['--answer', '--via'], words: Infinity });
  const [id, ...spoken] = words;
  const item = findWaiting(root, id);
  if (values['--answer'] !== undefined) spoken.unshift(values['--answer']);
  // Without quotes only the first word would be recorded, which can turn "Yes
  // but only on staging" into "Yes".
  if (spoken.length > 1) throw new Error(`nothing was recorded: put the whole answer in quotes, as in plumb answer ${item.id} "${spoken.join(' ')}"`);
  const [answer] = spoken;
  const via = values['--via'] ?? 'cli';
  // Every copy: a run in another worktree, or the same decision raised again
  // more urgently, stays stopped until its own file holds the answer.
  for (const { dir, entryId, rawQuestion } of item.copies) answerAttention(dir, { entryId, question: rawQuestion, answer, via });
  for (const dir of new Set(item.copies.map((copy) => copy.dir))) appendJournal(dir, `owner answered: ${item.question} — ${answer}`);
  out(`Answered in ${item.project}: ${item.question}`);
  out('The agent reads it the next time it works on that run.');
  return 0;
}

function widthFlag(rest) {
  const index = rest.indexOf('--width');
  if (index === -1) return null;
  const value = Number(rest[index + 1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * A status line is drawn into a terminal we cannot measure: the hook's stdout is
 * a pipe, so `process.stdout.columns` is undefined exactly when it is needed.
 * Claude Code passes the width in COLUMNS; the documented floor is the fallback.
 */
function terminalWidth() {
  if (process.stdout.columns > 0) return process.stdout.columns;
  const passed = Number(process.env.COLUMNS);
  return Number.isInteger(passed) && passed > 0 ? passed : DEFAULT_WIDTH;
}

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

async function cmdWatch(paths, config, rest) {
  const separator = rest.indexOf('--');
  if (separator === -1) {
    throw new Error('usage: plumb watch <runId> -- <agent command...>');
  }
  const runId = rest.slice(0, separator).find((arg) => !arg.startsWith('--'));
  if (!runId) throw new Error('name the run to resume: plumb watch <runId> -- <agent command...>');
  const start = rest.slice(0, separator).includes('--service') ? watchAsService : watch;
  return start(paths, config, runId, rest.slice(separator + 1), {
    takeoverLock: rest.slice(0, separator).includes('--takeover'),
    // The agent's stream mirrors to this terminal by default; --quiet keeps
    // only the supervisor lines. A service unit passes --service instead.
    mirror: !rest.slice(0, separator).includes('--quiet'),
  });
}

function cmdService(paths, config, rest) {
  const [sub, ...args] = rest;
  if (sub === 'install') {
    const separator = args.indexOf('--');
    if (separator === -1) {
      throw new Error('usage: plumb service install <runId> -- <agent command...>');
    }
    const runId = args.slice(0, separator).find((arg) => !arg.startsWith('--'));
    if (!runId) throw new Error('name the run: plumb service install <runId> -- <cmd>');
    const command = args.slice(separator + 1);
    const dryRun = args.includes('--dry-run');
    const result = installService(paths, config, runId, command, { dryRun });
    if (dryRun) {
      out(`Would write ${result.file}:`);
      out('');
      out(result.body);
      return 0;
    }
    out(`Installed ${result.kind} service ${result.label}`);
    out(`  unit: ${result.file}`);
    out(`  logs: ${paths.runs}/${runId}/watchdog.log, and service.log if it cannot start`);
    out('');
    out('The supervisor now starts at login and restarts if it crashes. When it stops for you,');
    out('it stays stopped: answer it, then run this command again.');
    out(`Stop it with: plumb service uninstall ${runId}`);
    return 0;
  }
  if (sub === 'uninstall') {
    const runId = args.find((arg) => !arg.startsWith('--'));
    if (!runId) throw new Error('usage: plumb service uninstall <runId>');
    const result = uninstallService(config, runId);
    out(result.removed ? `Removed ${result.label} (${result.file})` : `No service installed for ${runId}`);
    return 0;
  }
  if (sub === 'list' || sub === undefined) {
    const { kind, services } = listServices(config);
    if (!kind) {
      out(`No supported service manager on this platform. Use "plumb watch" in a terminal.`);
      return 0;
    }
    if (services.length === 0) {
      out(`No Plumbline services installed (${kind}).`);
      out('Install one so a long run survives a reboot:');
      out('  plumb service install <runId> -- <agent command>');
      return 0;
    }
    out(`Plumbline services (${kind}):`);
    for (const service of services) {
      out(`  ${service.thisProject ? '*' : ' '} ${service.label}`);
    }
    if (services.some((s) => !s.thisProject)) out('\n(* = this project)');
    return 0;
  }
  throw new Error('usage: plumb service install|list|uninstall');
}

async function cmdDash(paths, config, rest) {
  if (!existsSync(paths.config)) {
    throw new Error('no governance installed here yet — run "plumb init" first');
  }
  const port = Number(flag(rest, '--port') ?? config.dashboard.port);
  const scope = rest.includes('--project') ? 'project' : 'all';
  const server = await startDashboard(paths, config, { port, scope });
  out(`Plumbline dashboard: ${server.url}`);
  out(
    scope === 'project'
      ? `Scoped to ${config.projectName} only.`
      : 'Showing every registered project. Use --project for this one alone.',
  );
  out('Loopback only. Edits land on disk; gate commands stay file-only. Ctrl+C to stop.');
  await new Promise((resolve) => {
    process.on('SIGINT', () => {
      server.close();
      resolve();
    });
    process.on('SIGTERM', () => {
      server.close();
      resolve();
    });
  });
  return 0;
}

function cmdUpdate(root, rest) {
  if (rest.includes('--check')) {
    const status = updateStatus();
    if (status.kind !== 'clone') {
      out(status.message);
      return 0;
    }
    if (!status.fetched) out('Could not reach the remote; comparing against what was last fetched.');
    out(
      status.behind === 0
        ? `Up to date (${status.branch}${status.ahead ? `, ${status.ahead} local commit(s) ahead` : ''}).`
        : `${status.behind} update(s) available on ${status.branch}. Run "plumb update" to apply.`,
    );
    if (status.dirty) out('The clone has uncommitted changes; "plumb update" will refuse until they are handled.');
    return 0;
  }

  const result = selfUpdate();
  if (result.kind !== 'clone') {
    out(result.message);
    return 0;
  }
  const all = rest.includes('--all');
  if (result.refused) {
    // Failing to pull is not a reason to leave every project on old rules:
    // refreshing propagates what is already in the clone, which is a separate
    // and still-useful act.
    if (!all) {
      err(`Not updating: ${result.refused}`);
      return 1;
    }
    out(`Could not pull: ${result.refused}`);
    out('Refreshing registered projects with the rules already in the clone.');
  }
  if (result.refused) {
    // already reported above
  } else if (result.alreadyCurrent) {
    out(`Plumbline is already current (${result.branch}).`);
  } else {
    out(`Plumbline ${result.before} -> ${result.after} (${result.behind} commit(s), ${result.branch})`);
  }

  if (all) {
    const { projects } = listProjects();
    const usable = projects.filter((entry) => !entry.missing && entry.installed);
    const skipped = projects.filter((entry) => entry.missing || !entry.installed);
    out('');
    if (usable.length === 0) {
      out('No registered projects to refresh.');
      return 0;
    }
    let failed = 0;
    for (const entry of usable) {
      try {
        const refreshed = upgrade(entry.path);
        const changes = refreshed.actions.filter((a) => a.action !== 'unchanged').length;
        out(`  ${changes === 0 ? 'current' : `${changes} change(s)`.padEnd(12)}  ${entry.path}`);
      } catch (error) {
        failed += 1;
        out(`  FAILED        ${entry.path} — ${error.message}`);
      }
    }
    for (const entry of skipped) {
      out(`  skipped       ${entry.path} (${entry.missing ? 'directory gone' : 'no longer installed'})`);
    }
    if (skipped.length > 0) out('\nClear stale entries with "plumb projects prune".');
    return failed > 0 ? 1 : 0;
  }

  // Pulling code and rewriting a project's rules are different acts, so the
  // second only happens where governance is actually installed.
  if (!existsSync(projectPaths(root).config)) {
    out('');
    out('No governance installed here, so nothing else to refresh.');
    out('Run "plumb init" in a project to install it.');
    return 0;
  }
  out('');
  return cmdUpgrade(root);
}

function cmdProjects(rest) {
  const [sub, ...args] = rest;
  if (sub === 'prune') {
    const dropped = pruneProjects();
    out(dropped.length === 0 ? 'Nothing to prune.' : `Removed ${dropped.length} stale entr(ies):`);
    for (const entry of dropped) {
      out(`  ${entry.path}  (${entry.missing ? 'directory gone' : 'no longer installed'})`);
    }
    return 0;
  }
  if (sub === 'forget') {
    const target = args.find((arg) => !arg.startsWith('--'));
    if (!target) throw new Error('usage: plumb projects forget <path>');
    out(forgetProject(target) ? `Forgot ${target}` : `${target} was not registered`);
    return 0;
  }

  const { projects, corrupt } = listProjects();
  if (corrupt) out(`Warning: ${registryPath()} could not be parsed; treating it as empty.`);
  if (projects.length === 0) {
    out('No projects registered yet. "plumb init" records each one it installs into.');
    return 0;
  }
  out(`${projects.length} project(s) — ${registryPath()}`);
  out('');
  for (const entry of projects) {
    const state = entry.missing ? 'MISSING' : entry.installed ? 'ok' : 'not installed';
    out(`  ${state.padEnd(14)} ${entry.path}`);
    out(`  ${' '.repeat(14)} ${entry.name ?? 'unnamed'}, last installed ${entry.lastInstalled ?? 'unknown'} (v${entry.version ?? '?'})`);
  }
  if (projects.some((entry) => entry.missing || !entry.installed)) {
    out('');
    out('Some entries are stale. Clear them with "plumb projects prune".');
  }
  return 0;
}

function cmdUpgrade(root, rest = []) {
  if (rest.includes('--dry-run')) {
    if (!existsSync(projectPaths(root).config)) throw new Error('nothing to upgrade here — run "plumb init" first');
    const planned = planInstall(root).actions.filter((entry) => !['unchanged', 'reuse', 'kept (yours)'].includes(entry.action));
    out(`Plumbline ${packageVersion()} would refresh ${root}`);
    out('');
    for (const entry of planned) out(`  ${entry.action.padEnd(18)} ${entry.item}`);
    if (planned.length === 0) out('  already current');
    out('');
    out('Nothing was written. Run "plumb upgrade" to apply.');
    return 0;
  }
  const result = upgrade(root);
  out(`Plumbline ${result.from} -> ${result.to}`);
  out('');
  const changes = result.actions.filter((entry) => entry.action !== 'unchanged');
  if (changes.length === 0) {
    out('  already current; nothing changed');
  } else {
    for (const entry of changes) out(`  ${entry.action.padEnd(18)} ${entry.item}`);
  }
  out('');
  out(`Your ${HOME_DIR}/project/ rules and plumbline.config.json were not touched.`);
  out('Run "plumb check" to confirm the surface is intact.');
  return 0;
}

/**
 * Arguments that carry somebody's words, read without dropping any.
 *
 * `flag` ignores what it doesn't know. That is harmless for a width, but here
 * it turned `Yes --staging-only` into "Yes" and `--answer Never publish` into
 * "publish". Anything not understood is refused, so nothing is recorded.
 */
function strictArgs(args, { values: valued = [], switches: known = [], words: limit = 0 } = {}) {
  const values = {};
  const switches = new Set();
  const words = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (known.includes(arg)) switches.add(arg);
    else if (valued.includes(arg)) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`nothing was recorded: ${arg} needs a value`);
      if (arg in values) throw new Error(`nothing was recorded: ${arg} was given twice`);
      values[arg] = value;
      i += 1;
    } else if (arg.startsWith('--')) throw new Error(`nothing was recorded: unknown option ${arg}. Put text that belongs together in quotes.`);
    else words.push(arg);
  }
  if (words.length > limit) {
    throw new Error(`nothing was recorded: "${words[limit]}" stands on its own. Put text that belongs together in quotes.`);
  }
  return { values, switches, words };
}

function flag(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  return value && !value.startsWith('--') ? value : undefined;
}

function out(line) {
  process.stdout.write(`${line}\n`);
}

function err(line) {
  process.stderr.write(`${line}\n`);
}
