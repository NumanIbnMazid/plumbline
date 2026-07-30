import { existsSync } from 'node:fs';
import { relative } from 'node:path';
import { readConfig } from '../lib/config.mjs';
import { checkInstall, runGates } from '../lib/check.mjs';
import { sessionDigest } from '../lib/context.mjs';
import { startDashboard } from '../lib/dash.mjs';
import { install, readInstalledManifest, upgrade } from '../lib/install.mjs';
import { HOME_DIR, findProjectRoot, packageVersion, projectPaths } from '../lib/paths.mjs';
import { appendVerification, createRun, findRun, listRuns, runStats } from '../lib/runs.mjs';
import { watch } from '../lib/watchdog.mjs';
import { doctor } from '../lib/doctor.mjs';

const HELP = `plumbline ${packageVersion()} — governance harness for autonomous AI coding agents

  plumb init                 install or repair governance in this project
  plumb context              print the session digest (used by tool hooks)
  plumb check [--gates]      verify the governance surface; --gates also runs them
  plumb doctor               diagnose the environment and tool wiring
  plumb status               show runs, budgets, and anything awaiting the owner
  plumb run new <slug> --goal "..." [--ticket ID] [--mode M0|M1|M2]
  plumb run show <runId>
  plumb watch <runId> -- <agent command...>
  plumb dash [--port N]      open the local dashboard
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
    case 'dash':
      return cmdDash(paths, config, rest);
    case 'upgrade':
      return cmdUpgrade(root);
    default:
      err(`unknown command: ${command}`);
      out(HELP);
      return 1;
  }
}

function cmdInit(root, rest) {
  const force = rest.includes('--force');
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
  return 0;
}

function cmdContext(paths, config) {
  process.stdout.write(sessionDigest(paths, config, { home: HOME_DIR }));
  return 0;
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
      out(`           [${item.level}] AWAITING YOU: ${item.question}`);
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
  throw new Error('usage: plumb run new|show|gate ...');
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

async function cmdDash(paths, config, rest) {
  if (!existsSync(paths.config)) {
    throw new Error('no governance installed here yet — run "plumb init" first');
  }
  const port = Number(flag(rest, '--port') ?? config.dashboard.port);
  const server = await startDashboard(paths, config, { port });
  out(`Plumbline dashboard: ${server.url}`);
  out('Read-only. Configuration stays yours, on disk. Ctrl+C to stop.');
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
