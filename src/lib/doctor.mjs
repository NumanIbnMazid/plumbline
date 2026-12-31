import { directoryBytes, formatBytes, prunable } from './prune.mjs';
import { existsSync } from 'node:fs';
import { describeMode } from './modes.mjs';
import { describeLock } from './lock.mjs';
import { describeDriver } from './driver.mjs';
import { orchestrationCheck } from './hierarchy.mjs';
import { wiredHooks } from './hooks.mjs';
import { tierStatus } from './routing.mjs';
import { CLAUDE_SETTINGS_FILES, automaticWiringHealth, claudeTelemetryHealth } from './bridges.mjs';
import { agentRenderGaps } from './agents.mjs';
import { join } from 'node:path';
import { checkInstall } from './check.mjs';
import { HOME_DIR, PACKAGE_ROOT, packageVersion } from './paths.mjs';
import { readInstallDisposition, readInstalledManifest } from './install.mjs';
import { listRuns } from './runs.mjs';
import { agentNames, commandNames } from './rules.mjs';
import { updateStatus } from './selfupdate.mjs';
import { listProjects } from './registry.mjs';
import { gitTrackingState } from './private-state.mjs';

/**
 * Answer the question an owner actually asks at 2am: is this thing set up
 * correctly, and if not, what do I type? Everything here is read-only.
 */
/**
 * Two states that look identical from outside and mean opposite things:
 * a run being supervised that has gone quiet, and a run nobody is driving that
 * still has work outstanding.
 */
function supervisionLine(run) {
  const outstanding = (run.progress?.notStarted ?? 0) + (run.progress?.inflight ?? 0);
  const lock = describeLock(run.dir);
  const driver = describeDriver(run.dir);
  if (driver && driver.engine !== 'plumb-watch') {
    // A non-Plumbline engine holding the lease is the case worth surfacing:
    // it means something else is deciding what this run does next.
    return [`  driven by ${driver.engine}${driver.live ? '' : ' (STALE)'} — ${driver.why}`];
  }
  if (lock?.live) {
    const quiet = run.checkpoint?.stale;
    return quiet ? ['  supervised but quiet: the supervisor is live and the checkpoint has not moved'] : [];
  }
  if (outstanding > 0) {
    return [`  unsupervised with ${outstanding} unit(s) outstanding — nothing will resume this run`];
  }
  return [];
}

function orchestrationLine(run) {
  const { findings } = orchestrationCheck(run.dir);
  if (findings.length === 0) return [];
  // An unread audit is not an audit, so it rides where findings already get read.
  return [`  orchestration: ${findings.length} finding(s) — ${findings[0].what}`];
}

function supervisorLine(run) {
  const lock = describeLock(run.dir);
  if (!lock) return [];
  return [
    `  supervisor: ${lock.live ? 'live' : 'STALE'} — ${lock.why}${lock.command ? ` (${lock.command})` : ''}`,
  ];
}

function diskLine(paths) {
  const total = directoryBytes(paths.home);
  const old = prunable(paths).reduce((sum, entry) => sum + entry.bytes, 0);
  return `${formatBytes(total)} in ${HOME_DIR}/${old > 0 ? `, ${formatBytes(old)} of it old logs (run "plumb prune")` : ''}`;
}

