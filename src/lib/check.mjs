import { execFile, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { BEGIN, CLAUDE_SETTINGS_FILES, CODEX_HOOKS_FILE, CURSOR_HOOKS_FILE, automaticWiringHealth } from './bridges.mjs';
import { agentCollisions, coreDrift, danglingRuleReferences, ruleSurface } from './rules.mjs';
import { listRuns } from './runs.mjs';
import { supervisionGap } from './modes.mjs';
import { overPermissiveOwnedFiles } from './private-state.mjs';
import { OWNED, looksManaged } from './protected.mjs';
import { switchedOffHooks, planWire } from './wire.mjs';
import { stashRisk } from './worktree.mjs';
import { HOME_DIR } from './paths.mjs';

const run = promisify(execFile);

/** Hooks of ours that `plumb wire` would take away. */
function leftOnHooks(root, config) {
  try {
    return planWire(root, config).plans
      .filter((plan) => plan.changed && !plan.block && !plan.blocked)
      .map((plan) => ({ relativePath: plan.relativePath, events: switchedOffHooks(plan) }))
      .filter((plan) => plan.events.length > 0);
  } catch {
    // Wiring that cannot be planned is reported by the checks around this one.
    return [];
  }
}

/**
 * Integrity check for the governance surface itself.
 *
 * `plumb check` answers one question: if an agent opened this repository right
 * now, would it be governed? Every finding names the exact repair, because a
 * failing check that does not say what to do just gets ignored.
 *
 * Three levels, and the distinction is load-bearing:
 *
 * - `error` — governance is not in force. Fix it before working.
 * - `warn`  — someone can repair this, and should.
 * - `note`  — true, worth knowing, and **nothing anyone can do about it**: a
 *             vendor's boundary, or a configuration the owner deliberately
 *             chose and Plumbline explicitly supports.
 *
 * `note` exists because the alternative was worse. Findings that ended their
 * own fix line with "nothing to repair" were still counted as warnings, so a
 * correctly installed project reported the same handful of unfixable warnings
 * on every single run, for ever. A number that never reaches zero stops being
 * read, and then the one warning that *did* mean something goes unread with
 * it. Notes are listed, and excluded from the warning count.
 */
export function checkInstall(paths, config) {
  const findings = [];
  const surface = ruleSurface(paths);

  if (!existsSync(paths.config)) {
    findings.push({ level: 'error', what: 'plumbline.config.json missing', fix: 'run "plumb init"' });
  }
  if (config.degraded) {
    for (const problem of config.problems) {
      findings.push({
        level: 'warn',
        what: `config: ${problem}`,
        fix: 'correct plumbline.config.json (the stricter default is in force meanwhile)',
      });
    }
  }
  if (surface.coreCount === 0) {
    findings.push({
      level: 'error',
      what: `no managed rules in ${HOME_DIR}/core/`,
      fix: 'run "plumb init" (or "plumb upgrade" if this was an install)',
    });
  }
  if (!existsSync(paths.workflow)) {
    findings.push({
      level: 'error',
      what: `${HOME_DIR}/WORKFLOW.md missing`,
      fix: 'run "plumb upgrade"',
    });
  }

  // A rule that points at a file which moved is worse than no rule: it teaches
  // every future agent that the surface is stale. The project layer says so;
  // nothing checked it, so the only way a dead pointer was ever found was by a
  // human following it.
  for (const reference of danglingRuleReferences(paths)) {
    findings.push({
      level: 'warn',
      what: `${reference.file} points at ${reference.target}, which does not exist here`,
      fix: 'fix the reference, or restore the file it names — an agent that follows it learns the rules are approximate',
    });
  }

  // A file created before the mode was tightened keeps its old permissions
  // forever, and nothing looked. Upgrading Plumbline did not repair an install
  // that predates the fix — the worst property a security fix can have.
  for (const entry of overPermissiveOwnedFiles(paths.root)) {
    findings.push({
      level: entry.writableByOthers ? 'error' : 'warn',
      what: entry.writableByOthers
        ? `${entry.path} is mode ${entry.actual.toString(8)} — another local user can rewrite it, and its hook runs in your next session`
        : `${entry.path} is mode ${entry.actual.toString(8)}; Plumbline creates it ${entry.intended.toString(8)} because it holds machine-local paths and executed commands`,
      fix: 'run "plumb init" to tighten the files Plumbline owns (it changes permissions only, never contents)',
    });
  }

  // A note, not a warning: writing your own version of a shipped role is a
  // supported thing to do, and nothing is lost when you do it. Reported so the
  // shadowing is never a surprise, but it is not a defect to be repaired.
  for (const name of agentCollisions(paths.root)) {
    findings.push({
      level: 'note',
      what: `${HOME_DIR}/agents/${name} is yours and shadows a shipped role of the same name, so the shipped one is not installed`,
      fix: `nothing is overwritten — rename yours if you would rather have the shipped "${name.replace(/\.md$/, '')}"`,
    });
  }

  for (const entry of coreDrift(paths)) {
    if (entry.kind === 'modified') {
      findings.push({
        level: 'warn',
        what: `${HOME_DIR}/core/${entry.name} was hand-edited (it is managed and upgrade will overwrite it)`,
        fix: `move your change into ${HOME_DIR}/project/ and restore the file with "plumb upgrade"`,
      });
    } else if (entry.kind === 'missing') {
      findings.push({
        level: 'error',
        what: `${HOME_DIR}/core/${entry.name} is missing`,
        fix: 'run "plumb upgrade"',
      });
    } else {
      findings.push({
        level: 'warn',
        what: `${HOME_DIR}/core/${entry.name} is from an older release and no longer shipped`,
        fix: 'delete it after checking nothing references it',
      });
    }
  }

  // Entrypoints are what make the rules discoverable at all.
  const bridges = [{ file: 'AGENTS.md', required: true }];
  if (config.tools.claude) bridges.push({ file: 'CLAUDE.md', required: true });
  for (const bridge of bridges) {
    const file = join(paths.root, bridge.file);
    if (!existsSync(file)) {
      findings.push({
        level: 'error',
        what: `${bridge.file} missing, so tools reading it are ungoverned`,
        fix: 'run "plumb init"',
      });
      continue;
    }
    if (!readFileSync(file, 'utf8').includes(BEGIN)) {
      findings.push({
        level: 'error',
        what: `${bridge.file} has no Plumbline block`,
        fix: 'run "plumb init" (your own content is preserved)',
      });
    }
  }

  if (config.tools.claude || config.tools.gemini || config.tools.codex || config.tools.cursor) {
    const health = automaticWiringHealth(paths.root);
    // A hook Plumbline did not write, in any settings file the tool loads,
    // executes on every session whether or not our own wiring is healthy.
    // Naming it is the point: a command in committed settings is repository
    // content, and repository content is not authority.
    const replaced = new Set();
    for (const [tool, state] of [['Claude Code', health.claude], ['Gemini', health.gemini], ['Codex', health.codex], ['Cursor', health.cursor]]) {
      if (state.copies > 1) {
        findings.push({
          level: 'warn',
          what: `${tool}: the digest hook is wired ${state.copies} times, so every session loads the same text ${state.copies} times`,
          fix: `run "plumb wire" to leave one`,
        });
      }
      for (const entry of state.foreignElsewhere ?? []) {
        // Plumbline's own past, not a stranger's command. Calling it foreign
        // told the owner to investigate a hook this tool wrote.
        if (entry.leftover) {
          replaced.add(state);
          findings.push({
            level: 'warn',
            what: entry.missing
              ? `${tool}: the hook in ${entry.file} cannot run, because ${entry.missing} no longer exists`
              : `${tool}: ${entry.file} still has a hook from an earlier Plumbline installation`,
            // Wiring writes only this machine's settings, never the shared file.
            fix: entry.file === '.claude/settings.json'
              ? `delete that hook from ${entry.file} by hand; Plumbline never edits the shared file. Then run "plumb wire"`
              : 'run "plumb init", then "plumb wire" to replace it',
          });
          continue;
        }
        // `injectedFile`, not `file`. The field was misnamed here, so this
        // suppression never fired and one owner-written hook produced two
        // warnings every run: "a hook Plumbline did not write also runs" and
        // "your own hook injects the digest" are the same fact from two
        // angles. Reporting one situation twice is how a findings list stops
        // being read.
        if (state.injected && state.injectedFile === entry.file && !state.ours) continue;
        findings.push({
          level: 'warn',
          // Name the command. Asking an owner to "confirm you meant to run it"
          // without saying what "it" is makes the one action this finding wants
          // impossible: you cannot recognise your own hook from its absence,
          // and the owner has to go and open the settings file to find out.
          what: `${tool}: a SessionStart hook Plumbline did not write also runs every session, from ${entry.file}: ${shortCommand(entry.command)}`,
          fix: 'confirm you meant to run it — a hook in committed settings is repository content, not authority; remove it if you did not add it',
        });
      }
    }
    for (const { relativePath, events } of leftOnHooks(paths.root, config)) {
      findings.push({
        level: 'warn',
        what: `${relativePath} still runs Plumbline's ${events.join(' and ')} hook, which is switched off in plumbline.config.json`,
        fix: 'run "plumb wire" to remove it',
      });
    }
    if (config.tools.claude && !health.claude.healthy && !replaced.has(health.claude)) {
      findings.push(wiringFinding('Claude Code:', health.claude, {
        unwiredLabel: 'Claude Code',
        ungoverned: `Nothing in ${CLAUDE_SETTINGS_FILES.join(' or ')} injects it, so a session obeys the rules only if it chooses to read CLAUDE.md`,
      }));
    }
    if (config.tools.gemini && !health.gemini.healthy && !replaced.has(health.gemini)) {
      findings.push(wiringFinding('Gemini:', health.gemini, {
        unwiredLabel: 'Gemini automatic injection is unavailable —',
        oursLabel: 'Gemini',
      }));
    }
    if (config.tools.codex && !health.codex.healthy && !replaced.has(health.codex)) {
      findings.push(wiringFinding('Codex:', health.codex, {
        unwiredLabel: 'Codex automatic injection is unavailable —',
        oursLabel: 'Codex',
        ungoverned: `Nothing in ${CODEX_HOOKS_FILE} injects it, so a session obeys the rules only if it chooses to read AGENTS.md`,
      }));
    } else if (config.tools.codex && health.codex.trustPending) {
      // Healthy here means "written and current", which for Codex is not the
      // same as running. Trust lives in Codex's own store, so the only honest
      // thing to do is say the file is right and name the step we cannot take.
      findings.push({
        level: 'warn',
        what: `Codex: ${CODEX_HOOKS_FILE} is current, but Codex runs a repository hook only after you trust it`,
        fix: 'open Codex in this repository and run "/hooks" to review and trust it — until then the digest arrives only through AGENTS.md',
      });
    }
    if (config.tools.cursor && !health.cursor.healthy && !replaced.has(health.cursor)) {
      findings.push(wiringFinding('Cursor:', health.cursor, {
        unwiredLabel: 'Cursor automatic injection is unavailable —',
        oursLabel: 'Cursor',
        ungoverned: `Nothing in ${CURSOR_HOOKS_FILE} injects it, so a session obeys the rules only if it chooses to read the alwaysApply rule`,
      }));
    } else if (config.tools.cursor && health.cursor.cloudGap) {
      // Two Cursor limits that survive a correct install, both reported once
      // rather than left for the owner to discover from a vendor changelog.
      // Notes, not warnings: they are Cursor's boundary, and no install, flag
      // or repair on this side can move them.
      findings.push({
        level: 'note',
        what: 'Cursor: a cloud agent does not run sessionStart, so a cloud session gets the digest only from the alwaysApply rule',
        fix: 'this is Cursor\'s boundary; treat cloud sessions as instruction-governed, not mechanism-governed',
      });
      if (config.guard === 'on') {
        findings.push({
          level: 'note',
          what: 'Cursor: the completion guard is wired but can only nudge — a Cursor stop hook cannot block',
          fix: 'on Cursor the guard auto-submits a follow-up instead of refusing the stop; rely on Claude or Codex where a hard block matters',
        });
      }
    }
  }

  // A mode is only worth recording if something judges the run by it. These two
  // rows of the mode table can be checked from files alone; the rest are
  // obligations on the agent rather than on the harness.
  for (const run of listRuns(paths)) {
    if (run.state === 'complete' || run.state === 'stopped') continue;
    if (run.checkpoint?.stale) {
      findings.push({
        level: 'warn',
        what: `${run.runId} (${run.mode}) has a checkpoint ${run.checkpoint.ageMinutes}m old; its mode allows ${run.checkpoint.limitMinutes}m`,
        fix: 'update checkpoint.md — an interruption right now loses everything since it was written',
      });
    }
    const gap = supervisionGap(run, config);
    if (gap) findings.push({ level: 'warn', what: gap.what, fix: gap.fix });
  }

  // Backstop for a future code path that bypasses the write guard: if a file
  // the owner owns carries Plumbline's provenance line, something wrote it that
  // should not have.
  for (const owned of OWNED) {
    if (owned.endsWith('/')) continue;
    const file = join(paths.root, owned);
    if (looksManaged(file)) {
      findings.push({
        level: 'error',
        what: `${owned} looks like Plumbline wrote it, and that file belongs to you`,
        fix: 'restore it from git — an upgrade must never have touched it',
      });
    }
  }

  // The symptom of this one appears in a different worktree from the one that
  // caused it, which makes it close to undebuggable.
  // Run state tracked in git breaks anything that switches branches: `git add -A`
  // on a unit branch sweeps it in, and the next checkout conflicts with the
  // untracked copy. The queue hits this first, and the error blames the branch.
  if (existsSync(join(paths.root, '.git')) && !ignoresRuns(paths.root)) {
    findings.push({
      level: 'warn',
      what: `${HOME_DIR}/runs/ is not in .gitignore, so run state can be committed onto a branch`,
      fix: `add "${HOME_DIR}/runs/" to .gitignore — run state is local evidence, not shared history`,
    });
  }

  const stash = stashRisk(paths.root);
  if (stash) findings.push({ level: 'warn', what: stash.what, fix: stash.fix });

  if (config.gates.length === 0) {
    findings.push({
      level: 'warn',
      what: 'no verification gates configured, so "done" cannot be proven mechanically',
      fix: 'add gates to plumbline.config.json, e.g. {"name":"tests","command":["npm","test"]}',
    });
  }

  return { findings, surface };
}

/** Asked of Git itself: .gitignore, the local exclude, and global rules all count. */
function ignoresRuns(root) {
  const result = spawnSync('git', ['check-ignore', '-q', '--no-index', '--', `${HOME_DIR}/runs/x`], {
    cwd: root, shell: false, stdio: 'ignore',
  });
  return result.status === 0;
}

/**
 * One finding for one tool's wiring, in the three states that are actually
 * different to an owner.
 *
 * Collapsing them was the defect: "not wired" was reported for a project whose
 * digest was being injected on every session, and the repair offered was
 * `plumb init`, which is creation-only and therefore could never change a
 * settings file that already exists.
 */
function wiringFinding(label, tool, { unwiredLabel = label, oursLabel = unwiredLabel, ungoverned = '' } = {}) {
  // An installation Plumbline cannot authenticate is reported as exactly that,
  // whatever the settings file contains. Calling it "your own wiring" told the
  // owner something false and offered a repair that could not change it.
  if (tool.unauthenticated) {
    return { level: 'warn', what: `${label} ${tool.summary}`, fix: tool.repair };
  }
  if (!tool.injected) {
    return {
      level: 'warn',
      what: `${unwiredLabel} ${tool.summary}${ungoverned ? `. ${ungoverned}` : ''}`,
      fix: tool.repair,
    };
  }
  if (tool.ours) {
    return {
      level: 'warn',
      what: `${oursLabel} ${tool.summary}`,
      fix: `${tool.repair} — the digest keeps arriving meanwhile`,
    };
  }
  return {
    level: 'warn',
    what: `${label} ${tool.summary}`,
    fix: `leave it as your own wiring, or ${tool.repair}`,
  };
}

/** Execute configured gates. No shell: argv arrays only. */
export async function runGates(paths, config, { timeoutMs = 900_000 } = {}) {
  const results = [];
  for (const gate of config.gates) {
    const [program, ...args] = gate.command;
    const started = Date.now();
    try {
      const { stdout, stderr } = await run(program, args, {
        cwd: paths.root,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        shell: false,
      });
      results.push({
        gate: gate.name,
        command: gate.command,
        ok: true,
        ms: Date.now() - started,
        tail: tail(`${stdout}${stderr}`),
      });
    } catch (error) {
      results.push({
        gate: gate.name,
        command: gate.command,
        ok: false,
        ms: Date.now() - started,
        code: error.code ?? null,
        tail: tail(`${error.stdout ?? ''}${error.stderr ?? ''}${error.message ?? ''}`),
      });
    }
  }
  return results;
}

function tail(text, lines = 12) {
  return text.split('\n').filter(Boolean).slice(-lines).join('\n');
}

/**
 * Enough of a hook command to recognise it, and no more.
 *
 * Hook commands run to thousands of characters — Plumbline's own status line is
 * a base64 bootstrap — and a finding that wraps for twenty lines buries every
 * other finding under it. Newlines are folded for the same reason: one finding,
 * one line.
 */
function shortCommand(command, limit = 120) {
  const flat = String(command ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return '(empty command)';
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}
