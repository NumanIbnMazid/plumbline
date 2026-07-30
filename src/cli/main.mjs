import { existsSync } from 'node:fs';
import { relative } from 'node:path';
import { readConfig } from '../lib/config.mjs';
import { checkInstall, runGates } from '../lib/check.mjs';
import { sessionDigest } from '../lib/context.mjs';
import { startDashboard } from '../lib/dash.mjs';
import { install, planInstall, readInstalledManifest, upgrade } from '../lib/install.mjs';
import { HOME_DIR, findProjectRoot, packageVersion, projectPaths } from '../lib/paths.mjs';
import { agentNames, commandNames } from '../lib/rules.mjs';
import { appendLesson, appendVerification, createRun, findRun, listRuns, runStats } from '../lib/runs.mjs';
import { watch } from '../lib/watchdog.mjs';
import { installService, listServices, uninstallService } from '../lib/service.mjs';
import { doctor } from '../lib/doctor.mjs';
import { stopGuard } from '../lib/guard.mjs';
import { selfUpdate, updateStatus } from '../lib/selfupdate.mjs';
import { forgetProject, listProjects, pruneProjects, registryPath } from '../lib/registry.mjs';

const HELP = `plumbline ${packageVersion()} — governance harness for autonomous AI coding agents

  plumb init [--dry-run]     install or repair governance in this project
  plumb context              print the session digest (used by tool hooks)
  plumb guard stop           refuse to end a turn on unproven completion (hook)
  plumb check [--gates]      verify the governance surface; --gates also runs them
  plumb doctor               diagnose the environment and tool wiring
  plumb status               show runs, budgets, and anything awaiting the owner
  plumb run new <slug> --goal "..." [--ticket ID] [--mode M0|M1|M2]
  plumb run show <runId>
  plumb run lesson <runId> --note "..." [--why "..."]
                             record something this project should remember
  plumb watch <runId> -- <agent command...>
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
  plumb upgrade              refresh the managed layer, keep your project layer
  plumb version

Read the rules it installs: ${HOME_DIR}/core/ and ${HOME_DIR}/project/
Docs: https://github.com/NumanIbnMazid/plumbline`;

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

  const { root } = findProjectRoot();
  const paths = projectPaths(root);
  const config = readConfig(paths.config);

  switch (command) {
    case 'init':
      return cmdInit(root, rest);
    case 'context':
      return cmdContext(paths, config);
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
    case 'watch':
      return cmdWatch(paths, config, rest);
    case 'service':
      return cmdService(paths, config, rest);
    case 'dash':
      return cmdDash(paths, config, rest);
    case 'upgrade':
      return cmdUpgrade(root);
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

function cmdInit(root, rest) {
  const force = rest.includes('--force');
  if (rest.includes('--dry-run')) {
    const plan = planInstall(root, { force });
    out(`Plumbline ${packageVersion()} — would ${plan.fresh ? 'install into' : 'refresh'} ${root}`);
    out('');
    for (const entry of plan.actions) out(`  ${entry.action.padEnd(42)} ${entry.item}`);
    out('');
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
  out('');
  out(`Rules: ${result.surface.coreCount} managed, ${result.surface.projectCount} project-owned.`);
  out('Next:');
  out(`  1. Put this project's own policy in ${HOME_DIR}/project/ — it is yours and upgrades never touch it.`);
  out('  2. Add verification gates to plumbline.config.json so "done" can be proven.');
  out('  3. Run "plumb check" and then "plumb dash".');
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

function cmdContext(paths, config) {
  process.stdout.write(sessionDigest(paths, config, { home: HOME_DIR }));
  return 0;
}

/**
 * Exit 2 is the contract: Claude Code treats it as "block, and give the agent
 * this text". Any other outcome — guard off, nothing wrong, an unexpected
 * error — must exit 0, because a hook that fails closed would make an unrelated
 * bug look like a governance decision.
 */
function cmdGuard(paths, config, rest) {
  if (rest[0] !== 'stop') throw new Error('usage: plumb guard stop');
  let verdict;
  try {
    verdict = stopGuard(paths, config);
  } catch {
    return 0;
  }
  if (!verdict.block) return 0;
  err(verdict.message);
  return 2;
}

async function cmdCheck(paths, config, rest) {
  const { findings, surface } = checkInstall(paths, config);
  const errors = findings.filter((f) => f.level === 'error');
  const warnings = findings.filter((f) => f.level === 'warn');

  if (findings.length === 0) {
    out(`OK — governance is in force (${surface.coreCount} managed rules, ${surface.projectCount} project rules).`);
  } else {
    for (const finding of [...errors, ...warnings]) {
      out(`${finding.level === 'error' ? 'FAIL' : 'warn'}  ${finding.what}`);
      out(`      fix: ${finding.fix}`);
    }
    out('');
    out(`${errors.length} error(s), ${warnings.length} warning(s).`);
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
  out(`${config.projectName} — mode ${config.mode}, watchdog ${config.watchdog}`);
  out(
    `Last 7 days: ${stats.runs7d} run(s), $${stats.spendUsd7d} recorded, gate pass rate ${
      stats.gatePassRate === null ? 'n/a' : `${Math.round(stats.gatePassRate * 100)}%`
    }.`,
  );
  out('');
  if (runs.length === 0) {
    out('No runs yet. Create one:');
    out('  plumb run new my-slug --goal "What finished work looks like"');
    return 0;
  }
  for (const run of runs.slice(0, 12)) {
    const p = run.progress;
    const total = p.done + p.inflight + p.notStarted;
    const progress = total === 0 ? 'not planned yet' : `${p.done}/${total} done`;
    out(
      `  ${run.state.padEnd(8)} ${run.runId}  ${progress}  $${run.budget.spentUsd} (${run.budget.pct}%)`,
    );
    out(`           ${run.goal}`);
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
      mode: flag(args, '--mode') ?? 'M2',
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
        out(`  ${result.ok ? 'pass' : 'FAIL'}  ${result.gate}`);
      }
      return results.some((r) => !r.ok) ? 1 : 0;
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
  throw new Error('usage: plumb run new|show|gate|lesson ...');
}

async function cmdWatch(paths, config, rest) {
  const separator = rest.indexOf('--');
  if (separator === -1) {
    throw new Error('usage: plumb watch <runId> -- <agent command...>');
  }
  const runId = rest.slice(0, separator).find((arg) => !arg.startsWith('--'));
  if (!runId) throw new Error('name the run to resume: plumb watch <runId> -- <agent command...>');
  return watch(paths, config, runId, rest.slice(separator + 1));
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
    out(`  logs: ${paths.runs}/${runId}/service.log`);
    out('');
    out('The supervisor now starts at login and restarts if it stops unexpectedly.');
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

function cmdUpgrade(root) {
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