export function doctor(paths, config, { readUpdate = updateStatus } = {}) {
  const sections = [];
  const { findings, surface } = checkInstall(paths, config);

  sections.push({
    title: 'Environment',
    lines: [
      `node ${process.version} (requires >= 20.11)`,
      `plumbline ${packageVersion()}`,
      // Which copy is actually executing. Several clones of this repository on
      // one machine is normal — a checkout to work in, plus whatever `plumb` on
      // PATH points at — and an upgrade run from the older one silently
      // installs the older rule surface and none of the newer files. That
      // failure looks exactly like a bug in the tool, so the answer is printed
      // rather than left to be deduced.
      `running from ${PACKAGE_ROOT}`,
      `${agentNames().length} agent role(s) available to install`,
      `project root ${paths.root}`,
      existsSync(join(paths.root, '.git')) ? 'git repository detected' : 'no .git here — runs still work, but PR/branch guidance will not apply',
    ],
  });

  const installed = readInstalledManifest(paths);
  const installState = readInstallDisposition(paths);
  const wiring = automaticWiringHealth(paths.root, { ownershipState: installState });
  sections.push({
    title: 'Installation',
    lines: [
      existsSync(paths.config) ? 'plumbline.config.json present' : 'plumbline.config.json MISSING — run "plumb init"',
      `${surface.coreCount} managed rule(s) in ${HOME_DIR}/core/`,
      `${surface.projectCount} project rule(s) in ${HOME_DIR}/project/`,
      installed?.plumbline
        ? installed.plumbline === packageVersion()
          ? `installed layer matches this CLI (${installed.plumbline})`
          : `installed layer is ${installed.plumbline}, CLI is ${packageVersion()} — run "plumb upgrade"`
        : installState.status === 'tracked-legacy'
          ? 'tracked legacy manifest ignored — run "plumb init" to create private ownership state'
          : installState.status === 'invalid'
            ? `private install state invalid (${installState.reason}) — run "plumb init"`
            : installState.status === 'unknown'
              ? `private install state unavailable (${installState.reason}) — repair Git access before init`
            : 'no private install manifest — run "plumb init"',
      updateLine(readUpdate),
      diskLine(paths),
    ],
  });

  const toolLines = [];
  for (const [tool, enabled] of Object.entries(config.tools)) {
    if (!enabled) {
      toolLines.push(`${tool}: disabled in config`);
      continue;
    }
    toolLines.push(`${tool}: ${toolStatus(paths.root, tool, wiring)}`);
  }
  const commands = commandNames();
  if (commands.length > 0) {
    const where = [];
    if (config.tools.claude && existsSync(join(paths.root, '.claude', 'skills'))) where.push('.claude/skills');
    if (existsSync(join(paths.root, '.agents', 'skills'))) where.push('.agents/skills');
    toolLines.push(
      where.length
        ? `slash commands: ${commands.join(' ')} (in ${where.join(', ')})`
        : 'slash commands: not installed — run "plumb init"',
    );
  }
  // This line used to say Codex and Kimi "read AGENTS.md natively, no extra
  // wiring needed". The second half stopped being true: both Codex and Cursor
  // ship hook systems that can carry the digest by mechanism. Codex is wired
  // now; Cursor is not, and an unwired hook system is a capability gap, which
  // gets named rather than rounded up to parity.
  if (config.tools.cursor) {
    toolLines.push('cursor: local sessions get the hook; cloud agents do not run sessionStart, so a cloud session is governed by the alwaysApply rule alone');
  }
  toolLines.push('any other tool: reads AGENTS.md as the portable entry file; no adapter, no enforcement');
  const hooks = wiredHooks(paths.root);
  toolLines.push(
    hooks.length === 0
      ? 'hooks: none wired'
      : `hooks: ${hooks.map((hook) => `${hook.name} in ${hook.file}${hook.ours ? '' : ' (not ours)'}`).join(', ')}`,
  );
  sections.push({ title: 'Tool wiring', lines: toolLines });

  // D13: an unsupported field is a visible capability gap, not an optimistic
  // compatibility claim. Plumbline already drops and translates these fields
  // correctly when it renders a role; doing it silently still reads as "this
  // role works everywhere", which is the claim that gets an owner hurt.
  const gaps = agentRenderGaps(paths.root, config);
  if (gaps.length > 0) {
    sections.push({
      title: 'Agent capability gaps',
      lines: [
        'Fields your roles declare that the host cannot enforce:',
        ...gaps.map((gap) => `  ${gap.host}: ${gap.field} ${gap.effect} — ${gap.why}`),
        'A prompt that asks an agent to avoid a tool is guidance. Only the host\'s own',
        'configuration is enforcement — so do not route a sensitive unit to a host that',
        'drops the boundary the unit depends on.',
      ],
    });
  }

  // The registry only grows. Every `plumb init` records a project and nothing
  // ever notices when that directory goes away, so a machine that has run the
  // suite, a review, or a scratch install collects entries pointing at nothing.
  // Found by dogfooding: 71 of 103 registered projects here were gone, which
  // makes `plumb projects` and every cross-project view mostly fiction.
  const registry = listProjects();
  const stale = registry.projects.filter((entry) => entry.missing || !entry.installed);
  if (stale.length > 0) {
    findings.push({
      level: 'warn',
      what: `${stale.length} of ${registry.projects.length} registered project(s) no longer exist or are no longer installed`,
      fix: 'run "plumb projects prune" — it drops only entries whose directory is gone or which have no install left',
    });
  }

  const claudeTelemetry = claudeTelemetryHealth(paths.root, {
    ownershipState: installState,
    enabled: config.tools.claude && config.telemetry.claude === 'on',
  });
  const telemetryLines = Object.entries(config.tools).map(([tool, enabled]) => {
    if (!enabled) return `${tool}: unavailable (tool disabled in config)`;
    if (tool === 'claude') return `${tool}: ${claudeTelemetry.state}`;
    return `${tool}: unavailable (no native telemetry adapter)`;
  });
  telemetryLines.push('supported ingest formats: claude-post-tool-use');
  sections.push({ title: 'Tool telemetry', lines: telemetryLines });

  // Enforcement is one of the four things Plumbline claims to supply, and it is
  // the only one that can be entirely absent while every other signal looks
  // healthy. Two independent switches have to be on for the completion guard to
  // ever run, both default to nothing, and until now both were reported as
  // passive lines in a section rather than as findings — so a project could sit
  // for weeks with a green-looking doctor and no enforcement whatsoever. That
  // is precisely the failure an owner cannot be expected to notice.
  const stopWired = hooks.some((hook) => hook.name === 'Stop' && hook.ours);
  if (config.guard === 'on' && !stopWired) {
    findings.push({
      level: 'warn',
      what: 'the completion guard is on but the Stop hook is not wired, so nothing enforces it',
      // The advice used to be "run plumb init, and if it says degraded, add the
      // hook by hand". That is wrong for the case that actually happens here:
      // wiring is refused because the settings file is tracked in git and the
      // hook command carries this machine's absolute paths. Telling someone to
      // add it by hand there is telling them to commit their own node path.
      fix: guardBlocker(paths.root)
        ?? 'run "plumb wire --tool claude" to merge the Stop hook into the settings you already have (it shows the change and asks first)',
    });
  }
  if (config.guard !== 'on' && config.mode === 'agentic') {
    findings.push({
      level: 'warn',
      what: 'agentic mode promises unproven work cannot be finished, but the completion guard is off',
      fix: 'set "guard": "on" in plumbline.config.json, then make sure the Stop hook is wired',
    });
  }

  const tiers = tierStatus(config);
  if (tiers.unmapped.length > 0) {
    findings.push({
      level: 'warn',
      what: `model tiers unmapped (${tiers.unmapped.join(', ')}), so the routing rule does not apply to delegates`,
      fix: 'map them in plumbline.config.json under "models" — Plumbline never guesses an identifier',
    });
  }

  sections.push({
    title: 'Governance switches',
    lines: [
      `mode: ${config.mode}${config.mode === 'agentic' ? ' (workflow governs every session)' : ' (autonomous machinery is opt-in)'}`,
      `watchdog: ${config.watchdog}${config.watchdog === 'on' ? ' (unattended runs auto-resume after usage limits)' : ' (usage limits stop a run until you restart it)'}`,
      `budget ceilings: $${config.budgets.maxCostUsd}, ${config.budgets.maxHours}h, ${config.budgets.maxIterations} units, wind down at ${config.budgets.windDownPct}%`,
      config.gates.length
        ? `gates: ${config.gates.map((gate) => gate.name).join(', ')}`
        : 'gates: none configured — "done" cannot be proven mechanically',
    ],
  });

  const runs = listRuns(paths);
  const unfinished = runs.filter((run) => run.state === 'active' || run.state === 'parked');
  sections.push({
    title: 'Runs',
    lines:
      runs.length === 0
        ? ['none yet — "plumb run new <slug> --goal ..." starts one']
        : [
            `${runs.length} total, ${unfinished.length} unfinished`,
            ...unfinished
              .slice(0, 5)
              .flatMap((run) => [
                `${run.runId} (${run.state}, ${run.mode}) ${run.attention.length ? `awaiting owner: ${run.attention[0].question}` : run.goal}`,
                // The policy in force, stated rather than inferred: an owner
                // asking why a run behaves as it does should not have to open
                // the rules to find out.
                `  ${describeMode(run.mode)}`,
                ...(run.checkpoint?.stale
                  ? [`  checkpoint ${run.checkpoint.ageMinutes}m old, over this mode's ${run.checkpoint.limitMinutes}m`]
                  : []),
                // Who is driving, and whether that is still true. A stale lock
                // and a live one look identical until something says so.
                ...supervisorLine(run),
                ...supervisionLine(run),
                ...orchestrationLine(run),
              ]),
          ],
  });

  // Notes sort last and carry no "fix:", because there is nothing to fix. A
  // reader scanning this section for work to do should reach the end of the
  // actionable findings before the unactionable facts begin.
  const actionable = findings.filter((finding) => finding.level !== 'note');
  const notes = findings.filter((finding) => finding.level === 'note');
  if (findings.length > 0) {
    sections.push({
      title: 'Findings',
      lines: [
        ...actionable.map((finding) => `${finding.level === 'error' ? 'FAIL' : 'warn'} ${finding.what} — fix: ${finding.fix}`),
        ...notes.map((finding) => `note ${finding.what} — ${finding.fix}`),
      ],
    });
  }

  const errors = findings.filter((finding) => finding.level === 'error').length;
  return {
    ok: errors === 0,
    summary: errors === 0 ? 'governance is in force' : `${errors} blocking problem(s)`,
    sections,
    findings,
  };
}

function updateLine(readUpdate) {
  const status = readUpdate();
  if (status.kind === 'not-a-clone') return 'self-update: not a git clone, so "plumb update" does not apply here';
  if (status.kind !== 'clone') return `self-update: ${status.message}`;
  if (status.behind > 0) return `self-update: ${status.behind} update(s) available — run "plumb update"`;
  return `self-update: current (${status.branch})${status.dirty ? ', but the clone has uncommitted changes' : ''}`;
}

function toolStatus(root, tool, wiring) {
  if (tool === 'claude') {
    const bridged = existsSync(join(root, 'CLAUDE.md'));
    return `${bridged ? 'CLAUDE.md bridged' : 'CLAUDE.md missing'}, ${wiring.claude.summary}`;
  }
  if (tool === 'cursor') {
    const rule = existsSync(join(root, '.cursor', 'rules', 'plumbline.mdc'))
      ? 'alwaysApply rule installed'
      : 'rule missing (run "plumb init")';
    return `${rule}, ${wiring.cursor.summary}`;
  }
  if (tool === 'gemini') {
    return wiring.gemini.summary;
  }
  if (tool === 'codex') {
    // Two facts, not one. AGENTS.md is what governs a Codex session today; the
    // hook is what will govern it once the owner trusts it. Collapsing them
    // would hide whichever one is currently doing the work.
    const entry = existsSync(join(root, 'AGENTS.md')) ? 'AGENTS.md present' : 'AGENTS.md missing';
    return `${entry}, ${wiring.codex.summary}`;
  }
  return existsSync(join(root, 'AGENTS.md')) ? 'AGENTS.md present' : 'AGENTS.md missing';
}

/**
 * Why the guard hook cannot simply be wired, when that is the real answer.
 *
 * A tracked settings file is the common case in a repository that shares its
 * permission allowlist with a team, and it is a deliberate choice rather than a
 * mistake. Wiring refuses there because the hook command names this machine's
 * node binary and this checkout's path, which is not something to commit. The
 * finding should say that, because "add it by hand" would mean exactly the
 * thing the refusal exists to prevent.
 */
function guardBlocker(root) {
  for (const relative of CLAUDE_SETTINGS_FILES) {
    const file = join(root, ...relative.split('/'));
    if (!existsSync(file)) continue;
    if (gitTrackingState(root, file).state !== 'tracked') continue;
    return `${relative} is tracked in git, so the hook cannot be written there — its command names this machine's node binary and this checkout. `
      + `Either untrack it (git rm --cached ${relative}) so it stays machine-local, or keep it tracked and accept that the guard is not enforced in this clone.`;
  }
  return null;
}
