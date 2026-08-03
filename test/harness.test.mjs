import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { normalizeConfig, readConfig } from '../src/lib/config.mjs';
import { checkInstall } from '../src/lib/check.mjs';
import { stopGuard } from '../src/lib/guard.mjs';
import { sessionDigest } from '../src/lib/context.mjs';
import { assetIndex, buildState, startDashboard } from '../src/lib/dash.mjs';
import { install, planInstall, upgrade } from '../src/lib/install.mjs';
import { projectPaths } from '../src/lib/paths.mjs';
import {
  appendDecision,
  appendEvent,
  appendBudget,
  appendLesson,
  appendSpend,
  appendVerification,
  createRun,
  listRuns,
  liveAgents,
  parseAttention,
  parseCheckpoint,
  readDecisions,
  readEvents,
  readFindings,
  readLedger,
  readLessons,
  runStats,
  stamp,
  writeAttention,
  writeFinding,
} from '../src/lib/runs.mjs';
import { assertSafeCommand, parseResetAt, watch } from '../src/lib/watchdog.mjs';
import { HOOK_MARKER, cliCommand, contextCommand, upsertBlock } from '../src/lib/bridges.mjs';
import { agentCatalog, commandNames, readTemplate } from '../src/lib/rules.mjs';
import { updateStatus } from '../src/lib/selfupdate.mjs';
import { checkpointStaleness, fanOutCeiling, modePolicy, supervisionGap } from '../src/lib/modes.mjs';
import { listClaims, reapClaims, releaseClaim, takeClaim } from '../src/lib/claims.mjs';
import { classifyTree, gitReadOnly, readTree, recordTree, resumeAdvice } from '../src/lib/reconcile.mjs';
import { STALE_AFTER_MINUTES, lockLiveness, readLock, releaseLock, takeLock } from '../src/lib/lock.mjs';
import { hostname } from 'node:os';
import { installService } from '../src/lib/service.mjs';
import { budgetState, describeBudget, windDownBlocker } from '../src/lib/budget.mjs';
import { closeRun, closingReport } from '../src/lib/close.mjs';
import { ledgerReport } from '../src/lib/budget.mjs';
import { orchestrationCheck } from '../src/lib/hierarchy.mjs';
import { STOP_REASONS, describeStop, madeProgress } from '../src/lib/stopreason.mjs';
import { recordRotation, rotationAudit, unitInFlight } from '../src/lib/rotation.mjs';
import { answerAttention, authorityCheck } from '../src/lib/authority.mjs';
import { guardedWrite } from '../src/lib/protected.mjs';
import { taskCompletedGuard, teammateIdleGuard } from '../src/lib/hooks.mjs';
import { routingAudit, routingSaving, tierStatus, validateModels } from '../src/lib/routing.mjs';
import { PERSISTENCE, PROMISE, loop, persistenceOf, promiseCount } from '../src/lib/loop.mjs';
import { createWorktree, removeWorktree, stashRisk } from '../src/lib/worktree.mjs';
import { pending, queueAdd, queueRun, readQueue } from '../src/lib/queue.mjs';
import {
  READABLE_CONCURRENCY,
  addUnit,
  patternsOverlap,
  planCheck,
  recommendedConcurrency,
  syncCheckpoint,
  waves,
} from '../src/lib/plan.mjs';
import { forgetProject, listProjects, readRegistry } from '../src/lib/registry.mjs';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const temps = [];

// Point the install registry at a throwaway directory: the suite installs into
// dozens of scratch projects, and every one of them would otherwise be recorded
// in the developer's real ~/.plumbline/projects.json.
const registryHome = mkdtempSync(join(tmpdir(), 'plumbline-registry-'));
process.env.PLUMBLINE_HOME = registryHome;
temps.push(registryHome);

function scratch() {
  const dir = mkdtempSync(join(tmpdir(), 'plumbline-test-'));
  temps.push(dir);
  mkdirSync(join(dir, '.git'), { recursive: true });
  return dir;
}

after(() => {
  for (const dir of temps) {
    try {
      execFileSync('rm', ['-rf', dir]);
    } catch {
      /* best effort */
    }
  }
});

describe('config', () => {
  it('fails safe to the stricter setting on bad input', () => {
    const config = normalizeConfig({ mode: 'wide-open', watchdog: 'maybe' });
    assert.equal(config.mode, 'agentic');
    assert.equal(config.watchdog, 'on');
    assert.equal(config.degraded, true);
    assert.equal(config.problems.length, 2);
  });

  it('treats a missing config as agentic rather than unrestricted', () => {
    const config = readConfig(join(scratch(), 'nope.json'));
    assert.equal(config.mode, 'agentic');
    assert.equal(config.watchdog, 'on');
  });

  it('rejects a gate that wraps a shell', () => {
    const config = normalizeConfig({ gates: [{ name: 'sneaky', command: ['bash', '-c', 'rm -rf /'] }] });
    assert.equal(config.gates.length, 0);
    assert.match(config.problems.join(' '), /may not wrap a shell/);
  });

  it('keeps a well-formed gate', () => {
    const config = normalizeConfig({ gates: [{ name: 'tests', command: ['npm', 'test'] }] });
    assert.deepEqual(config.gates, [{ name: 'tests', command: ['npm', 'test'] }]);
  });

  it('clamps a nonsensical wind-down threshold', () => {
    const config = normalizeConfig({ budgets: { windDownPct: 500 } });
    assert.equal(config.budgets.windDownPct, 100);
  });
});

describe('install', () => {
  it('installs both rule layers and wires entrypoints', () => {
    const root = scratch();
    const result = install(root);
    assert.ok(result.surface.coreCount >= 10, 'core rules installed');
    assert.ok(result.surface.projectCount >= 3, 'project starters installed');
    assert.ok(existsSync(join(root, 'AGENTS.md')));
    assert.ok(existsSync(join(root, 'CLAUDE.md')));
    assert.ok(readFileSync(join(root, '.claude', 'settings.json'), 'utf8').includes(HOOK_MARKER));
    assert.equal(checkInstall(projectPaths(root), readConfig(join(root, 'plumbline.config.json'))).findings.filter((f) => f.level === 'error').length, 0);
  });

  it('never clobbers an existing AGENTS.md or settings file', () => {
    const root = scratch();
    writeFileSync(join(root, 'AGENTS.md'), '# Mine\n\nHouse style: tabs.\n');
    mkdirSync(join(root, '.claude'), { recursive: true });
    writeFileSync(
      join(root, '.claude', 'settings.json'),
      JSON.stringify({ env: { MINE: '1' }, hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }),
    );
    install(root);
    const agents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    assert.match(agents, /House style: tabs/);
    assert.match(agents, /plumbline:begin/);
    const settings = JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8'));
    assert.deepEqual(settings.env, { MINE: '1' });
    assert.ok(settings.hooks.PreToolUse, 'existing hook preserved');
    assert.ok(JSON.stringify(settings.hooks.SessionStart).includes(HOOK_MARKER));
  });

  it('writes a session hook that actually runs where it is installed', () => {
    const root = scratch();
    install(root);
    const settings = JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8'));
    const command = settings.hooks.SessionStart.at(-1).hooks[0].command;

    // The whole point of the hook is that it fires. A command naming a package
    // that is not reachable from this project would fail silently and leave the
    // project ungoverned while looking governed.
    assert.match(command, /plumb\.mjs context/);
    const resolved = /node\s+("[^"]+"|\S+)\s+context/.exec(command);
    assert.ok(resolved, 'hook invokes a concrete script path');
    const scriptPath = resolved[1].replace(/^"|"$/g, '');
    const absolute = isAbsolute(scriptPath) ? scriptPath : join(root, scriptPath);
    assert.ok(existsSync(absolute), `hook target must exist: ${absolute}`);

    const printed = execFileSync(process.execPath, [absolute, 'context'], { cwd: root, encoding: 'utf8' });
    assert.match(printed, /PLUMBLINE GOVERNANCE/);
  });

  it('omits the POSIX null redirect on Windows', () => {
    const root = scratch();
    assert.match(contextCommand(root, { win: false }), / 2>\/dev\/null \|\| plumb context$/);
    const windows = contextCommand(root, { win: true });
    assert.doesNotMatch(windows, /\/dev\/null/, 'a POSIX redirect would be passed to node as a literal argument');
    assert.match(windows, /\|\| plumb context$/, '|| works in cmd as well as POSIX shells');
  });

  it('prefers a project-local dependency over an absolute clone path', () => {
    const root = scratch();
    const local = join(root, 'node_modules', '@numanibnmazid', 'plumbline', 'bin');
    mkdirSync(local, { recursive: true });
    writeFileSync(join(local, 'plumb.mjs'), '// stand-in for an installed dependency\n');
    const command = contextCommand(root);
    assert.match(command, /^node node_modules\/@numanibnmazid\/plumbline\/bin\/plumb\.mjs context/);
    assert.doesNotMatch(command, /^node \//, 'a relative path keeps the hook portable for teammates');
  });

  it('replaces a hook written by an older release instead of stacking one', () => {
    const root = scratch();
    mkdirSync(join(root, '.claude'), { recursive: true });
    writeFileSync(
      join(root, '.claude', 'settings.json'),
      JSON.stringify({
        hooks: {
          SessionStart: [
            { hooks: [{ type: 'command', command: 'npx plumbline context' }] },
            { hooks: [{ type: 'command', command: 'echo owner-hook' }] },
          ],
        },
      }),
    );
    install(root);
    const settings = JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8'));
    const text = JSON.stringify(settings.hooks.SessionStart);
    assert.doesNotMatch(text, /npx plumbline context/, 'stale hook removed');
    assert.match(text, /echo owner-hook/, "owner's own hook preserved");
    assert.equal(text.split(HOOK_MARKER).length - 1, 1, 'exactly one governance hook');
  });

  it('does not duplicate its hook when init runs twice', () => {
    const root = scratch();
    install(root);
    install(root);
    const settings = readFileSync(join(root, '.claude', 'settings.json'), 'utf8');
    assert.equal(settings.split(HOOK_MARKER).length - 1, 1, 'hook not duplicated');
    assert.equal(readFileSync(join(root, 'AGENTS.md'), 'utf8').split('plumbline:begin').length - 1, 1);
  });

  it('--dry-run reports the plan and writes absolutely nothing', () => {
    const root = scratch();
    writeFileSync(join(root, 'AGENTS.md'), '# Mine\n\nHouse rules.\n');
    const before = readdirSync(root).sort();

    const plan = planInstall(root);
    assert.ok(plan.fresh);
    assert.ok(plan.actions.some((a) => a.item === 'plumbline.config.json' && a.action === 'would create'));
    assert.ok(
      plan.actions.some((a) => a.item === 'AGENTS.md' && /keeping your content/.test(a.action)),
      'says it will preserve an existing file rather than replace it',
    );
    assert.match(plan.hookCommand, /plumb\.mjs context/);

    assert.deepEqual(readdirSync(root).sort(), before, 'nothing created on disk');
    assert.ok(!existsSync(join(root, 'plumbline.config.json')));
    assert.equal(readFileSync(join(root, 'AGENTS.md'), 'utf8'), '# Mine\n\nHouse rules.\n');
  });

  it('--dry-run distinguishes an update from a fresh install', () => {
    const root = scratch();
    install(root);
    const plan = planInstall(root);
    assert.equal(plan.fresh, false);
    assert.ok(plan.actions.some((a) => a.item === 'plumbline.config.json' && /keep \(yours\)/.test(a.action)));
    assert.ok(plan.actions.some((a) => a.item === 'AGENTS.md' && /only its managed block/.test(a.action)));
  });

  it('installs slash commands into each tool that reads them', () => {
    const root = scratch();
    install(root);
    const names = commandNames();
    assert.ok(names.includes('/plumb-run'), 'ships a command to start a run');
    assert.ok(names.includes('/plumb-resume'), 'ships a command to resume one');

    for (const dir of ['.plumbline/commands', '.claude/commands', '.cursor/commands', '.codex/prompts']) {
      for (const name of names) {
        const file = join(root, dir, `${name.slice(1)}.md`);
        assert.ok(existsSync(file), `${file} installed`);
      }
    }
    // They must be usable as prompts, not just present.
    const body = readFileSync(join(root, '.claude', 'commands', 'plumb-run.md'), 'utf8');
    assert.match(body, /^---\ndescription: /, 'carries frontmatter the tool can index');
    assert.match(body, /\$ARGUMENTS/, 'accepts the request the owner types');
    assert.match(body, /\.plumbline\/core\//, 'points the agent at the rules');
  });

  it('converts commands to TOML for Gemini and keeps the prompt body', () => {
    const root = scratch();
    install(root);
    writeFileSync(
      join(root, 'plumbline.config.json'),
      JSON.stringify({ projectName: 'x', tools: { claude: true, cursor: true, codex: true, gemini: true } }),
    );
    upgrade(root);
    const toml = readFileSync(join(root, '.gemini', 'commands', 'plumb-run.toml'), 'utf8');
    assert.match(toml, /^description = "/, 'Gemini indexes on description');
    assert.ok(toml.includes('prompt = ' + '"'.repeat(3)), 'body carried as a TOML prompt');
    assert.doesNotMatch(toml, /^---$/m, 'markdown frontmatter stripped, not left in the prompt');
    assert.match(toml, /\$ARGUMENTS/);
  });

  it('survives a CRLF checkout, which is how Windows clones these files', () => {
    // Git checks templates out with CRLF on Windows. Reading them verbatim left
    // raw frontmatter inside the Gemini prompt and reported permanent drift on
    // files Plumbline had just written, so template reads are normalised.
    const crlf = readTemplate(join(PKG, 'src', 'templates', 'commands', 'plumb-run.md'));
    assert.doesNotMatch(crlf, /\r/, 'template reads are normalised to LF');

    const root = scratch();
    writeFileSync(
      join(root, 'plumbline.config.json'),
      JSON.stringify({ projectName: 'x', tools: { claude: true, cursor: false, codex: false, gemini: true } }),
    );
    install(root);
    const toml = readFileSync(join(root, '.gemini', 'commands', 'plumb-run.toml'), 'utf8');
    assert.doesNotMatch(toml, /^---/m, 'frontmatter stripped regardless of line endings');
    assert.doesNotMatch(readFileSync(join(root, '.claude', 'commands', 'plumb-run.md'), 'utf8'), /\r/);

    // And a second install must report no drift rather than rewriting forever.
    const drift = checkInstall(projectPaths(root), readConfig(join(root, 'plumbline.config.json'))).findings;
    assert.equal(drift.filter((f) => /hand-edited/.test(f.what)).length, 0, 'no phantom drift');
  });

  it('always writes a tool-neutral copy so any agent can follow them', () => {
    const root = scratch();
    writeFileSync(
      join(root, 'plumbline.config.json'),
      JSON.stringify({ projectName: 'x', tools: { claude: false, cursor: false, codex: false, gemini: false } }),
    );
    install(root);
    // Every tool switched off, yet the prompts must still exist for a tool that
    // has no command system at all.
    assert.ok(existsSync(join(root, '.plumbline', 'commands', 'plumb-run.md')));
    assert.match(readFileSync(join(root, 'AGENTS.md'), 'utf8'), /\.plumbline\/commands\//);
  });

  it('does not write commands for a tool that is switched off', () => {
    const root = scratch();
    install(root);
    writeFileSync(
      join(root, 'plumbline.config.json'),
      JSON.stringify({ projectName: 'x', tools: { claude: true, cursor: false, codex: true, gemini: false } }),
    );
    execFileSync('rm', ['-rf', join(root, '.cursor')]);
    upgrade(root);
    assert.ok(existsSync(join(root, '.claude', 'commands', 'plumb-run.md')));
    assert.ok(!existsSync(join(root, '.cursor', 'commands')), 'cursor disabled, so nothing written for it');
  });

  it('replaces a stale command body on upgrade', () => {
    const root = scratch();
    install(root);
    const file = join(root, '.claude', 'commands', 'plumb-check.md');
    writeFileSync(file, 'stale\n');
    upgrade(root);
    assert.match(readFileSync(file, 'utf8'), /plumb check --gates/, 'managed command restored');
  });

  it('upgrade restores managed rules and preserves the project layer', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const mine = join(paths.project, '90-mine.md');
    writeFileSync(mine, '# My rule\n');
    writeFileSync(join(paths.core, '00-golden-rules.md'), 'tampered\n');
    writeFileSync(paths.config, JSON.stringify({ projectName: 'keepme', mode: 'regular' }));

    const result = upgrade(root);
    assert.match(readFileSync(join(paths.core, '00-golden-rules.md'), 'utf8'), /Golden rules/);
    assert.ok(existsSync(mine), 'project rule survived');
    assert.equal(readConfig(paths.config).mode, 'regular', 'config untouched');
    assert.ok(result.to);
  });

  it('reports a hand-edited managed rule as drift', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    writeFileSync(join(paths.core, '40-budget.md'), '# edited\n');
    const findings = checkInstall(paths, readConfig(paths.config)).findings;
    assert.ok(findings.some((f) => /was hand-edited/.test(f.what)));
  });
});

describe('bridges', () => {
  it('replaces only the managed block on repeat writes', () => {
    const dir = scratch();
    const file = join(dir, 'AGENTS.md');
    writeFileSync(file, 'top matter\n');
    upsertBlock(file, 'first');
    upsertBlock(file, 'second');
    const text = readFileSync(file, 'utf8');
    assert.match(text, /top matter/);
    assert.match(text, /second/);
    assert.doesNotMatch(text, /first/);
    assert.equal(text.split('plumbline:begin').length - 1, 1);
  });

  it('refuses to merge invalid JSON rather than overwriting it', () => {
    const root = scratch();
    mkdirSync(join(root, '.claude'), { recursive: true });
    writeFileSync(join(root, '.claude', 'settings.json'), '{ not json');
    assert.throws(() => install(root), /not valid JSON/);
  });
});

describe('runs', () => {
  it('requires a goal, a valid slug, and a known mode', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    assert.throws(() => createRun(paths, { slug: 'Bad Slug', goal: 'x' }), /kebab-case/);
    assert.throws(() => createRun(paths, { slug: 'ok', goal: '' }), /needs a goal/);
    assert.throws(() => createRun(paths, { slug: 'ok', goal: 'x', mode: 'M9' }), /M0, M1, or M2/);
  });

  it('creates the documented layout and reads it back', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'export-fix', goal: 'Keep labels', ticket: 'D-1' });
    for (const file of ['manifest.json', 'checkpoint.md', 'journal.md', 'budget.jsonl', 'verification.jsonl']) {
      assert.ok(existsSync(join(dir, file)), `${file} created`);
    }
    assert.ok(!existsSync(join(dir, 'ATTENTION.md')), 'no attention file until needed');
    const runs = listRuns(paths);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].runId, runId);
    assert.equal(runs[0].state, 'active');
  });

  it('counts checkpoint progress per section', () => {
    const progress = parseCheckpoint(
      ['## Done', '- a', '- b', '## In flight', '- c', '## Not started', '- d', '- e', '- f'].join('\n'),
    );
    assert.deepEqual(progress, { done: 2, inflight: 1, notStarted: 3 });
  });

  it('parks on A1 and stops on A2', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'parked', goal: 'g' });
    // An A0 says "keep working", so it must not park the run or appear in the
    // digest as something awaiting the owner.
    writeAttention(dir, { level: 'A0', question: 'Noting a constraint', why: 'w', needed: 'nothing' });
    assert.equal(listRuns(paths)[0].state, 'active', 'an A0 is a note, not a blocker');
    assert.doesNotMatch(
      sessionDigest(paths, readConfig(paths.config)),
      /AWAITING OWNER: Noting a constraint/,
      'the digest carries questions, not notes',
    );
    writeAttention(dir, { level: 'A1', question: 'Which format first?', why: 'w', needed: 'pick one' });
    assert.equal(listRuns(paths)[0].state, 'parked');
    writeAttention(dir, { level: 'A2', question: 'Unsafe to continue', why: 'w', needed: 'decide' });
    assert.equal(listRuns(paths)[0].state, 'stopped');
    const entries = parseAttention(readFileSync(join(dir, 'ATTENTION.md'), 'utf8'));
    assert.deepEqual(entries.map((entry) => entry.level), ['A0', 'A1', 'A2']);
    assert.equal(entries[1].question, 'Which format first?');
    assert.equal(entries[1].needed, 'pick one');
  });
});

describe('session digest', () => {
  it('names both rule layers and demands the workflow in agentic mode', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const digest = sessionDigest(paths, readConfig(paths.config));
    assert.match(digest, /mode: agentic \| watchdog: on/);
    assert.match(digest, /Agentic mode is ACTIVE/);
    assert.match(digest, /00-golden-rules\.md/);
    assert.match(digest, /Project rules/);
  });

  it('softens for regular mode but keeps the rules mandatory', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const digest = sessionDigest(paths, normalizeConfig({ mode: 'regular' }));
    assert.match(digest, /Regular mode/);
    assert.match(digest, /MANDATORY, EVERY SESSION/);
  });

  it('surfaces an unfinished run and its blocking question', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'wip', goal: 'Finish the thing' });
    writeAttention(dir, { level: 'A1', question: 'Ship now?', why: 'w', needed: 'yes or no' });
    const digest = sessionDigest(paths, readConfig(paths.config));
    assert.match(digest, /UNFINISHED RUNS/);
    assert.match(digest, /AWAITING OWNER: Ship now\?/);
  });

  it('tells an ungoverned project what to run', () => {
    const root = scratch();
    const digest = sessionDigest(projectPaths(root), readConfig(join(root, 'plumbline.config.json')));
    assert.match(digest, /NO RULES INSTALLED/);
  });
});

describe('watchdog', () => {
  it('parses reset times, rolling past times to tomorrow', () => {
    const now = new Date('2026-07-30T10:00:00');
    assert.equal(new Date(parseResetAt('limit reached · resets 3pm', now)).getHours(), 15);
    assert.equal(new Date(parseResetAt('resets at 15:30', now)).getMinutes(), 30);
    const tomorrow = new Date(parseResetAt('resets 9am', now));
    assert.equal(tomorrow.getDate(), 31, 'a past time means tomorrow');
    assert.equal(parseResetAt('no time here', now), null);
  });

  it('refuses bypass flags and shell wrappers', () => {
    assert.throws(() => assertSafeCommand(['claude', '--dangerously-skip-permissions']), /permission bypass/);
    assert.throws(() => assertSafeCommand(['bash', '-c', 'x']), /pass the agent program/);
    assert.throws(() => assertSafeCommand([]), /explicit agent command/);
    assert.doesNotThrow(() => assertSafeCommand(['codex', 'exec']));
  });

  it('resumes after a usage limit and succeeds on the retry', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'limited', goal: 'Survive a limit' });

    // A fake agent: first call reports a usage limit, second call succeeds.
    const counter = join(dir, 'attempts.txt');
    const agent = join(root, 'fake-agent.mjs');
    const completion = join(dir, 'completion.json');
    writeFileSync(
      agent,
      [
        "import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';",
        `const counter = ${JSON.stringify(counter)};`,
        "const seen = existsSync(counter) ? readFileSync(counter, 'utf8').trim().split('\\n').length : 0;",
        "appendFileSync(counter, 'attempt\\n');",
        'if (seen === 0) {',
        "  process.stdout.write('Claude usage limit reached · resets 3pm\\n');",
        '  process.exit(1);',
        '}',
        // A real agent signals completion; the supervisor keeps going without it.
        `writeFileSync(${JSON.stringify(completion)}, JSON.stringify({ completedAt: 'now', gates: 'passed' }));`,
        "process.stdout.write('done\\n');",
        'process.exit(0);',
      ].join('\n'),
    );

    const logs = [];
    const code = await watch(paths, readConfig(paths.config), runId, [process.execPath, agent], {
      resetMarginMs: 0,
      jitterMaxMs: 0,
      minWaitMs: 5,
      now: () => new Date('2026-07-30T14:59:59'),
      random: () => 0,
      log: (line) => logs.push(line),
    });

    assert.equal(code, 0, 'watchdog reported durable success');
    assert.equal(readFileSync(counter, 'utf8').trim().split('\n').length, 2, 'agent ran twice');
    assert.match(logs.join('\n'), /usage limit hit/);
    assert.match(readFileSync(join(dir, 'journal.md'), 'utf8'), /usage limit/);
    assert.match(readFileSync(join(dir, 'agent-output.log'), 'utf8'), /usage limit reached/);

    // The resume must be countable afterwards, or the statistic that claims to
    // report resumes is decorative.
    const run = listRuns(paths).find((candidate) => candidate.runId === runId);
    assert.equal(run.resumes, 1, 'resume recorded on the run');
    assert.equal(runStats([run]).resumes7d, 1, 'resume counted in statistics');
  });

  it('keeps going across many usage limits rather than exhausting a restart budget', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'marathon', goal: 'Survive many limits' });
    const counter = join(dir, 'attempts.txt');
    const agent = join(root, 'marathon-agent.mjs');
    writeFileSync(
      agent,
      [
        "import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';",
        `const counter = ${JSON.stringify(counter)};`,
        "const seen = existsSync(counter) ? readFileSync(counter, 'utf8').trim().split('\\n').length : 0;",
        "appendFileSync(counter, 'attempt\\n');",
        // Twelve limits in a row: far past the old five-restart budget.
        'if (seen < 12) {',
        "  process.stdout.write('usage limit reached\\n');",
        '  process.exit(1);',
        '}',
        `writeFileSync(${JSON.stringify(join(dir, 'completion.json'))}, '{"done":true}');`,
        'process.exit(0);',
      ].join('\n'),
    );

    const code = await watch(paths, readConfig(paths.config), runId, [process.execPath, agent], {
      resetMarginMs: 0,
      jitterMaxMs: 0,
      minWaitMs: 1,
      defaultBackoffMs: 1,
      log: () => {},
    });
    assert.equal(code, 0, 'ran to completion');
    assert.equal(readFileSync(counter, 'utf8').trim().split('\n').length, 13, 'survived 12 limits');
    const run = listRuns(paths).find((r) => r.runId === runId);
    assert.equal(run.state, 'complete');
    assert.equal(run.resumes, 12, 'every resume recorded');
  });

  it('infers completion when the backlog empties without a signal', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'forgetful', goal: 'Forget to signal' });
    // The agent finishes the backlog but never writes completion.json.
    writeFileSync(
      join(dir, 'checkpoint.md'),
      ['## Goal', 'x', '## Done', '- a', '- b', '## In flight', '', '## Not started', ''].join('\n'),
    );
    const agent = join(root, 'quiet-agent.mjs');
    writeFileSync(agent, 'process.exit(0);\n');

    const code = await watch(paths, readConfig(paths.config), runId, [process.execPath, agent], {
      minWaitMs: 1,
      log: () => {},
    });
    assert.equal(code, 0);
    const completion = JSON.parse(readFileSync(join(dir, 'completion.json'), 'utf8'));
    assert.equal(completion.inferred, true, 'recorded as inferred, not claimed');
    assert.equal(completion.unitsDone, 2);
  });

  it('stops when the run raises an A2 mid-flight', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'escalates', goal: 'Escalate and stop' });
    const agent = join(root, 'escalating-agent.mjs');
    writeFileSync(
      agent,
      [
        "import { appendFileSync } from 'node:fs';",
        `appendFileSync(${JSON.stringify(join(dir, 'ATTENTION.md'))}, '\\n## [A2] Unsafe to continue   2026-07-30 10:00:00\\nWHY IT MATTERS: probe\\nNEEDED FROM YOU: decide\\n');`,
        'process.exit(0);',
      ].join('\n'),
    );
    const code = await watch(paths, readConfig(paths.config), runId, [process.execPath, agent], {
      minWaitMs: 1,
      log: () => {},
    });
    assert.equal(code, 2, 'stopped for owner attention');
    assert.equal(listRuns(paths).find((r) => r.runId === runId).state, 'stopped');
  });

  it('writes a heartbeat so the dashboard can show liveness', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'beating', goal: 'Emit a heartbeat' });
    const agent = join(root, 'beat-agent.mjs');
    writeFileSync(agent, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(join(dir, 'completion.json'))}, '{}');\nprocess.exit(0);\n`);
    await watch(paths, readConfig(paths.config), runId, [process.execPath, agent], { minWaitMs: 1, log: () => {} });
    const beat = JSON.parse(readFileSync(join(dir, 'heartbeat.json'), 'utf8'));
    assert.equal(beat.state, 'complete');
    assert.ok(beat.attempt >= 1);
  });

  it('records a ledger line per attempt so the ceilings have something to read', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'ledger', goal: 'Record spend' });
    const agent = join(root, 'usage-agent.mjs');
    writeFileSync(
      agent,
      [
        "import { writeFileSync } from 'node:fs';",
        "process.stdout.write('total tokens: 12,500  total cost: $0.42\\n');",
        `writeFileSync(${JSON.stringify(join(dir, 'completion.json'))}, '{}');`,
        'process.exit(0);',
      ].join('\n'),
    );
    await watch(paths, readConfig(paths.config), runId, [process.execPath, agent], { minWaitMs: 1, log: () => {} });

    const ledger = readFileSync(join(dir, 'budget.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(ledger.length, 1, 'one line per attempt');
    assert.equal(ledger[0].tokens, 12500, 'tokens parsed from the agent output');
    assert.equal(ledger[0].costUsd, 0.42, 'cost parsed from the agent output');
    const run = listRuns(paths).find((r) => r.runId === runId);
    assert.equal(run.budget.spentUsd, 0.42);
    assert.equal(run.budget.costRecorded, true);
    assert.equal(run.attempts, 1);
  });

  it('stops at the iteration ceiling even when no cost was ever recorded', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'capped', goal: 'Hit the iteration ceiling' });
    // Exits cleanly but never finishes the backlog, so without a ceiling this
    // would relaunch forever — and it never prints usage, so cost stays unknown.
    const agent = join(root, 'endless-agent.mjs');
    writeFileSync(agent, 'process.exit(0);\n');
    const config = { ...readConfig(paths.config) };
    config.budgets = { ...config.budgets, maxIterations: 3, maxCostUsd: 0 };

    const code = await watch(paths, config, runId, [process.execPath, agent], { minWaitMs: 1, log: () => {} });
    assert.equal(code, 2, 'stopped at a ceiling rather than looping');
    const run = listRuns(paths).find((r) => r.runId === runId);
    assert.equal(run.attempts, 3);
    assert.equal(run.budget.costRecorded, false, 'honest that cost was never recorded');
    assert.match(readFileSync(join(dir, 'ATTENTION.md'), 'utf8'), /iteration ceiling/);
  });

  it('stops with an A2 after repeated non-limit failures', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'broken', goal: 'Fail twice' });
    const agent = join(root, 'always-fails.mjs');
    writeFileSync(agent, "process.stderr.write('boom\\n'); process.exit(2);\n");

    const code = await watch(paths, readConfig(paths.config), runId, [process.execPath, agent], {
      minWaitMs: 5,
      crashBackoffMs: 1,
      maxConsecutiveFailures: 3,
      log: () => {},
    });
    assert.equal(code, 3);
    const attention = parseAttention(readFileSync(join(dir, 'ATTENTION.md'), 'utf8'));
    assert.equal(attention[0].level, 'A2');
    assert.equal(listRuns(paths)[0].state, 'stopped');
  });

  it('refuses to relaunch a run already stopped for attention', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'halted', goal: 'g' });
    writeAttention(dir, { level: 'A2', question: 'stop', why: 'w', needed: 'decide' });
    await assert.rejects(
      watch(paths, readConfig(paths.config), runId, [process.execPath, '-e', 'process.exit(0)'], { log: () => {} }),
      /owner attention/,
    );
  });
});

describe('dashboard state', () => {
  it('shapes the payload the front-end expects', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    writeFileSync(
      paths.config,
      JSON.stringify({ projectName: 'demo', gates: [{ name: 'tests', command: ['npm', 'test'] }] }),
    );
    const config = readConfig(paths.config);
    createRun(paths, { slug: 'shape', goal: 'Check the shape', ticket: 'D-2' });
    const state = buildState(paths, config);

    assert.equal(state.config.projectName, 'demo');
    assert.equal(state.config.mode, 'agentic');
    assert.ok(state.config.rules.core >= 10);
    assert.ok(state.config.rules.project >= 3);
    assert.equal(state.runs.length, 1);
    assert.equal(state.runs[0].ticket, 'D-2');
    assert.ok(state.runs[0].progress, 'progress present');
    assert.ok(state.runs[0].budget, 'budget present');
    assert.ok(Array.isArray(state.runs[0].attention));
    assert.equal(state.runs[0].dir, undefined, 'absolute paths are not exposed');
    assert.ok(state.docs.some((doc) => doc.path.endsWith('WORKFLOW.md')));
    assert.ok(state.stats.runs7d >= 1);
    assert.ok(state.version.current);
  });
});

describe('dashboard across projects', () => {
  it('carries every registered project with its runs in full', () => {
    const a = scratch();
    const b = scratch();
    install(a);
    install(b);
    const pathsA = projectPaths(a);
    const { dir } = createRun(pathsA, { slug: 'here', goal: 'Local work' });
    const runB = createRun(projectPaths(b), { slug: 'there', goal: 'Remote work' });
    writeAttention(runB.dir, {
      level: 'A2',
      question: 'Stop and ask?',
      why: 'probe',
      needed: 'a decision',
    });
    assert.ok(existsSync(dir));

    const state = buildState(pathsA, readConfig(pathsA.config));
    const names = state.projects.map((p) => p.path);
    assert.ok(names.includes(a), 'current project present');
    assert.ok(names.includes(b), 'other project present');

    const current = state.projects.find((p) => p.path === a);
    assert.equal(current.current, true, 'current project is flagged');

    const other = state.projects.find((p) => p.path === b);
    // A run stopped on an A2 in another project is the single most important
    // thing the dashboard can show, so it must arrive with full detail.
    assert.equal(other.current, false);
    assert.equal(other.runs.length, 1);
    assert.equal(other.runs[0].state, 'stopped');
    assert.equal(other.runs[0].attention[0].level, 'A2');
    assert.ok(other.config.mode, 'config travels with it');
    assert.ok(other.stats, 'stats travel with it');
    assert.equal(other.runs[0].dir, undefined, 'absolute run paths are not exposed');
  });

  it('reports an unreadable project rather than hiding it', () => {
    const gone = scratch();
    install(gone);
    execFileSync('rm', ['-rf', gone]);
    const here = scratch();
    install(here);
    const state = buildState(projectPaths(here), readConfig(join(here, 'plumbline.config.json')));
    const entry = state.projects.find((p) => p.path === gone);
    assert.ok(entry, 'a deleted project still appears');
    assert.match(entry.unreadable, /gone|installed/);
  });
});

describe('dashboard assets', () => {
  it('serves the app and the vendored view layer, and nothing else', async () => {
    const index = assetIndex();
    assert.ok(index.has('/app/main.js'), 'entry module');
    assert.ok(index.has('/app/app.css'), 'stylesheet');
    assert.ok(index.has('/app/views/runs.js'), 'nested view modules are reachable');
    assert.ok(index.has('/vendor/preact.js'), 'view layer');
    for (const route of index.keys()) {
      assert.match(route, /^\/(app|vendor)\/[\w./-]+\.(js|css)$/, `${route} is inside the served tree`);
    }

    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const port = 7413;
    const server = await startDashboard(paths, readConfig(paths.config), { port });
    try {
      const page = await fetch(server.url);
      const policy = page.headers.get('content-security-policy');
      // The page carries no inline script now, so the stricter policy holds.
      assert.match(policy, /script-src 'self'/);
      assert.doesNotMatch(policy, /script-src[^;]*unsafe-inline/);

      const module = await fetch(`${server.url}/app/main.js`);
      assert.equal(module.status, 200);
      assert.match(module.headers.get('content-type'), /text\/javascript/);

      // An allowlist cannot be walked out of, encoded or not.
      for (const attempt of ['/app/../../package.json', '/app/%2e%2e/%2e%2e/package.json', '/vendor/../../../etc/passwd']) {
        assert.equal((await fetch(`${server.url}${attempt}`)).status, 404, attempt);
      }
    } finally {
      server.close();
    }
  });

  it('pins the vendored bundle and keeps it free of runtime code generation', () => {
    const bundle = readFileSync(join(PKG, 'dash', 'vendor', 'preact.js'), 'utf8');
    // `script-src 'self'` without `unsafe-eval` is only honest if the bundle
    // never builds a function from a string.
    assert.doesNotMatch(bundle, /new Function|\beval\(/);
    assert.match(bundle, /export\{[^}]*\bhtml\b/, 'exports the tagged-template entry point');
  });
});

describe('dashboard document writes', () => {
  const save = async (server, body, headers = {}) => {
    const res = await fetch(`${server.url}/api/doc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  it('treats the workflow manual as managed, because upgrade overwrites it', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const port = 7414;
    const server = await startDashboard(paths, readConfig(paths.config), { port });
    const origin = { Origin: `http://127.0.0.1:${port}` };
    try {
      for (const path of ['.plumbline/WORKFLOW.md', '.plumbline/core/00-golden-rules.md']) {
        const loaded = await (await fetch(`${server.url}/api/doc?path=${encodeURIComponent(path)}`)).json();
        assert.equal(loaded.managed, true, `${path} is replaced on upgrade`);
        const refused = await save(server, { path, markdown: 'tampered' }, origin);
        assert.equal(refused.status, 409, `${path} needs an acknowledgement`);
        assert.equal(readFileSync(join(root, path), 'utf8').includes('tampered'), false, 'nothing was written');
      }

      // The owner's own layer is theirs: no warning, and the edit lands.
      const mine = '.plumbline/project/00-README.md';
      const loaded = await (await fetch(`${server.url}/api/doc?path=${encodeURIComponent(mine)}`)).json();
      assert.equal(loaded.managed, false);
      const saved = await save(server, { path: mine, markdown: '# mine\n', baseHash: loaded.hash }, origin);
      assert.equal(saved.status, 200);
      assert.equal(readFileSync(join(root, mine), 'utf8'), '# mine\n');

      // A stale hash is a conflict, not a silent overwrite: agents write here
      // constantly while a browser tab sits open.
      const stale = await save(server, { path: mine, markdown: 'x', baseHash: loaded.hash }, origin);
      assert.equal(stale.status, 409);
      assert.match(stale.body.error, /changed on disk/);
    } finally {
      server.close();
    }
  });
});

describe('dashboard settings writes', () => {
  const post = async (server, body, headers = {}) => {
    const res = await fetch(`${server.url}/api/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  it('accepts an owner edit, refuses everything it should, and never touches gates', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    writeFileSync(
      paths.config,
      JSON.stringify({ projectName: 'edit-me', gates: [{ name: 'tests', command: ['npm', 'test'] }] }, null, 2),
    );
    const config = readConfig(paths.config);
    const port = 7411;
    const server = await startDashboard(paths, config, { port });
    const origin = { Origin: `http://127.0.0.1:${port}` };
    try {
      // A page on another origin can reach loopback, so the write path checks.
      assert.equal((await post(server, { config: { mode: 'regular' } }, { Origin: 'http://evil.test' })).status, 403);
      assert.equal((await post(server, { config: { mode: 'regular' } })).status, 403, 'no origin is refused');

      // Gate commands are executed by the gate runner, so HTTP must never define one.
      const gates = await post(server, { config: { gates: [{ name: 'x', command: ['echo', 'hi'] }] } }, origin);
      assert.equal(gates.status, 403);
      assert.match(gates.body.error, /file-only/);

      // Invalid values are rejected rather than silently normalised onto disk.
      const bad = await post(server, { config: { mode: 'wide-open' } }, origin);
      assert.equal(bad.status, 400);
      assert.ok(bad.body.problems.length > 0);

      assert.equal((await post(server, { project: '/etc', config: { mode: 'regular' } }, origin)).status, 403);

      const ok = await post(server, { config: { mode: 'regular', budgets: { maxHours: 9 } } }, origin);
      assert.equal(ok.status, 200);
      assert.equal(ok.body.saved, true);

      const onDisk = JSON.parse(readFileSync(paths.config, 'utf8'));
      assert.equal(onDisk.mode, 'regular', 'the edit reached disk');
      assert.equal(onDisk.budgets.maxHours, 9);
      assert.deepEqual(onDisk.gates, [{ name: 'tests', command: ['npm', 'test'] }], 'gates survived untouched');
      assert.equal(onDisk.projectName, 'edit-me', 'unmanaged fields survived');
    } finally {
      server.close();
    }
  });

  it('serves another project\'s docs only when the registry knows it', async () => {
    const here = scratch();
    const there = scratch();
    install(here);
    install(there);
    const paths = projectPaths(here);
    const port = 7412;
    const server = await startDashboard(paths, readConfig(paths.config), { port });
    try {
      const good = await fetch(
        `${server.url}/api/doc?project=${encodeURIComponent(there)}&path=.plumbline/core/60-attention.md`,
      );
      assert.equal(good.status, 200);
      assert.match((await good.json()).markdown, /Owner attention/);

      const unknown = await fetch(`${server.url}/api/doc?project=/etc&path=.plumbline/core/x.md`);
      assert.equal(unknown.status, 403, 'an unregistered project is refused');

      const traversal = await fetch(
        `${server.url}/api/doc?project=${encodeURIComponent(there)}&path=../../../etc/passwd`,
      );
      assert.equal(traversal.status, 403, 'traversal out of the governance directory is refused');
    } finally {
      server.close();
    }
  });

  it('a project-scoped dashboard refuses to reach other projects', async () => {
    const here = scratch();
    const there = scratch();
    install(here);
    install(there);
    const paths = projectPaths(here);
    const port = 7413;
    const server = await startDashboard(paths, readConfig(paths.config), { port, scope: 'project' });
    try {
      const state = await (await fetch(`${server.url}/api/state`)).json();
      assert.equal(state.scope, 'project');
      assert.equal(state.projects.length, 1, 'only this project is reported');
      assert.equal(state.projects[0].current, true);

      const other = await fetch(`${server.url}/api/doc?project=${encodeURIComponent(there)}&path=.plumbline/core/60-attention.md`);
      assert.equal(other.status, 403);
    } finally {
      server.close();
    }
  });
});

describe('editing documents from the dashboard', () => {
  const post = async (server, body, headers = {}) => {
    const res = await fetch(`${server.url}/api/doc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  it('saves a project rule, and refuses everything it should', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const port = 7421;
    const server = await startDashboard(paths, readConfig(paths.config), { port });
    const origin = { Origin: `http://127.0.0.1:${port}` };
    const docPath = '.plumbline/project/00-README.md';
    try {
      const read = await (await fetch(`${server.url}/api/doc?path=${encodeURIComponent(docPath)}`)).json();
      assert.ok(read.hash, 'a read hands back the hash an edit is based on');
      assert.equal(read.managed, false, 'the project layer is not managed');

      assert.equal((await post(server, { path: docPath, markdown: 'x' }, { Origin: 'http://evil.test' })).status, 403);
      assert.equal((await post(server, { path: docPath, markdown: 'x' })).status, 403, 'no origin refused');
      assert.equal((await post(server, { path: 'README.md', markdown: 'x' }, origin)).status, 403, 'outside the governance dir');
      assert.equal(
        (await post(server, { path: '.plumbline/../../escape.md', markdown: 'x' }, origin)).status,
        403,
        'traversal refused',
      );

      // The file may change under the browser while an agent works.
      const stale = await post(server, { path: docPath, markdown: 'x', baseHash: 'deadbeef' }, origin);
      assert.equal(stale.status, 409);
      assert.match(stale.body.error, /changed on disk/);

      const saved = await post(server, { path: docPath, markdown: '# Mine\n', baseHash: read.hash }, origin);
      assert.equal(saved.status, 200);
      assert.equal(readFileSync(join(root, docPath), 'utf8'), '# Mine\n', 'the edit reached disk');
    } finally {
      server.close();
    }
  });

  it('will not silently create drift in a managed rule', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const port = 7422;
    const server = await startDashboard(paths, readConfig(paths.config), { port });
    const origin = { Origin: `http://127.0.0.1:${port}` };
    const corePath = '.plumbline/core/00-golden-rules.md';
    const before = readFileSync(join(root, corePath), 'utf8');
    try {
      const blocked = await post(server, { path: corePath, markdown: 'tampered\n' }, origin);
      assert.equal(blocked.status, 409);
      assert.equal(blocked.body.managed, true);
      assert.match(blocked.body.hint, /project/, 'it points at where lasting rules belong');
      assert.equal(readFileSync(join(root, corePath), 'utf8'), before, 'nothing written without acknowledgement');

      // Refusing outright would push people to edit it outside the tool, where
      // nothing warns them at all — so an explicit acknowledgement is allowed.
      const forced = await post(
        server,
        { path: corePath, markdown: 'tampered\n', acknowledgeManaged: true },
        origin,
      );
      assert.equal(forced.status, 200);
      assert.equal(forced.body.managed, true);
      assert.equal(readFileSync(join(root, corePath), 'utf8'), 'tampered\n');

      // And the drift is still reported, so it cannot pass unnoticed.
      const findings = checkInstall(paths, readConfig(paths.config)).findings;
      assert.ok(findings.some((f) => /hand-edited/.test(f.what)));
    } finally {
      server.close();
    }
  });
});

describe('built-in agents', () => {
  it('installs every worker role to each tool that has a subagent format', () => {
    const root = scratch();
    writeFileSync(
      join(root, 'plumbline.config.json'),
      JSON.stringify({ projectName: 'x', tools: { claude: true, cursor: true, codex: true, gemini: true } }),
    );
    install(root);
    const catalog = agentCatalog();
    const workers = catalog.filter((agent) => agent.spawnable).map((agent) => agent.name);
    assert.ok(workers.includes('reviewer') && workers.includes('verifier') && workers.includes('implementer'));

    // The neutral copy carries every role, including the ones that are never spawned.
    for (const agent of catalog) {
      assert.ok(existsSync(join(root, '.plumbline', 'agents', `${agent.name}.md`)), agent.name);
    }
    for (const dir of ['.claude/agents', '.cursor/agents', '.gemini/agents']) {
      for (const name of workers) assert.ok(existsSync(join(root, dir, `${name}.md`)), `${dir}/${name}.md`);
    }
    // Codex takes TOML with the prompt in developer_instructions, not a body.
    const toml = readFileSync(join(root, '.codex', 'agents', 'reviewer.toml'), 'utf8');
    assert.match(toml, /^name = "reviewer"/m);
    assert.match(toml, /developer_instructions = """/);
    assert.doesNotMatch(toml, /^---$/m, 'frontmatter stripped, not left in the prompt');
  });

  it('never offers the orchestrator as something to spawn', () => {
    // It is the accountable parent of a run. Spawning one underneath the
    // accountable parent creates a second one at depth three, which is the
    // shape 30-orchestration.md forbids — so the tools are never shown it.
    const root = scratch();
    writeFileSync(
      join(root, 'plumbline.config.json'),
      JSON.stringify({ projectName: 'x', tools: { claude: true, cursor: true, codex: true, gemini: true } }),
    );
    install(root);
    const neutral = agentCatalog().filter((agent) => !agent.spawnable).map((agent) => agent.name);
    assert.deepEqual(neutral, ['orchestrator'], 'orchestrator is the neutral role');

    assert.ok(existsSync(join(root, '.plumbline', 'agents', 'orchestrator.md')), 'the role file still ships');
    for (const dir of ['.claude/agents', '.cursor/agents', '.gemini/agents']) {
      assert.equal(existsSync(join(root, dir, 'orchestrator.md')), false, `${dir} must not offer it`);
    }
    assert.equal(existsSync(join(root, '.codex', 'agents', 'orchestrator.toml')), false);
  });

  it('keeps every reviewing role unable to write', () => {
    // The property that makes an independent review worth anything is that the
    // reviewer did not write the code, and a role that could edit would erase
    // it. Authoring roles are named here so adding a write tool to a reviewer
    // fails rather than passes quietly.
    const AUTHORS = new Set(['implementer', 'debugger']);
    for (const agent of agentCatalog()) {
      if (AUTHORS.has(agent.name)) {
        assert.equal(agent.writes, true, `${agent.name} exists to change code`);
        continue;
      }
      assert.equal(agent.writes, false, `${agent.name} must not have write tools`);
    }
  });

  it("translates the tool allowlist into Cursor's own schema", () => {
    // Cursor has no `tools` field: a subagent inherits every tool the parent
    // has, and writes are restricted by `readonly` instead. Shipping the
    // canonical file verbatim meant every role documented as read-only could
    // in fact edit the repository.
    const root = scratch();
    writeFileSync(join(root, 'plumbline.config.json'), JSON.stringify({ projectName: 'x', tools: { cursor: true } }));
    install(root);
    for (const agent of agentCatalog().filter((entry) => entry.spawnable)) {
      const body = readFileSync(join(root, '.cursor', 'agents', `${agent.name}.md`), 'utf8');
      assert.match(body, new RegExp(`^readonly: ${agent.writes ? 'false' : 'true'}$`, 'm'), agent.name);
    }
  });

  it('maps a role tier onto each tool, and never invents a model id', () => {
    // A stale model identifier does not degrade — the agent fails to start —
    // so a tier the owner has not mapped must produce no `model` line at all.
    const root = scratch();
    writeFileSync(
      join(root, 'plumbline.config.json'),
      JSON.stringify({ projectName: 'x', tools: { claude: true, cursor: true, codex: true } }),
    );
    install(root);
    for (const dir of ['.claude/agents', '.cursor/agents']) {
      const body = readFileSync(join(root, dir, 'explorer.md'), 'utf8');
      assert.doesNotMatch(body, /^model:/m, 'no mapping means no model line');
      assert.doesNotMatch(body, /^tier:/m, 'tier is our own field, not a tool field');
    }
    assert.doesNotMatch(readFileSync(join(root, '.codex', 'agents', 'explorer.toml'), 'utf8'), /^model = /m);
    // The neutral copy keeps the tier: an agent adopting the role inline can
    // read the mapping itself.
    assert.match(readFileSync(join(root, '.plumbline', 'agents', 'explorer.md'), 'utf8'), /^tier: cheap$/m);

    writeFileSync(
      join(root, 'plumbline.config.json'),
      JSON.stringify({
        projectName: 'x',
        tools: { claude: true, cursor: true, codex: true },
        models: { cheap: 'test-cheap-1', strong: 'test-strong-1' },
      }),
    );
    upgrade(root);
    for (const dir of ['.claude/agents', '.cursor/agents']) {
      assert.match(readFileSync(join(root, dir, 'explorer.md'), 'utf8'), /^model: test-cheap-1$/m, dir);
      assert.match(readFileSync(join(root, dir, 'planner.md'), 'utf8'), /^model: test-strong-1$/m, dir);
      // `standard` was left unmapped, so those roles still inherit.
      assert.doesNotMatch(readFileSync(join(root, dir, 'implementer.md'), 'utf8'), /^model:/m);
    }
    assert.match(readFileSync(join(root, '.codex', 'agents', 'planner.toml'), 'utf8'), /^model = "test-strong-1"$/m);
  });

  it('names the neutral copy in AGENTS.md for tools without subagents', () => {
    const root = scratch();
    install(root);
    const bridge = readFileSync(join(root, 'AGENTS.md'), 'utf8');
    assert.match(bridge, /\.plumbline\/agents\//);
    assert.match(bridge, /orchestrator/, 'the session is told which role it holds');
  });
});

describe('lessons that outlive the run', () => {
  const promote = async (server, body, headers = {}) => {
    const res = await fetch(`${server.url}/api/lesson`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) };
  };

  it('a run proposes and only the owner promotes', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const run = createRun(paths, { slug: 'learn', goal: 'g' });
    appendLesson(run.dir, { text: 'these tests need a live database', why: 'lost an hour' });

    const port = 7415;
    const server = await startDashboard(paths, readConfig(paths.config), { port });
    const origin = { Origin: `http://127.0.0.1:${port}` };
    try {
      // Nothing an agent records reaches the rule surface by itself.
      const target = join(root, '.plumbline', 'project', '50-lessons.md');
      assert.equal(existsSync(target), false, 'recording alone changes no rule');

      assert.equal((await promote(server, { runId: run.runId, index: 0 }, { Origin: 'http://evil.test' })).status, 403);
      assert.equal((await promote(server, { runId: run.runId, index: 0 })).status, 403, 'no origin is refused');
      // A run id indexes a directory, so it is validated rather than trusted.
      assert.equal((await promote(server, { runId: '../../etc', index: 0 }, origin)).status, 400);
      assert.equal((await promote(server, { runId: run.runId, index: 9 }, origin)).status, 404);

      const ok = await promote(server, { runId: run.runId, index: 0 }, origin);
      assert.equal(ok.status, 200);
      const written = readFileSync(target, 'utf8');
      assert.match(written, /these tests need a live database/);
      assert.match(written, /\*\*Why:\*\* lost an hour/);
      assert.equal(readLessons(run.dir)[0].promoted, true);

      // Promoting twice would duplicate the entry.
      assert.equal((await promote(server, { runId: run.runId, index: 0 }, origin)).status, 409);
    } finally {
      server.close();
    }
  });

  it('leaves the promoted file entirely to the owner', () => {
    // It lives in the project layer, so upgrade must never touch it.
    const root = scratch();
    install(root);
    const file = join(root, '.plumbline', 'project', '50-lessons.md');
    writeFileSync(file, '# mine\n\nhand-edited\n');
    upgrade(root);
    assert.equal(readFileSync(file, 'utf8'), '# mine\n\nhand-edited\n');
  });
});

describe('what a run changed', () => {
  it('reports its own diff, and refuses a path git did not report', async () => {
    const root = scratch();
    execFileSync('git', ['init', '-q'], { cwd: root });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
    writeFileSync(join(root, 'kept.txt'), 'before\n');
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'base'], { cwd: root });

    install(root);
    const paths = projectPaths(root);
    const run = createRun(paths, { slug: 'diffs', goal: 'g' });
    // The starting commit is what makes "what did this run change" answerable
    // at all, rather than "what is uncommitted right now".
    assert.match(run.manifest.baseCommit, /^[0-9a-f]{40}$/);

    writeFileSync(join(root, 'kept.txt'), 'after\n');
    // Only this file, so the summary is about the run's work rather than the
    // governance surface the install wrote.
    execFileSync('git', ['add', 'kept.txt'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'work'], { cwd: root });

    const port = 7416;
    const server = await startDashboard(paths, readConfig(paths.config), { port });
    try {
      const list = await (await fetch(`${server.url}/api/diff?runId=${run.runId}`)).json();
      assert.equal(list.baseKnown, true);
      assert.ok(list.files.some((entry) => entry.path === 'kept.txt'), 'the changed file is listed');
      assert.match(list.summary, /1 file changed/);
      assert.equal(list.files.length, 1, 'uncommitted install files are not the run\'s diff');

      const patch = await (await fetch(`${server.url}/api/diff?runId=${run.runId}&file=kept.txt`)).json();
      assert.match(patch.patch, /-before/);
      assert.match(patch.patch, /\+after/);

      // A path from the query string must never become a git argument.
      const sneaky = await fetch(`${server.url}/api/diff?runId=${run.runId}&file=${encodeURIComponent('../../../etc/passwd')}`);
      assert.equal(sneaky.status, 404);
      assert.equal((await fetch(`${server.url}/api/diff?runId=..%2F..%2Fetc`)).status, 400);
    } finally {
      server.close();
    }
  });
});

describe('the stop guard', () => {
  const finished = (dir, evidence) =>
    writeFileSync(join(dir, 'completion.json'), JSON.stringify(evidence ? { evidence } : { evidence: 'gates' }));

  it('blocks only on completion claimed without gate evidence', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const config = { ...readConfig(paths.config), gates: [{ name: 'tests', command: ['npm', 'test'] }] };
    const run = createRun(paths, { slug: 'guarded', goal: 'g' });

    // Off by default: it can refuse to end a turn, which is not something to
    // switch on in someone's project uninvited.
    assert.equal(readConfig(paths.config).guard, 'off');
    finished(run.dir);
    assert.equal(stopGuard(paths, { ...config, guard: 'off' }).block, false, 'off means off');

    const on = { ...config, guard: 'on' };
    const blocked = stopGuard(paths, on);
    assert.equal(blocked.block, true);
    assert.match(blocked.message, /no passing gate/);
    assert.match(blocked.message, /plumb run gate/, 'it says what to type');

    // Recording a passing gate is one of the two honest ways out.
    appendVerification(run.dir, { gate: 'tests', ok: true });
    assert.equal(stopGuard(paths, on).block, false);
  });

  it('does not block a failing gate, an open run, or an inferred completion', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const on = { ...readConfig(paths.config), guard: 'on', gates: [{ name: 'tests', command: ['npm', 'test'] }] };

    // An open run claims nothing, so there is nothing to contradict.
    const open = createRun(paths, { slug: 'open', goal: 'g' });
    appendVerification(open.dir, { gate: 'tests', ok: false });
    assert.equal(stopGuard(paths, on).block, false, 'a red gate is a work problem, not a lie');

    // The supervisor inferring completion is not a claim about gates. The shape
    // asserted here is the one watchdog.mjs actually writes — testing a shape
    // nothing produces let the guard block the exact case it exists to allow.
    const inferred = createRun(paths, { slug: 'inferred', goal: 'g' });
    writeFileSync(
      join(inferred.dir, 'completion.json'),
      JSON.stringify({ completedAt: '2026-07-31 00:00:00', inferred: true, reason: 'empty backlog' }),
    );
    assert.equal(stopGuard(paths, on).block, false);

    // The older `evidence: "inferred"` shape still passes, so a run recorded by
    // a previous release does not start blocking after an upgrade.
    const legacy = createRun(paths, { slug: 'legacy-inferred', goal: 'g' });
    finished(legacy.dir, 'inferred');
    assert.equal(stopGuard(paths, on).block, false);
  });

  it('installs and removes the Stop hook with the switch', () => {
    const root = scratch();
    install(root);
    const settingsFile = join(root, '.claude', 'settings.json');
    // Default off: no hook that could refuse to end a turn.
    assert.equal(JSON.parse(readFileSync(settingsFile, 'utf8')).hooks.Stop, undefined);

    const config = JSON.parse(readFileSync(join(root, 'plumbline.config.json'), 'utf8'));
    writeFileSync(join(root, 'plumbline.config.json'), JSON.stringify({ ...config, guard: 'on' }));
    upgrade(root);
    const withGuard = JSON.parse(readFileSync(settingsFile, 'utf8'));
    assert.ok(JSON.stringify(withGuard.hooks.Stop).includes('guard stop'));

    // Switching it off has to actually remove it, not leave it installed.
    writeFileSync(join(root, 'plumbline.config.json'), JSON.stringify({ ...config, guard: 'off' }));
    upgrade(root);
    assert.equal(JSON.parse(readFileSync(settingsFile, 'utf8')).hooks.Stop, undefined);
  });

  it("leaves an owner's own Stop hook alone", () => {
    const root = scratch();
    mkdirSync(join(root, '.claude'), { recursive: true });
    writeFileSync(
      join(root, '.claude', 'settings.json'),
      JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }),
    );
    install(root);
    const settings = JSON.parse(readFileSync(join(root, '.claude', 'settings.json'), 'utf8'));
    assert.ok(JSON.stringify(settings.hooks.Stop).includes('echo mine'));
  });
});

describe('cli', () => {
  const bin = join(PKG, 'bin', 'plumb.mjs');
  const run = (args, cwd) => execFileSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8' });

  it('prints the version and help without a project', () => {
    assert.match(run(['version'], PKG), /\d+\.\d+\.\d+/);
    assert.match(run(['help'], PKG), /governance harness/);
  });

  it('init, check, context, run, and status all work end to end', () => {
    const root = scratch();
    assert.match(run(['init'], root), /installed in/);
    assert.match(run(['check'], root), /gates|OK/);
    assert.match(run(['context'], root), /PLUMBLINE GOVERNANCE/);
    assert.match(run(['run', 'new', 'cli-demo', '--goal', 'Prove the CLI works'], root), /Created run/);
    const status = run(['status'], root);
    assert.match(status, /cli-demo/);
    assert.match(status, /Prove the CLI works/);
  });

  it('exits non-zero when governance is missing', () => {
    const root = scratch();
    assert.throws(() => run(['check'], root), /status 1|Command failed/);
  });
});

describe('registry', () => {
  // The registry lives in the real home directory, so these tests only assert
  // behavior they can cause themselves and never clear entries they did not add.
  it('records a project on install and marks a deleted one as missing', () => {
    const root = scratch();
    install(root);
    const found = listProjects().projects.find((entry) => entry.path === root);
    assert.ok(found, 'install registered the project');
    assert.equal(found.installed, true);
    assert.equal(found.missing, false);
    assert.ok(found.lastInstalled, 'records when it was last installed');

    execFileSync('rm', ['-rf', root]);
    const gone = listProjects().projects.find((entry) => entry.path === root);
    assert.equal(gone.missing, true, 'a deleted directory is reported, not silently kept');
    assert.equal(forgetProject(root), true, 'and can be forgotten');
  });

  it('forgetting a path that was never registered is not an error', () => {
    assert.equal(forgetProject('/nowhere/at/all'), false);
  });

  it('survives a corrupt registry rather than failing a command', () => {
    const parsed = readRegistry();
    assert.ok(Array.isArray(parsed.projects), 'always returns a usable shape');
  });
});

describe('starting work without the CLI', () => {
  it('tells the agent the exact invocation that resolves here', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const digest = sessionDigest(paths, readConfig(paths.config));

    assert.match(digest, /STARTING WORK FROM AN ORDINARY PROMPT/);
    assert.match(digest, /run new <slug> --goal/);
    // The owner should never need to know CLI syntax, so the command printed
    // must be one that actually works from this project.
    const invocation = /^\s*(\S+(?: "[^"]+"| \S+)?) run new/m.exec(digest);
    assert.ok(invocation, 'digest names a concrete invocation');
    assert.equal(cliCommand(root), invocation[1].trim());
  });

  it('does not demand a run in regular mode', () => {
    const root = scratch();
    install(root);
    const digest = sessionDigest(projectPaths(root), normalizeConfig({ mode: 'regular' }));
    assert.doesNotMatch(digest, /STARTING WORK FROM AN ORDINARY PROMPT/);
    assert.match(digest, /MANDATORY, EVERY SESSION/, 'rules still apply');
  });
});

describe('self update', () => {
  it('reports how far behind the clone is without touching it', () => {
    const status = updateStatus();
    // This repository is itself a clone, so the shape must be the real one.
    assert.ok(['clone', 'not-a-clone', 'no-upstream', 'error'].includes(status.kind));
    if (status.kind === 'clone') {
      assert.equal(typeof status.behind, 'number');
      assert.equal(typeof status.dirty, 'boolean');
      assert.ok(status.branch);
    }
  });

  it('exposes update state through the CLI without making changes', () => {
    const bin = join(PKG, 'bin', 'plumb.mjs');
    const before = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: PKG, encoding: 'utf8' });
    const printed = execFileSync(process.execPath, [bin, 'update', '--check'], { cwd: PKG, encoding: 'utf8' });
    assert.match(printed, /Up to date|update\(s\) available|not installed from a git clone|no upstream/);
    const after = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: PKG, encoding: 'utf8' });
    assert.equal(before, after, '--check must not move the clone');
  });
});

/**
 * Linking this package must not make its own clone dirty.
 *
 * `npm link` sets the executable bit on every declared bin and writes a
 * lockfile. If git does not already record both outcomes, the linked clone
 * shows a permanent modification and an untracked file — and `plumb update`
 * refuses to pull over a dirty clone, so the copy on PATH silently rots while
 * looking installed. That is exactly the two-clone trap `plumb doctor` exists
 * to surface, arriving through packaging rather than through user error.
 */
describe('packaging does not fight npm link', () => {
  const repo = fileURLToPath(new URL('..', import.meta.url));
  const git = (args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();

  it('records every bin as executable', () => {
    const bins = Object.values(JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')).bin ?? {});
    assert.ok(bins.length > 0, 'the package declares at least one bin');
    for (const bin of [...new Set(bins)]) {
      const mode = git(['ls-files', '-s', '--', bin]).split(/\s+/)[0];
      assert.equal(mode, '100755', `${bin} must be mode 755 in git, or npm link dirties the clone`);
    }
  });

  /**
   * The same failure as the bin mode, arriving through dogfooding instead of
   * npm. `installed.json` carries an `installedAt` timestamp and is rewritten
   * by every init and upgrade. Tracked here, running `plumb update` on this
   * clone left it dirty — and `updateStatus()` then refused the next update,
   * so the tool disabled itself by being used. A consumer project should keep
   * the record; the clone that *is* Plumbline should not.
   */
  it('does not track the install manifest it rewrites on every upgrade', () => {
    assert.equal(git(['ls-files', '--', '.plumbline/installed.json']), '', 'must not be tracked');
    assert.equal(
      execFileSync('git', ['check-ignore', '.plumbline/installed.json'], { cwd: repo, encoding: 'utf8' }).trim(),
      '.plumbline/installed.json',
      'and must be ignored, or every upgrade dirties this clone',
    );
  });

  it('ignores the lockfile npm generates', () => {
    assert.equal(
      git(['check-ignore', '-q', 'package-lock.json']) === '' &&
        execFileSync('git', ['check-ignore', 'package-lock.json'], { cwd: repo, encoding: 'utf8' }).trim(),
      'package-lock.json',
      'a generated lockfile must be ignored: this package has no dependencies',
    );
    assert.equal(git(['ls-files', '--', 'package-lock.json']), '', 'and it must not be tracked');
  });
});

describe('the event log', () => {
  it('refuses a verb no reader understands', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'ev', goal: 'g' });
    assert.throws(() => appendEvent(dir, { verb: 'vibing' }), /unknown event verb/);
    // The message has to carry the vocabulary: a rejection that does not say
    // what is allowed just gets worked around.
    assert.throws(() => appendEvent(dir, { verb: 'vibing' }), /rotate/);
  });

  it('records creation without any agent involvement', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'ev', goal: 'g' });
    assert.deepEqual(readEvents(dir).map((e) => e.verb), ['spawn']);
  });

  it('normalises numbers and skips a torn line rather than failing', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'ev', goal: 'g' });
    appendEvent(dir, { verb: 'spend', tokens: '2500', costUsd: 'not-a-number', ms: -5 });
    const [, spend] = readEvents(dir);
    assert.equal(spend.tokens, 2500, 'a numeric string is a number');
    assert.equal(spend.costUsd, undefined, 'garbage is dropped, not stored as NaN');
    assert.equal(spend.ms, undefined, 'a negative duration is not a duration');

    writeFileSync(join(dir, 'events.jsonl'), `${readFileSync(join(dir, 'events.jsonl'), 'utf8')}{"verb":"spa`);
    assert.equal(readEvents(dir).length, 2, 'a half-written final line loses one event, not the log');
  });

  it('derives health from silence, cost, and elapsed time', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'ev', goal: 'g' });
    const at = (mins) => stamp(new Date(2026, 0, 1, 12, mins, 0));
    const now = new Date(2026, 0, 1, 12, 30, 0).getTime();

    appendEvent(dir, { verb: 'spawn', agentId: 'a', actor: 'implementer', ts: at(29) });
    appendEvent(dir, { verb: 'spawn', agentId: 'b', actor: 'planner', ts: at(0) });
    appendEvent(dir, { verb: 'spend', agentId: 'c', actor: 'explorer', ts: at(29), costUsd: 5 });
    appendEvent(dir, { verb: 'done', agentId: 'd', actor: 'verifier', ts: at(0) });

    const byId = Object.fromEntries(liveAgents(dir, { now }).map((agent) => [agent.agentId, agent]));
    assert.equal(byId.a.health, 'healthy');
    assert.equal(byId.b.health, 'critical', 'silence is the state no error will announce');
    assert.equal(byId.c.health, 'warning', 'over the per-worker cost threshold');
    assert.equal(byId.d.health, 'finished', 'a finished worker is not unhealthy');
    assert.equal(byId.a.costRecorded, false, 'unrecorded cost is not zero cost');
  });

  it('names the tool costing an agent the most time per call', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'ev', goal: 'g' });
    appendEvent(dir, { verb: 'skill', agentId: 'a', tool: 'Grep', ms: 2300 });
    appendEvent(dir, { verb: 'skill', agentId: 'a', tool: 'Read', ms: 40 });
    const [agent] = liveAgents(dir).filter((entry) => entry.agentId === 'a');
    assert.equal(agent.bottleneck.tool, 'Grep');
  });
});

describe('findings', () => {
  it('creates the directory up front and never overwrites', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'f', goal: 'g' });
    assert.ok(existsSync(join(dir, 'findings')), 'a directory an agent must remember to create stays empty');

    writeFinding(dir, { role: 'explorer', unit: 'export', body: 'first pass' });
    writeFinding(dir, { role: 'explorer', unit: 'export', body: 'second pass' });
    const found = readFindings(dir);
    assert.deepEqual(found.map((entry) => entry.name), ['explorer-export-2.md', 'explorer-export.md']);
    assert.equal(found.find((e) => e.name === 'explorer-export.md').excerpt, 'first pass');
  });

  it('rejects an empty finding and a bad name', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'f', goal: 'g' });
    assert.throws(() => writeFinding(dir, { role: 'explorer', unit: 'x', body: '  ' }), /not a finding/);
    assert.throws(() => writeFinding(dir, { role: 'Explorer', unit: 'x', body: 'y' }), /kebab-case/);
  });

  it('reaches the run record and emits an event', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'f', goal: 'g' });
    writeFinding(dir, { role: 'reviewer', unit: 'export', body: 'looks wrong' });
    assert.equal(listRuns(paths)[0].findings.length, 1);
    assert.ok(readEvents(dir).some((event) => event.verb === 'finding'));
  });
});

describe('decisions taken instead of escalated', () => {
  const good = {
    question: 'Which serialiser?',
    choice: 'the one already in the repo',
    reason: 'a second serialiser would mean two formats to migrate later',
    evidence: 'src/lib/runs.mjs already writes JSON lines everywhere',
  };

  it('refuses a record that explains nothing', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'd', goal: 'g' });
    for (const missing of ['question', 'choice', 'reason', 'evidence']) {
      assert.throws(() => appendDecision(dir, { ...good, [missing]: '' }), new RegExp(missing));
    }
    assert.throws(() => appendDecision(dir, { ...good, confidence: 'vibes' }), /must be one of/);
  });

  it('flags the pairing that should have been an escalation', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'd', goal: 'g' });
    appendDecision(dir, { ...good, confidence: 'high', reversibility: 'trivial' });
    appendDecision(dir, { ...good, confidence: 'low', reversibility: 'irreversible' });
    const [safe, risky] = readDecisions(dir);
    assert.equal(safe.shouldHaveEscalated, false);
    assert.equal(risky.shouldHaveEscalated, true, 'low confidence plus irreversible is the owner\'s call');
    assert.equal(runStats(listRuns(paths)).decisionsToReview, 1);
    assert.ok(readEvents(dir).some((event) => event.verb === 'decide'));
  });
});

describe('operating modes', () => {
  it('states the documented policy for each mode', () => {
    assert.equal(modePolicy('M0').watchdog, 'no');
    assert.equal(modePolicy('M1').watchdog, 'optional');
    assert.equal(modePolicy('M2').watchdog, 'required');
    assert.equal(modePolicy('M0').windDown, 'advisory');
    assert.equal(modePolicy('M2').windDown, 'mandatory');
    assert.deepEqual(modePolicy('M2').escalation, ['attention', 'tracker', 'notification']);
    // An unreadable mode fails stricter, not looser: over-governing an
    // interactive run costs noise, under-governing an unattended one costs a night.
    assert.equal(modePolicy(undefined).mode, 'M2');
    assert.equal(modePolicy('nonsense').mode, 'M2');
  });

  it('caps fan-out by mode, and at zero once winding down', () => {
    assert.equal(fanOutCeiling('M0'), null, 'M0 is "as needed", not a number');
    assert.equal(fanOutCeiling('M1'), 6);
    assert.equal(fanOutCeiling('M2'), 10);
    // Wind-down floors every mode, including M0: "stop spawning new workers" is
    // the first line of the rule, not an unattended-only courtesy.
    for (const mode of ['M0', 'M1', 'M2']) {
      assert.equal(fanOutCeiling(mode, { windingDown: true }), 0, `${mode} winds down to zero`);
    }
  });

  it('reports checkpoint staleness only where the mode states a duration', () => {
    const now = new Date(2026, 0, 1, 12, 0, 0).getTime();
    const fortyMinutesAgo = now - 40 * 60 * 1000;
    assert.equal(checkpointStaleness('M0', fortyMinutesAgo, { now }), null, 'no clock, no verdict');
    assert.equal(checkpointStaleness('M1', fortyMinutesAgo, { now }), null);
    const m2 = checkpointStaleness('M2', fortyMinutesAgo, { now });
    assert.equal(m2.stale, true);
    assert.equal(m2.ageMinutes, 40);
    assert.equal(m2.limitMinutes, 30);
    assert.equal(checkpointStaleness('M2', now - 60_000, { now }).stale, false);
  });

  it('reports an unattended run with no supervisor, and only then', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const config = readConfig(paths.config);
    createRun(paths, { slug: 'unattended', goal: 'g', mode: 'M2' });
    const [run] = listRuns(paths);

    assert.ok(supervisionGap(run, config), 'M2 with no heartbeat is a gap');
    assert.match(supervisionGap(run, config).fix, /plumb watch/, 'it says what to type');
    assert.equal(supervisionGap({ ...run, mode: 'M1' }, config), null, 'M1 may be unsupervised');
    // The switch is the owner's: a project that turned the watchdog off has
    // already said what it wants.
    assert.equal(supervisionGap(run, { ...config, watchdog: 'off' }), null);
    assert.equal(supervisionGap({ ...run, state: 'complete' }, config), null);
    assert.equal(
      supervisionGap({ ...run, supervisor: { state: 'running' } }, config),
      null,
      'a live heartbeat is supervision',
    );
  });

  it('changes mode in place, and the change reaches every reader', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'shifting', goal: 'g', mode: 'M0' });
    assert.equal(listRuns(paths)[0].policy.fanOut, null);

    const manifestFile = join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    writeFileSync(manifestFile, JSON.stringify({ ...manifest, mode: 'M2' }, null, 2));

    const [after] = listRuns(paths);
    assert.equal(after.mode, 'M2');
    assert.equal(after.policy.fanOut, 10, 'the policy on the run follows the manifest');
    assert.equal(after.policy.windDown, 'mandatory');
  });

  it('surfaces a stale unattended checkpoint through plumb check', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'stale', goal: 'g', mode: 'M2' });
    // Backdate the checkpoint past M2's thirty-minute cadence.
    const old = new Date(Date.now() - 90 * 60 * 1000);
    utimesSync(join(dir, 'checkpoint.md'), old, old);

    const { findings } = checkInstall(paths, readConfig(paths.config));
    const stale = findings.find((f) => /checkpoint \d+m old/.test(f.what));
    assert.ok(stale, 'an M2 run past its cadence is reported');
    assert.equal(stale.level, 'warn');

    // The same tree under M0 is not stale, because M0 states no duration.
    const manifestFile = join(dir, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
    writeFileSync(manifestFile, JSON.stringify({ ...manifest, mode: 'M0' }, null, 2));
    const relaxed = checkInstall(paths, readConfig(paths.config));
    assert.equal(
      relaxed.findings.some((f) => /checkpoint \d+m old/.test(f.what)),
      false,
      'the mode is the only variable',
    );
  });
});

describe('the staffing plan', () => {
  const unit = (slug, files, extra = {}) => ({ slug, files, ...extra });

  it('treats a directory, a prefix, and a wildcard as overlapping', () => {
    assert.ok(patternsOverlap('src/', 'src/a.js'), 'a directory owns what is under it');
    assert.ok(patternsOverlap('src/a.js', 'src/'), 'and the relation is symmetric');
    assert.ok(patternsOverlap('src/**', 'src/lib/deep.js'), '** crosses directories');
    assert.ok(patternsOverlap('src/*.js', 'src/a.js'), '* matches within one segment');
    assert.ok(patternsOverlap('src/a.js', 'src/a.js'));
    assert.equal(patternsOverlap('src/a.js', 'src/b.js'), false);
    assert.equal(patternsOverlap('src/*.js', 'test/a.js'), false);
    // `*` must not cross a separator, or every unit would collide with every other.
    assert.equal(patternsOverlap('src/*.js', 'src/lib/a.js'), false);
  });

  it('refuses a unit that owns nothing, a bad slug, and a dangling need', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'p', goal: 'g' });
    assert.throws(() => addUnit(dir, { slug: 'a', files: [] }), /owns nothing|declares no files/);
    assert.throws(() => addUnit(dir, { slug: 'Bad Slug', files: ['a'] }), /kebab-case/);
    assert.throws(() => addUnit(dir, { slug: 'a', files: ['a'], needs: ['ghost'] }), /not in the plan/);
    assert.throws(() => addUnit(dir, { slug: 'a', files: ['a'], workClass: 'vibes' }), /unknown work class/);
    addUnit(dir, { slug: 'a', files: ['a'] });
    assert.throws(() => addUnit(dir, { slug: 'a', files: ['b'] }), /already in the plan/);
  });

  it('maps a work class to a tier, and deterministic work to no model at all', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'p', goal: 'g' });
    assert.equal(addUnit(dir, { slug: 'a', files: ['a'], workClass: 'design' }).tier, 'strong');
    assert.equal(addUnit(dir, { slug: 'b', files: ['b'], workClass: 'mechanical' }).tier, 'cheap');
    assert.equal(
      addUnit(dir, { slug: 'c', files: ['c'], workClass: 'deterministic' }).tier,
      null,
      'a codemod needs no model, and the plan should say so',
    );
  });

  it('never puts two overlapping units in the same wave', () => {
    const schedule = waves([
      unit('a', ['src/a.js']),
      unit('b', ['src/b.js']),
      unit('wide', ['src/']),
    ]);
    const waveOf = (slug) => schedule.findIndex((w) => w.units.some((u) => u.slug === slug));
    assert.equal(waveOf('a'), waveOf('b'), 'disjoint units run together');
    assert.notEqual(waveOf('wide'), waveOf('a'), 'the directory owner waits');
    assert.notEqual(waveOf('wide'), waveOf('b'));
  });

  it('orders by dependency and reports a cycle instead of looping', () => {
    const ordered = waves([unit('second', ['b'], { needs: ['first'] }), unit('first', ['a'])]);
    assert.equal(ordered[0].units[0].slug, 'first');
    assert.equal(ordered[1].units[0].slug, 'second');

    const cyclic = waves([unit('x', ['x'], { needs: ['y'] }), unit('y', ['y'], { needs: ['x'] })]);
    assert.equal(cyclic.at(-1).blocked, true, 'an unschedulable plan is information, not a hang');
  });

  it('takes the lowest of mode, independence, and what a parent can read', () => {
    const wide = { units: Array.from({ length: 9 }, (_, i) => unit(`u${i}`, [`f${i}`])) };
    assert.deepEqual(recommendedConcurrency('M2', wide), {
      count: READABLE_CONCURRENCY,
      limitedBy: 'what one parent can read',
    });
    const narrow = { units: [unit('a', ['a']), unit('b', ['b'])] };
    assert.equal(recommendedConcurrency('M2', narrow).count, 2, 'independence can be the binding limit');
    // M1 allows six, so a nine-unit wave is still capped by readability, not the mode.
    assert.equal(recommendedConcurrency('M1', wide).count, READABLE_CONCURRENCY);
    assert.deepEqual(recommendedConcurrency('M2', wide, { windingDown: true }), {
      count: 0,
      limitedBy: 'wind-down',
    });
  });

  it('reconciles the plan against what actually started', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'p', goal: 'g' });
    addUnit(dir, { slug: 'planned-and-run', files: ['a'] });
    addUnit(dir, { slug: 'planned-only', files: ['b'] });
    appendEvent(dir, { verb: 'spawn', object: 'planned-and-run' });
    appendEvent(dir, { verb: 'spawn', object: 'surprise' });

    const { findings } = planCheck(dir, 'M1');
    const kinds = Object.fromEntries(findings.map((f) => [f.what.split(' ')[0], f.kind]));
    assert.equal(kinds.surprise, 'unplanned', 'a unit nobody declared owns no files');
    assert.equal(kinds['planned-only'], 'not-started');
    assert.equal(kinds['planned-and-run'], undefined, 'a unit that did what it said is not a finding');
  });

  it('generates the checkpoint backlog without eating hand-written lines', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'p', goal: 'g' });
    const checkpoint = join(dir, 'checkpoint.md');
    writeFileSync(
      checkpoint,
      readFileSync(checkpoint, 'utf8').replace(
        '## Not started\n- (fill in during planning)',
        '## Not started\n- ask the owner about the export format',
      ),
    );
    addUnit(dir, { slug: 'first-unit', files: ['src/a.js'], role: 'implementer' });

    const result = syncCheckpoint(dir);
    assert.equal(result.generated, 1);
    assert.equal(result.preserved, 1);
    const body = readFileSync(checkpoint, 'utf8');
    assert.match(body, /- \[first-unit\] implementer — src\/a\.js/);
    assert.match(body, /- ask the owner about the export format/, 'hand-written backlog survives');

    // A started unit leaves the backlog; the hand-written line still does not.
    appendEvent(dir, { verb: 'spawn', object: 'first-unit' });
    syncCheckpoint(dir);
    const after = readFileSync(checkpoint, 'utf8');
    assert.doesNotMatch(after, /- \[first-unit\]/);
    assert.match(after, /- ask the owner about the export format/);
  });
});

describe('claims', () => {
  const setup = () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'c', goal: 'g' });
    return dir;
  };

  it('refuses an overlapping claim, naming both units and both paths', () => {
    const dir = setup();
    takeClaim(dir, { unit: 'first', files: ['src/a.js'], agent: 'w1' });
    let error;
    try {
      takeClaim(dir, { unit: 'second', files: ['src/'], agent: 'w2' });
    } catch (thrown) {
      error = thrown;
    }
    assert.ok(error, 'the overlap is refused');
    assert.match(error.message, /second cannot claim/);
    assert.match(error.message, /first holds/, 'the holder is named');
    assert.deepEqual(error.conflict, { unit: 'first', mine: 'src/', theirs: 'src/a.js' });
    // A directory claim overlaps a file under it, in both directions.
    takeClaim(dir, { unit: 'elsewhere', files: ['docs/x.md'] });
    assert.equal(listClaims(dir).length, 2, 'a disjoint claim is granted');
  });

  it('is idempotent for the same unit', () => {
    const dir = setup();
    takeClaim(dir, { unit: 'retry', files: ['src/a.js'] });
    // A worker retrying its own unit has done nothing wrong; erroring here
    // would teach people to skip claiming.
    assert.doesNotThrow(() => takeClaim(dir, { unit: 'retry', files: ['src/a.js'] }));
    assert.equal(listClaims(dir).length, 1);
  });

  it('takes its file list from the plan when the claim does not restate it', () => {
    const dir = setup();
    addUnit(dir, { slug: 'planned', files: ['src/planned.js'], role: 'implementer' });
    const record = takeClaim(dir, { unit: 'planned' });
    assert.deepEqual(record.files, ['src/planned.js'], 'retyping is how plan and claim drift apart');
    assert.throws(() => takeClaim(dir, { unit: 'unplanned' }), /names no files/);
  });

  it('expires so a dead worker cannot hold the tree hostage', () => {
    const dir = setup();
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    takeClaim(dir, { unit: 'crashed', files: ['src/a.js'], ttlMinutes: 30, now });
    const later = now + 31 * 60_000;
    assert.equal(listClaims(dir, { now: later }).length, 0, 'an expired claim is not live');
    // And it therefore blocks nothing.
    assert.doesNotThrow(() => takeClaim(dir, { unit: 'next', files: ['src/a.js'], now: later }));
    assert.deepEqual(reapClaims(dir, { now: later }), ['crashed']);
    assert.equal(listClaims(dir, { now: later, includeExpired: true }).length, 1, 'only the expired one went');
  });

  it('releases, and emits events for both halves', () => {
    const dir = setup();
    takeClaim(dir, { unit: 'held', files: ['src/a.js'] });
    assert.equal(releaseClaim(dir, 'held'), true);
    assert.equal(releaseClaim(dir, 'held'), false, 'releasing twice is not an error');
    assert.equal(listClaims(dir).length, 0);
    const verbs = readEvents(dir).map((e) => e.verb);
    assert.ok(verbs.includes('claim'), 'taking a claim is visible in the observatory');
  });
});

describe('resume reconciliation', () => {
  const repo = () => {
    const root = scratch();
    install(root);
    const run = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    run(['init', '-q']);
    run(['config', 'user.email', 'test@example.com']);
    run(['config', 'user.name', 'Test']);
    writeFileSync(join(root, 'tracked.txt'), 'original\n');
    run(['add', '-A']);
    run(['commit', '-qm', 'first']);
    const { dir } = createRun(projectPaths(root), { slug: 'r', goal: 'g' });
    return { root, dir, git: run };
  };

  it('calls a clean tree clean', () => {
    const { root, dir } = repo();
    assert.equal(classifyTree(root, dir).state, 'clean');
  });

  it('treats an unrecorded dirty tree as foreign, never as its own', () => {
    const { root, dir } = repo();
    writeFileSync(join(root, 'tracked.txt'), 'someone edited this\n');
    const verdict = classifyTree(root, dir);
    assert.equal(verdict.state, 'foreign', 'no record means nothing can be attributed to the run');
    assert.match(verdict.reason, /never recorded/);
  });

  it('parses the porcelain status column without eating the first path', () => {
    const { root, dir } = repo();
    // An unstaged change begins with a space, so the first line is " M path".
    // Trimming both ends shifted it by a character and made every tree foreign.
    writeFileSync(join(root, 'tracked.txt'), 'changed\n');
    recordTree(root, dir);
    assert.deepEqual(Object.keys(readTree(dir).dirty), ['tracked.txt']);
  });

  it('recognises its own leftovers, and only while they are unchanged', () => {
    const { root, dir } = repo();
    writeFileSync(join(root, 'tracked.txt'), 'the run wrote this\n');
    recordTree(root, dir);

    const mine = classifyTree(root, dir);
    assert.equal(mine.state, 'run-leftovers');
    assert.deepEqual(mine.paths, ['tracked.txt']);

    // Changed again after the run recorded it: someone else was here.
    writeFileSync(join(root, 'tracked.txt'), 'and then someone else did\n');
    const after = classifyTree(root, dir);
    assert.equal(after.state, 'foreign');
    assert.match(after.paths[0].why, /changed again/);
  });

  it('calls an unknown path foreign even beside its own leftovers', () => {
    const { root, dir } = repo();
    writeFileSync(join(root, 'tracked.txt'), 'the run wrote this\n');
    recordTree(root, dir);
    writeFileSync(join(root, 'owner-notes.md'), 'do not delete\n');

    const verdict = classifyTree(root, dir);
    assert.equal(verdict.state, 'foreign', 'one unaccounted file makes the whole tree foreign');
    assert.deepEqual(verdict.paths.map((p) => p.path), ['owner-notes.md']);
    assert.deepEqual(verdict.leftovers, ['tracked.txt'], 'its own are still identified');
    assert.match(resumeAdvice(verdict), /Do not reset, stash, or check out/);
  });

  it('notices a commit landing under a clean tree', () => {
    const { root, dir, git } = repo();
    recordTree(root, dir);
    writeFileSync(join(root, 'tracked.txt'), 'committed by the run\n');
    git(['add', '-A']);
    git(['commit', '-qm', 'the run committed']);
    const verdict = classifyTree(root, dir);
    assert.equal(verdict.state, 'run-leftovers');
    assert.match(verdict.reason, /HEAD moved/);
  });

  it('refuses to run any git command that could change the tree', () => {
    // The promise is "nothing here is destructive", and a reviewer should not
    // have to read every call site to believe it.
    for (const forbidden of ['reset', 'checkout', 'stash', 'clean', 'restore']) {
      assert.throws(() => gitReadOnly(process.cwd(), [forbidden]), /only run read-only git/);
    }
    assert.doesNotThrow(() => gitReadOnly(process.cwd(), ['rev-parse', 'HEAD']));
  });
});

describe('the supervisor lock', () => {
  const setup = () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 's', goal: 'g' });
    return dir;
  };
  const now = Date.UTC(2026, 0, 1, 12, 0, 0);

  it('refuses a second supervisor while the first is alive', () => {
    const dir = setup();
    takeLock(dir, { command: ['claude'], now, pid: 111, host: 'boxA', alive: () => true });
    let error;
    try {
      takeLock(dir, { command: ['codex'], now, pid: 222, host: 'boxA', alive: () => true });
    } catch (thrown) {
      error = thrown;
    }
    assert.ok(error, 'the second supervisor is refused');
    assert.match(error.message, /already supervising/);
    // The message has to explain the damage, or it reads as bureaucracy.
    assert.match(error.message, /ceiling trips at half the real spend/);
    assert.equal(error.heldBy.pid, 111);
  });

  it('lets a dead holder go', () => {
    const dir = setup();
    takeLock(dir, { now, pid: 111, host: 'boxA', alive: () => true });
    assert.doesNotThrow(() =>
      takeLock(dir, { now, pid: 222, host: 'boxA', alive: (pid) => pid !== 111 }),
    );
    assert.equal(readLock(dir).pid, 222);
  });

  it('treats a live pid with a dead heartbeat as gone', () => {
    const dir = setup();
    takeLock(dir, { now, pid: 111, host: 'boxA', alive: () => true });
    // A pid can be reused, and a supervisor that has not beaten in twenty
    // minutes is not supervising anything.
    const later = now + (STALE_AFTER_MINUTES + 5) * 60_000;
    const liveness = lockLiveness(readLock(dir), { now: later, host: 'boxA', alive: () => true });
    assert.equal(liveness.live, false);
    assert.match(liveness.why, /has not beaten/);
  });

  it('falls back to the heartbeat for a lock from another host', () => {
    const dir = setup();
    takeLock(dir, { now, pid: 111, host: 'boxA', alive: () => true });
    // kill(pid, 0) means nothing about another machine, so age is all there is.
    const fresh = lockLiveness(readLock(dir), { now: now + 60_000, host: 'boxB', alive: () => false });
    assert.equal(fresh.live, true, 'a fresh heartbeat elsewhere is still a supervisor');
    const old = lockLiveness(readLock(dir), { now: now + 60 * 60_000, host: 'boxB', alive: () => true });
    assert.equal(old.live, false);
  });

  it('takes over explicitly, and records who was displaced', () => {
    const dir = setup();
    takeLock(dir, { now, pid: 111, host: 'boxA', alive: () => true });
    takeLock(dir, { now, pid: 222, host: 'boxA', takeover: true, alive: () => true });
    const lock = readLock(dir);
    assert.equal(lock.pid, 222);
    assert.deepEqual(lock.tookOver, { pid: 111, host: 'boxA' });
  });

  it('releases only its own lock', () => {
    const dir = setup();
    takeLock(dir, { now, pid: 111, host: 'boxA', alive: () => true });
    // A supervisor that took over from us must not lose its lock to our exit
    // handler — that is exactly how the second supervisor gets in.
    assert.equal(releaseLock(dir, { pid: 999, host: 'boxA' }), false);
    assert.ok(readLock(dir), 'someone else\'s lock survives');
    assert.equal(releaseLock(dir, { pid: 111, host: 'boxA' }), true);
    assert.equal(readLock(dir), null);
  });

  it('refuses to install a service beside a live supervisor', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir, runId } = createRun(paths, { slug: 'served', goal: 'g' });
    takeLock(dir, { command: ['claude'], pid: process.pid, host: hostname() });
    assert.throws(
      () => installService(paths, readConfig(paths.config), runId, ['claude']),
      /two supervisors/,
      'the terminal keeps going and the service starts a second one at login',
    );
  });
});

describe('budget ceilings', () => {
  const ceilings = { budgets: { maxCostUsd: 10, maxHours: 8, maxIterations: 40, windDownPct: 80 } };
  const runAt = (over) => ({
    runId: 'r',
    mode: 'M2',
    started: stamp(),
    attempts: 0,
    budget: { spentUsd: over, costRecorded: true, pct: 0 },
    progress: { done: 1, inflight: 0, notStarted: 3 },
  });

  it('never counts an unrecorded cost as a limit', () => {
    const unmetered = { ...runAt(0), budget: { spentUsd: 0, costRecorded: false } };
    const state = budgetState(unmetered, ceilings);
    assert.equal(state.limits.some((l) => l.name === 'cost'), false);
    // "$0 of $25 spent" would report a run at 0% while it burned the ceiling.
    assert.equal(state.costLabel, 'cost not recorded');
    assert.match(describeBudget(state), /time|iterations|not recorded/);
  });

  it('winds down at the configured share of the nearest ceiling', () => {
    assert.equal(budgetState(runAt(7.9), ceilings).windingDown, false);
    const winding = budgetState(runAt(8.5), ceilings);
    assert.equal(winding.windingDown, true);
    assert.equal(winding.nearest.name, 'cost');
    assert.match(describeBudget(winding), /winding down/);
    assert.equal(budgetState(runAt(11), ceilings).reached.name, 'cost', 'past the ceiling is reached');
  });

  it('keeps time and iterations as limits even when cost is unknown', () => {
    // The whole point: cost is the one limit that can silently fail to exist,
    // so it must never be the only thing between a run and a runaway.
    const old = {
      ...runAt(0),
      budget: { spentUsd: 0, costRecorded: false },
      started: stamp(new Date(Date.now() - 9 * 3_600_000)),
      attempts: 41,
    };
    const state = budgetState(old, ceilings);
    assert.ok(state.reached, 'a ceiling is still reached without any cost data');
    assert.ok(['time', 'iterations'].includes(state.reached.name));
  });

  it('blocks a turn only where the mode makes wind-down mandatory', () => {
    const overM2 = runAt(9);
    assert.ok(windDownBlocker(overM2, ceilings), 'M2 wind-down is mandatory');
    assert.match(windDownBlocker(overM2, ceilings).message, /stop spawning workers/);
    // Blocking an attended session's every turn at 80% makes the guard
    // something people switch off, and a guard that is off enforces nothing.
    assert.equal(windDownBlocker({ ...overM2, mode: 'M0' }, ceilings), null);
    assert.equal(windDownBlocker({ ...overM2, mode: 'M1' }, ceilings), null);
    // Nothing outstanding means nothing to wind down from.
    assert.equal(
      windDownBlocker({ ...overM2, progress: { done: 4, inflight: 0, notStarted: 0 } }, ceilings),
      null,
    );
  });

  it('reaches the guard, so an attended session is governed too', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'spendy', goal: 'g', mode: 'M2' });
    writeFileSync(
      join(dir, 'checkpoint.md'),
      '## Goal\ng\n\n## Done\n- one\n\n## In flight\n\n## Not started\n- two\n- three\n',
    );
    appendSpend(dir, { unit: 'one', costUsd: 24 });

    const config = { ...readConfig(paths.config), guard: 'on' };
    const verdict = stopGuard(paths, config);
    assert.equal(verdict.block, true, 'past wind-down with work open, under M2');
    assert.match(verdict.message, /wind-down threshold/);
    assert.match(verdict.message, /owner's call, not yours/, 'raising the ceiling is not the agent\'s move');
  });

  it('records attribution so routing can be audited', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'attributed', goal: 'g' });
    const line = appendSpend(dir, {
      unit: 'export', costUsd: 1.5, tokens: 90_000, model: 'big-model', role: 'implementer', tool: 'claude',
    });
    assert.equal(line.model, 'big-model');
    assert.equal(line.costRecorded, true);
    // Without model on the line, nobody can tell whether mechanical work ran on
    // the strongest tier — the most expensive routing mistake there is.
    const spend = readEvents(dir).find((e) => e.verb === 'spend');
    assert.equal(spend.model, 'big-model');
    assert.equal(spend.costUsd, 1.5);
    assert.throws(() => appendSpend(dir, { costUsd: 1 }), /name the unit/);
  });
});

describe('closing a run', () => {
  const greenGates = async () => [{ gate: 'tests', command: ['npm', 'test'], ok: true, ms: 10 }];
  const redGates = async () => [{ gate: 'tests', command: ['npm', 'test'], ok: false, ms: 10 }];
  const setup = (checkpoint) => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir, runId } = createRun(paths, { slug: 'closing', goal: 'Finish the thing' });
    if (checkpoint) writeFileSync(join(dir, 'checkpoint.md'), checkpoint);
    const config = { ...readConfig(paths.config), gates: [{ name: 'tests', command: ['npm', 'test'] }] };
    return { paths, config, dir, runId };
  };
  const EMPTY = '## Goal\ng\n\n## Done\n- one\n\n## In flight\n\n## Not started\n\n';
  const OPEN = '## Goal\ng\n\n## Done\n- one\n\n## In flight\n\n## Not started\n- two\n';

  it('refuses while work is open, and takes --incomplete only with a reason', async () => {
    const { paths, config, runId } = setup(OPEN);
    await assert.rejects(
      () => closeRun(paths, config, runId, { runGatesFn: greenGates }),
      /still has work open/,
    );
    await assert.rejects(
      () => closeRun(paths, config, runId, { incomplete: true, runGatesFn: greenGates }),
      /needs --reason/,
      'an unexplained abandonment is not a record',
    );
    const result = await closeRun(paths, config, runId, {
      incomplete: true,
      reason: 'descoped by the owner',
      runGatesFn: greenGates,
    });
    assert.equal(result.record.state, 'closed-incomplete', 'not dressed up as a completion');
    assert.equal(result.record.outstanding, 1);
  });

  it('runs the gates and refuses to close on a red one', async () => {
    const { paths, config, runId, dir } = setup(EMPTY);
    await assert.rejects(() => closeRun(paths, config, runId, { runGatesFn: redGates }), /failed/);
    // The refusal must close the obvious loophole explicitly.
    await assert.rejects(
      () => closeRun(paths, config, runId, { runGatesFn: redGates }),
      /Editing a gate to make it pass is not one of the options/,
    );
    assert.equal(existsSync(join(dir, 'completion.json')), false, 'nothing is written on a failure');
  });

  it('writes the one canonical record the guard accepts', async () => {
    const { paths, config, runId, dir } = setup(EMPTY);
    const result = await closeRun(paths, config, runId, { runGatesFn: greenGates });
    const record = JSON.parse(readFileSync(join(dir, 'completion.json'), 'utf8'));
    assert.equal(record.inferred, false);
    assert.equal(record.state, 'complete');
    assert.equal(record.evidence.source, 'ran');
    // The whole point: what close writes, the guard must accept.
    assert.equal(stopGuard(paths, { ...config, guard: 'on' }).block, false);
    assert.match(closingReport(result), /ran here and passed/);
    assert.equal(existsSync(join(dir, 'heartbeat.json')), false, 'the supervisor is not coming back');
  });

  it('accepts fresh recorded evidence and refuses stale', async () => {
    const { paths, config, runId, dir } = setup(EMPTY);
    appendVerification(dir, { gate: 'tests', command: ['npm', 'test'], ok: true });
    const fresh = await closeRun(paths, config, runId, { useRecorded: true, runGatesFn: greenGates });
    assert.equal(fresh.record.evidence.source, 'recorded');

    // Two hours later the same evidence is not evidence of anything current.
    rmSync(join(dir, 'completion.json'));
    await assert.rejects(
      () => closeRun(paths, config, runId, {
        useRecorded: true,
        now: Date.now() + 120 * 60_000,
        runGatesFn: greenGates,
      }),
      /past the .* window/,
    );
  });

  it('refuses to close on recorded evidence that does not exist', async () => {
    const { paths, config, runId } = setup(EMPTY);
    await assert.rejects(
      () => closeRun(paths, config, runId, { useRecorded: true, runGatesFn: greenGates }),
      /no passing gate is recorded/,
    );
  });

  it('is idempotent, and says so rather than rewriting the record', async () => {
    const { paths, config, runId } = setup(EMPTY);
    await closeRun(paths, config, runId, { runGatesFn: greenGates });
    const again = await closeRun(paths, config, runId, { runGatesFn: greenGates });
    assert.equal(again.closed, false);
    assert.match(again.why, /already closed/);
  });
});

describe('the ledger', () => {
  it('reads lines older releases wrote without inventing attribution', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'ledger', goal: 'g' });
    // The shape the watchdog has always written: no model, no role, no phase.
    appendBudget(dir, { unit: 'attempt 1', outcome: 'clean', ms: 900, tokens: 1000, costUsd: 0.5 });
    appendSpend(dir, { unit: 'new', costUsd: 1, tokens: 2000, model: 'big', tier: 'strong', role: 'implementer' });

    const lines = readLedger(dir);
    assert.equal(lines.length, 2);
    // Guessing a tier for an old line would put spend in a bucket it never
    // belonged to, and the roll-up exists to answer where the money went.
    assert.equal(lines[0].tier, null);
    assert.equal(lines[1].tier, 'strong');
  });

  it('cuts by tier, model, role and phase, and counts the unattributed', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'ledger', goal: 'g' });
    appendSpend(dir, { unit: 'a', costUsd: 3, tier: 'strong', model: 'big', role: 'implementer', phase: 'impl' });
    appendSpend(dir, { unit: 'b', costUsd: 0.1, tier: 'cheap', model: 'small', role: 'implementer', phase: 'mech' });
    appendBudget(dir, { unit: 'attempt 1', costUsd: 2 });

    const report = ledgerReport(readLedger(dir));
    assert.equal(report.costUsd, 5.1);
    assert.equal(report.unattributed, 1, 'the old line names no model or tier');
    assert.equal(report.byTier.find((b) => b.name === 'strong').costUsd, 3);
    // Unattributed spend is bucketed, never dropped: hiding it would make the
    // roll-up add up to less than the total and understate the run.
    assert.equal(report.byTier.find((b) => b.name === 'unattributed').costUsd, 2);
    assert.equal(
      report.byTier.reduce((sum, b) => sum + b.costUsd, 0).toFixed(2),
      report.costUsd.toFixed(2),
      'the cuts must add up to the total',
    );
    assert.equal(report.byRole.find((b) => b.name === 'implementer').units, 2);
  });

  it('distinguishes an empty ledger from a free run', () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'ledger', goal: 'g' });
    appendBudget(dir, { unit: 'attempt 1', outcome: 'clean', ms: 5 });
    const report = ledgerReport(readLedger(dir));
    assert.equal(report.lines, 1);
    assert.equal(report.recorded, 0, 'a line without a cost is not a measurement');
    assert.equal(report.costUsd, 0);
  });
});

describe('orchestration conformance', () => {
  const setup = () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'shape', goal: 'g' });
    return dir;
  };
  const kinds = (dir) => orchestrationCheck(dir).findings.map((f) => f.kind);

  it('says nothing about a run that kept its shape', () => {
    const dir = setup();
    appendEvent(dir, { verb: 'spawn', actor: 'implementer', agentId: 'w1', object: 'export', parent: 'main' });
    appendEvent(dir, { verb: 'gate', actor: 'verifier', agentId: 'w2', object: 'export' });
    writeFinding(dir, { role: 'reviewer', unit: 'export', body: 'looks right' });
    assert.deepEqual(kinds(dir), []);
  });

  it('notices accountability forking', () => {
    const dir = setup();
    appendEvent(dir, { verb: 'spawn', actor: 'orchestrator', agentId: 'main', object: 'a' });
    appendEvent(dir, { verb: 'spawn', actor: 'orchestrator', agentId: 'other', object: 'b' });
    assert.ok(kinds(dir).includes('two-orchestrators'));
  });

  it('notices a worker spawning a worker', () => {
    const dir = setup();
    appendEvent(dir, { verb: 'spawn', actor: 'implementer', agentId: 'w1', object: 'a', parent: 'main' });
    appendEvent(dir, { verb: 'spawn', actor: 'explorer', agentId: 'w2', object: 'b', parent: 'w1' });
    const found = orchestrationCheck(dir).findings.find((f) => f.kind === 'depth');
    assert.ok(found, 'depth beyond two is reported');
    assert.match(found.what, /which is itself a worker/);
  });

  it('notices a unit reviewed by its own author', () => {
    const dir = setup();
    appendEvent(dir, { verb: 'spawn', actor: 'implementer', agentId: 'w1', object: 'export' });
    // The one property justifying a reviewer's existence is that it did not
    // write the code, and this was previously undetectable after the fact.
    appendEvent(dir, { verb: 'gate', actor: 'verifier', agentId: 'w1', object: 'export' });
    assert.ok(kinds(dir).includes('self-review'));

    const clean = setup();
    appendEvent(clean, { verb: 'spawn', actor: 'implementer', agentId: 'w1', object: 'export' });
    appendEvent(clean, { verb: 'gate', actor: 'verifier', agentId: 'w2', object: 'export' });
    assert.equal(kinds(clean).includes('self-review'), false, 'a different agent is independent');
  });

  it('notices a handoff that left no artifact', () => {
    const dir = setup();
    appendEvent(dir, { verb: 'handoff', agentId: 'w1', object: 'export', detail: 'told w2 about the bug' });
    assert.ok(kinds(dir).includes('unrecorded-handoff'));
    // Writing the finding settles it: the exchange now survives the session.
    writeFinding(dir, { role: 'explorer', unit: 'export', body: 'the bug is in the encoder' });
    assert.equal(kinds(dir).includes('unrecorded-handoff'), false);
  });

  it('does not mistake a mode change or a claim release for a handoff', () => {
    const dir = setup();
    appendEvent(dir, { verb: 'handoff', object: 'mode M2', detail: 'was M1' });
    appendEvent(dir, { verb: 'handoff', object: 'some-unit', detail: 'claim released' });
    assert.equal(kinds(dir).includes('unrecorded-handoff'), false, 'housekeeping is not an exchange');
  });

  it('reports one finding per shape, not one per event', () => {
    const dir = setup();
    appendEvent(dir, { verb: 'spawn', actor: 'implementer', agentId: 'w1', object: 'export' });
    for (let i = 0; i < 5; i += 1) {
      appendEvent(dir, { verb: 'gate', actor: 'verifier', agentId: 'w1', object: 'export' });
    }
    assert.equal(kinds(dir).filter((k) => k === 'self-review').length, 1, 'the same shape twice is noise');
  });
});

describe('stop reasons and progress', () => {
  it('names every way a supervised run can stop', () => {
    // "It stopped" is not a report: the owner's first question is which of
    // these happened, and the answer changes what they do next.
    for (const reason of ['complete', 'attention', 'ceiling', 'horizon', 'repeated-failure', 'hung', 'no-progress']) {
      assert.ok(STOP_REASONS[reason], `${reason} is a named stop reason`);
      assert.match(describeStop(reason), new RegExp(reason));
    }
    assert.match(describeStop('hung', 'no output for 30m'), /no output for 30m/);
  });

  it('counts a commit, an event, a checkpoint edit, or a finished unit as progress', () => {
    const base = { head: 'abc', events: 3, checkpointMs: 1000, done: 1 };
    assert.equal(madeProgress(base, { ...base }), false, 'nothing changed is nothing done');
    assert.equal(madeProgress(base, { ...base, head: 'def' }), true);
    assert.equal(madeProgress(base, { ...base, events: 4 }), true);
    assert.equal(madeProgress(base, { ...base, checkpointMs: 2000 }), true);
    assert.equal(madeProgress(base, { ...base, done: 2 }), true);
  });

  it('kills an attempt that goes silent, and keeps the run going', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'silent', goal: 'g', mode: 'M2' });
    // An agent that prints nothing and never exits: alive by every process
    // measure, working by none.
    const script = join(root, 'hang.mjs');
    writeFileSync(script, 'setInterval(() => {}, 1000);\n');

    const config = { ...readConfig(paths.config), autonomy: { maxDays: 1, maxConsecutiveFailures: 2, silenceMinutes: 0.02 } };
    const code = await watch(paths, config, runId, ['node', script], {
      minWaitMs: 1,
      crashBackoffMs: 1,
      log: () => {},
    });
    assert.equal(code, 3, 'it stops rather than hanging forever');
    const journal = readFileSync(join(dir, 'journal.md'), 'utf8');
    assert.match(journal, /hung/, 'the reason is recorded, not just the stop');
    const attention = readFileSync(join(dir, 'ATTENTION.md'), 'utf8');
    assert.match(attention, /stopped producing output/);
  });
});

describe('rotation', () => {
  const setup = () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'rot', goal: 'g' });
    return dir;
  };

  it('refuses a trigger outside the three legal ones', () => {
    const dir = setup();
    // "It felt stuck" is how a run ends up on the strongest model for
    // everything, so the list is closed and the message says why.
    assert.throws(
      () => recordRotation(dir, { kind: 'model', to: 'strong', trigger: 'felt stuck' }),
      /trigger must be one of/,
    );
    assert.throws(() => recordRotation(dir, { kind: 'vibes', to: 'x', trigger: 'phase' }), /kind must be/);
    assert.throws(() => recordRotation(dir, { kind: 'model', to: '', trigger: 'phase' }), /rotate to/);
  });

  it('refuses to rotate a unit that is in flight unless it is abandoned out loud', () => {
    const dir = setup();
    appendEvent(dir, { verb: 'spawn', object: 'export', actor: 'implementer' });
    assert.equal(unitInFlight(dir, 'export'), true);
    assert.throws(
      () => recordRotation(dir, { kind: 'role', to: 'debugger', trigger: 'repeated-failure', unit: 'export' }),
      /in flight/,
    );
    const entry = recordRotation(dir, {
      kind: 'role', to: 'debugger', trigger: 'repeated-failure', unit: 'export', abandon: true,
    });
    assert.equal(entry.abandoned, true, 'abandonment is recorded, not implied');

    // A unit whose gate passed is no longer in flight and rotates freely.
    appendEvent(dir, { verb: 'gate', object: 'export', detail: 'pass' });
    assert.equal(unitInFlight(dir, 'export'), false);
  });

  it('puts a tier escalation in the ledger, where the money is', () => {
    const dir = setup();
    recordRotation(dir, { kind: 'model', from: 'cheap', to: 'strong', trigger: 'gate-failure' });
    const ledger = readLedger(dir);
    assert.equal(ledger.length, 1, 'an unexplained escalation is how a budget disappears');
    assert.equal(ledger[0].tier, 'strong');
    // A role rotation is not a spend, so it does not touch the ledger.
    recordRotation(dir, { kind: 'role', from: 'implementer', to: 'reviewer', trigger: 'phase' });
    assert.equal(readLedger(dir).length, 1);
  });

  it('flags an escalation that bought nothing', () => {
    const dir = setup();
    recordRotation(dir, { kind: 'model', from: 'cheap', to: 'strong', trigger: 'gate-failure' });
    let audit = rotationAudit(dir);
    assert.ok(audit.findings.some((f) => f.kind === 'escalation-without-result'));

    // A passing gate after the rotation settles it.
    appendEvent(dir, { verb: 'gate', detail: 'pass', object: 'tests' });
    audit = rotationAudit(dir);
    assert.equal(audit.findings.some((f) => f.kind === 'escalation-without-result'), false);
  });

  it('flags churn, because the unit is usually wrong rather than the worker', () => {
    const dir = setup();
    for (const to of ['debugger', 'explorer', 'implementer']) {
      recordRotation(dir, { kind: 'role', to, trigger: 'repeated-failure', unit: 'stubborn', abandon: true });
    }
    assert.ok(rotationAudit(dir).findings.some((f) => f.kind === 'churn'));
  });
});

describe('owner authority', () => {
  const setup = () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'auth', goal: 'g' });
    writeAttention(dir, {
      level: 'A1',
      question: 'Should we publish the package to the public registry?',
      why: 'w',
      needed: 'yes or no',
    });
    return dir;
  };

  it('treats a claim with no answered entry as untrusted', () => {
    const dir = setup();
    // The threat needs no attacker: a worker that read an approval in an old
    // issue can honestly and wrongly report that the owner approved this.
    const verdict = authorityCheck(dir, 'the owner approved publishing to the public registry');
    assert.equal(verdict.matched, false);
    assert.match(verdict.why, /no answered attention entry/);
  });

  it('recognises an authorization the owner actually gave', () => {
    const dir = setup();
    answerAttention(dir, {
      question: 'Should we publish the package to the public registry?',
      answer: 'yes, publish it',
      by: 'owner',
      via: 'dashboard',
    });
    const verdict = authorityCheck(dir, 'owner approved publishing the package to the public registry');
    assert.equal(verdict.matched, true);
    assert.equal(verdict.entry.by, 'owner');
    assert.equal(verdict.entry.via, 'dashboard', 'which surface answered it is part of the record');
  });

  it('does not let one answer authorize a different thing', () => {
    const dir = setup();
    answerAttention(dir, { question: 'Should we publish the package to the public registry?', answer: 'yes' });
    const verdict = authorityCheck(dir, 'the owner approved force-pushing the protected branch');
    assert.equal(verdict.matched, false, 'an answer authorizes what it answered, nothing else');
  });

  it('refuses to answer a question nobody asked, or to answer with nothing', () => {
    const dir = setup();
    assert.throws(() => answerAttention(dir, { question: 'something else entirely', answer: 'go' }), /no open entry matches/);
    assert.throws(
      () => answerAttention(dir, { question: 'Should we publish the package to the public registry?', answer: '  ' }),
      /authorizes nothing/,
    );
  });

  it('reports a decision that cites an authorization which does not exist', () => {
    const dir = setup();
    appendDecision(dir, {
      question: 'Publish now?',
      choice: 'published it',
      reason: 'a teammate said the owner had signed off',
      evidence: 'a message from another agent',
      authorization: 'the owner approved the release in standup',
    });
    const kinds = orchestrationCheck(dir).findings.map((f) => f.kind);
    assert.ok(kinds.includes('unmatched-authorization'));

    // Once the owner really answers it, the finding clears.
    answerAttention(dir, {
      question: 'Should we publish the package to the public registry?',
      answer: 'the owner approved the release in standup',
    });
    assert.equal(
      orchestrationCheck(dir).findings.some((f) => f.kind === 'unmatched-authorization'),
      false,
    );
  });
});

describe('the owner\'s layer is untouchable', () => {
  it('refuses a write to anything the owner owns that already exists', () => {
    const root = scratch();
    install(root);
    // Seeding an absent starter is how project/ gets its files; replacing one
    // that exists is the thing that must never happen.
    const starter = join(root, '.plumbline', 'project', 'brand-new.md');
    assert.equal(guardedWrite(root, starter, 'seeded\n'), 'seeded');
    assert.throws(() => guardedWrite(root, starter, 'overwritten\n'), /belongs to the owner/);
    assert.equal(readFileSync(starter, 'utf8'), 'seeded\n');

    for (const owned of ['plumbline.config.json', 'VISION.md']) {
      writeFileSync(join(root, owned), 'mine\n');
      assert.throws(() => guardedWrite(root, join(root, owned), 'theirs\n'), /belongs to the owner/);
    }
  });

  it('refuses anything resolving outside the project', () => {
    const root = scratch();
    install(root);
    // A user-level tool directory belongs to the owner across every project.
    assert.throws(
      () => guardedWrite(root, join(root, '..', 'escaped.md'), 'x'),
      /outside the project/,
    );
  });

  /**
   * The hostile fixture: owner content in every protected surface, then ten
   * upgrades. This is the test that would have caught the failure before it
   * ended trust in the tool, and #18 is about to put owner-authored roles into
   * the very directory upgrade fans out to.
   */
  it('survives ten upgrades with every owner file byte-identical', () => {
    const root = scratch();
    install(root);

    const owned = {
      'plumbline.config.json': null,
      '.plumbline/project/10-stack-and-commands.md': '# Mine\n\nEdited by the owner.\n',
      '.plumbline/project/99-house-rules.md': '# House rules\n\nNever on a Friday.\n',
      'VISION.md': '# My vision\n\nOnly I edit this.\n',
    };
    // Config keeps a field Plumbline does not manage, to prove unknown keys survive.
    const config = JSON.parse(readFileSync(join(root, 'plumbline.config.json'), 'utf8'));
    config.somethingOnlyIUse = { keep: true };
    owned['plumbline.config.json'] = `${JSON.stringify(config, null, 2)}\n`;

    for (const [rel, body] of Object.entries(owned)) {
      mkdirSync(join(root, rel, '..'), { recursive: true });
      writeFileSync(join(root, rel), body);
    }
    // Prose around the managed block in a bridge file the owner also writes in.
    const agents = join(root, 'AGENTS.md');
    const withProse = `# My own notes\n\nKeep these.\n\n${readFileSync(agents, 'utf8')}\n\nTrailing notes.\n`;
    writeFileSync(agents, withProse);

    for (let i = 0; i < 10; i += 1) upgrade(root);

    for (const [rel, body] of Object.entries(owned)) {
      assert.equal(readFileSync(join(root, rel), 'utf8'), body, `${rel} survived ten upgrades unchanged`);
    }
    const after = readFileSync(agents, 'utf8');
    assert.match(after, /# My own notes/, 'prose before the managed block survives');
    assert.match(after, /Trailing notes\./, 'prose after it survives too');
    assert.equal(
      JSON.parse(readFileSync(join(root, 'plumbline.config.json'), 'utf8')).somethingOnlyIUse.keep,
      true,
      'a config key Plumbline does not manage is not dropped',
    );
  });

  it('reports an owner file that looks Plumbline-authored', () => {
    const root = scratch();
    install(root);
    // The backstop for a future code path that bypasses the guard entirely.
    writeFileSync(join(root, 'VISION.md'), '# Vision\n\nManaged by Plumbline. Do not edit.\n');
    const { findings } = checkInstall(projectPaths(root), readConfig(join(root, 'plumbline.config.json')));
    const found = findings.find((f) => /looks like Plumbline wrote it/.test(f.what));
    assert.ok(found);
    assert.equal(found.level, 'error');
  });
});

describe('quality-gate hooks', () => {
  const guarded = (root) => ({
    ...readConfig(join(root, 'plumbline.config.json')),
    guard: 'on',
    gates: [{ name: 'tests', command: ['npm', 'test'] }],
  });

  it('installs and removes every guard hook with the one switch', () => {
    const root = scratch();
    install(root);
    const settingsFile = join(root, '.claude', 'settings.json');
    const hooks = () => JSON.parse(readFileSync(settingsFile, 'utf8')).hooks;

    // Default off: nothing that could refuse to finish.
    for (const event of ['Stop', 'TaskCompleted', 'TeammateIdle']) {
      assert.equal(hooks()[event], undefined, `${event} is not installed uninvited`);
    }

    const config = JSON.parse(readFileSync(join(root, 'plumbline.config.json'), 'utf8'));
    writeFileSync(join(root, 'plumbline.config.json'), JSON.stringify({ ...config, guard: 'on' }));
    upgrade(root);
    for (const event of ['Stop', 'TaskCompleted', 'TeammateIdle']) {
      assert.ok(hooks()[event], `${event} is wired`);
    }

    // Switching off must remove them, not leave them installed and inert.
    writeFileSync(join(root, 'plumbline.config.json'), JSON.stringify({ ...config, guard: 'off' }));
    upgrade(root);
    for (const event of ['Stop', 'TaskCompleted', 'TeammateIdle']) {
      assert.equal(hooks()[event], undefined, `${event} is removed with the switch`);
    }
  });

  it('blocks a task completing on the same contradiction Stop blocks on', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'teamed', goal: 'g' });
    writeFileSync(join(dir, 'completion.json'), JSON.stringify({ completedAt: stamp(), inferred: false }));

    const config = guarded(root);
    // One judgement, shared — two implementations would be two behaviours the
    // first time somebody changed only one of them.
    assert.deepEqual(taskCompletedGuard(paths, config), stopGuard(paths, config));
    assert.equal(taskCompletedGuard(paths, config).block, true);
  });

  it('refuses to let a teammate go idle holding a claim', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'idling', goal: 'g' });
    takeClaim(dir, { unit: 'export', files: ['src/export.js'], agent: 'w1' });

    const verdict = teammateIdleGuard(paths, guarded(root), { agent: 'w1' });
    assert.equal(verdict.block, true);
    assert.match(verdict.message, /still hold claims/);
    assert.match(verdict.message, /plumb claim release/, 'it says what to type');

    releaseClaim(dir, 'export');
    assert.equal(teammateIdleGuard(paths, guarded(root), { agent: 'w1' }).block, false);
  });

  it('refuses to let a teammate go idle having written nothing down', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'silent', goal: 'g' });
    appendEvent(dir, { verb: 'spawn', actor: 'explorer', agentId: 'w1', object: 'export' });

    const verdict = teammateIdleGuard(paths, guarded(root), { agent: 'w1' });
    assert.equal(verdict.block, true);
    // A finding that exists only in a reply dies with the session, and the next
    // attempt pays to learn it again.
    assert.match(verdict.message, /no finding written/);

    writeFinding(dir, { role: 'explorer', unit: 'export', body: 'what I found' });
    assert.equal(teammateIdleGuard(paths, guarded(root), { agent: 'w1' }).block, false);
  });

  it('does nothing at all while the guard is off', () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'unguarded', goal: 'g' });
    takeClaim(dir, { unit: 'export', files: ['src/export.js'], agent: 'w1' });
    assert.equal(teammateIdleGuard(paths, readConfig(join(root, 'plumbline.config.json'))).block, false);
  });
});

describe('model routing', () => {
  const setup = () => {
    const root = scratch();
    install(root);
    const { dir } = createRun(projectPaths(root), { slug: 'route', goal: 'g' });
    return dir;
  };

  it('says plainly when the routing rule is inert', () => {
    // models ships empty, so every delegate inherits the session model and the
    // rule applies to nothing. Silence about that is how it stays inert forever.
    const empty = tierStatus({ models: { cheap: '', standard: '', strong: '' } });
    assert.equal(empty.inert, true);
    assert.match(empty.why, /inherit the session model/);

    const full = tierStatus({ models: { cheap: 'small-1', standard: 'mid-1', strong: 'big-1' } });
    assert.equal(full.inert, false);
    assert.deepEqual(full.unmapped, []);
    assert.deepEqual(tierStatus({ models: { strong: 'big-1' } }).unmapped, ['cheap', 'standard']);
  });

  it('rejects a value that is obviously not an identifier, and still never guesses', () => {
    assert.deepEqual(validateModels({ models: { strong: 'claude-opus-5' } }), []);
    assert.match(validateModels({ models: { strong: 'the big one' } })[0], /whitespace/);
    assert.match(validateModels({ models: { cheap: 'x' } })[0], /too short/);
    // An unmapped tier is not a problem to report here — it is the default.
    assert.deepEqual(validateModels({ models: {} }), []);
  });

  it('reports both directions of mis-routing', () => {
    const dir = setup();
    addUnit(dir, { slug: 'sweep', files: ['docs/'], workClass: 'mechanical' });
    addUnit(dir, { slug: 'design', files: ['src/arch.md'], workClass: 'design' });
    appendSpend(dir, { unit: 'sweep', costUsd: 2, tier: 'strong' });
    appendSpend(dir, { unit: 'design', costUsd: 0.1, tier: 'cheap' });

    const kinds = routingAudit(dir).map((f) => f.kind);
    // The two most common budget mistakes are opposites, so both are reported.
    assert.ok(kinds.includes('over-tier'), 'mechanical work on the strongest model');
    assert.ok(kinds.includes('under-tier'), 'design decisions on the cheapest');
  });

  it('flags a model spent on work the plan called deterministic', () => {
    const dir = setup();
    addUnit(dir, { slug: 'codemod', files: ['src/gen.js'], workClass: 'deterministic' });
    appendSpend(dir, { unit: 'codemod', costUsd: 0.5, tier: 'cheap' });
    const findings = routingAudit(dir);
    assert.equal(findings[0].kind, 'model-on-deterministic');
    // The cheapest mistake to make and the easiest to miss: a script would have
    // done it for nothing.
    assert.match(findings[0].why, /no model at all/);
  });

  it('refuses to report a saving it cannot measure', () => {
    const dir = setup();
    assert.equal(routingSaving(dir).measurable, false);

    // One tier is not a comparison, and claiming a percentage from it would be
    // a flattering number rather than a measurement.
    appendSpend(dir, { unit: 'a', costUsd: 1, tokens: 1000, tier: 'strong' });
    const single = routingSaving(dir);
    assert.equal(single.measurable, false);
    assert.match(single.why, /only one tier/);
  });

  it('measures the saving against this run\'s own rates', () => {
    const dir = setup();
    // strong: $1 per 1000 tokens. cheap: $0.10 per 1000.
    appendSpend(dir, { unit: 'a', costUsd: 1, tokens: 1000, tier: 'strong' });
    appendSpend(dir, { unit: 'b', costUsd: 0.1, tokens: 1000, tier: 'cheap' });
    const saving = routingSaving(dir);
    assert.equal(saving.measurable, true);
    assert.equal(saving.actualUsd, 1.1);
    // Both units at the dearest observed rate would have been $2.
    assert.equal(saving.allStrongUsd, 2);
    assert.equal(saving.savedPct, 45);
  });
});

describe('the governed loop', () => {
  const setup = (mode = 'M1') => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'looping', goal: 'g', mode });
    return { paths, runId, dir, root };
  };
  const agent = (root, body) => {
    const file = join(root, 'agent.mjs');
    writeFileSync(file, body);
    return ['node', file];
  };
  const green = async () => [{ gate: 'tests', command: ['npm', 'test'], ok: true, ms: 1 }];
  const red = async () => [{ gate: 'tests', command: ['npm', 'test'], ok: false, ms: 1 }];

  it('names each persistence level rather than taking a number', () => {
    // "relentless" must never quietly come to mean "no ceilings".
    assert.equal(persistenceOf({}).name, 'steady', 'the default is the middle one');
    assert.equal(persistenceOf({ autonomy: { persistence: 'relentless' } }).name, 'relentless');
    assert.equal(persistenceOf({ autonomy: { persistence: 'nonsense' } }).name, 'steady');
    assert.equal(PERSISTENCE.cautious.stopOnFailedGate, true);
    assert.equal(PERSISTENCE.relentless.stopOnFailedGate, false);
  });

  it('exits only after two consecutive promises', () => {
    assert.equal(promiseCount('nothing here'), 0);
    assert.equal(promiseCount(`I will emit ${PROMISE} when done`), 1);
  });

  it('needs the promise twice, so one premature one does not end the run', async () => {
    const { paths, runId, root } = setup();
    // Emits the promise on every iteration; two in a row ends it, and the test
    // asserts it took two rather than one.
    const command = agent(root, `console.log('${PROMISE}');\n`);
    const result = await loop(paths, readConfig(join(root, 'plumbline.config.json')), runId, command, {
      runGatesFn: green, pauseMs: 1, log: () => {},
    });
    assert.equal(result.stopped, 'complete');
    assert.equal(result.iterations, 2, 'one promise is never enough');
  });

  it('stops at the first red gate when cautious, and continues when steady', async () => {
    const { paths, runId, root } = setup();
    const command = agent(root, 'process.exit(0);\n');
    const base = readConfig(join(root, 'plumbline.config.json'));

    const cautious = await loop(paths, { ...base, autonomy: { ...base.autonomy, persistence: 'cautious' } }, runId, command, {
      runGatesFn: red, pauseMs: 1, maxIterations: 5, log: () => {},
    });
    assert.equal(cautious.stopped, 'gate');
    assert.equal(cautious.iterations, 1, 'cautious asks early');

    const steady = await loop(paths, { ...base, autonomy: { ...base.autonomy, persistence: 'steady' } }, runId, command, {
      runGatesFn: red, pauseMs: 1, maxIterations: 5, log: () => {},
    });
    assert.equal(steady.stopped, 'breaker', 'steady works through it until the breaker trips');
  });

  it('trips the breaker on a repeating failure and raises an A1', async () => {
    const { paths, runId, dir, root } = setup();
    const command = agent(root, 'process.exit(1);\n');
    const result = await loop(paths, readConfig(join(root, 'plumbline.config.json')), runId, command, {
      runGatesFn: green, pauseMs: 1, maxIterations: 10, log: () => {},
    });
    assert.equal(result.stopped, 'breaker');
    // Never retry an identical failure blindly: the A1 carries the repeating one.
    const attention = readFileSync(join(dir, 'ATTENTION.md'), 'utf8');
    assert.match(attention, /no new passing state/);
  });

  it('stops on a ceiling at every level, because a loop without one is a defect', async () => {
    const { paths, runId, dir, root } = setup('M2');
    appendSpend(dir, { unit: 'expensive', costUsd: 9999 });
    const command = agent(root, `console.log('${PROMISE}');\n`);
    const base = readConfig(join(root, 'plumbline.config.json'));
    const result = await loop(
      paths,
      { ...base, autonomy: { ...base.autonomy, persistence: 'relentless' }, budgets: { ...base.budgets, maxCostUsd: 10 } },
      runId,
      command,
      { runGatesFn: green, pauseMs: 1, log: () => {} },
    );
    assert.equal(result.stopped, 'ceiling', 'relentless changes what counts as recoverable, never the limits');
    assert.equal(result.iterations, 0, 'it never even started an iteration past the ceiling');
  });
});

describe('worktrees', () => {
  const repo = () => {
    const root = scratch();
    install(root);
    const g = (args, cwd = root) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    g(['init', '-q']);
    g(['config', 'user.email', 'test@example.com']);
    g(['config', 'user.name', 'Test']);
    writeFileSync(join(root, 'app.js'), 'console.log(1);\n');
    writeFileSync(join(root, '.env'), 'SECRET=local-only\n');
    writeFileSync(join(root, '.gitignore'), '.env\n.plumbline/runs/\n');
    g(['add', '-A']);
    g(['commit', '-qm', 'first']);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'wt', goal: 'g' });
    addUnit(dir, { slug: 'alpha', files: ['src/alpha.js'] });
    addUnit(dir, { slug: 'beta', files: ['src/beta.js'] });
    return { root, paths, dir, g };
  };
  const config = { worktrees: { root: '.worktrees', copy: ['.env'], vary: { PORT: 3000 }, setup: [] } };

  it('copies the untracked env a new worktree would otherwise not have', () => {
    const { root, paths, dir } = repo();
    const created = createWorktree(paths, config, dir, 'alpha');
    assert.deepEqual(created.copied, ['.env']);
    assert.equal(readFileSync(join(created.path, '.env'), 'utf8'), 'SECRET=local-only\n');
    // And it must stay ignored inside the worktree, or the run commits a secret.
    // Neither the copied secret nor the file Plumbline generates may be swept
    // up by a `git add -A` — a per-worktree port in shared history is a bug
    // that only shows up on someone else's machine.
    const status = execFileSync('git', ['status', '--porcelain'], { cwd: created.path, encoding: 'utf8' });
    assert.equal(status.trim(), '', 'the worktree is clean: nothing generated is committable');
  });

  it('gives each worktree a distinct value for every declared resource', () => {
    const { paths, dir } = repo();
    const alpha = createWorktree(paths, config, dir, 'alpha', { index: 0 });
    const beta = createWorktree(paths, config, dir, 'beta', { index: 1 });
    // Two units running the same suite fight over one port, and the failure
    // looks like flakiness rather than collision.
    assert.deepEqual(alpha.env, ['PORT=3001']);
    assert.deepEqual(beta.env, ['PORT=3002']);
    assert.notEqual(alpha.env[0], beta.env[0]);
  });

  it('refuses a worktree for a unit nobody planned', () => {
    const { paths, dir } = repo();
    assert.throws(() => createWorktree(paths, config, dir, 'ghost'), /not in the plan/);
  });

  it('reports a failed setup instead of leaving it to look like a code fault', () => {
    const { paths, dir } = repo();
    const failing = { worktrees: { ...config.worktrees, setup: ['node', '-e', 'process.exit(3)'] } };
    const created = createWorktree(paths, failing, dir, 'alpha');
    assert.match(created.setup, /^failed/, 'hours go into debugging the wrong thing otherwise');
  });

  it('refuses to discard uncommitted work in a worktree', () => {
    const { paths, dir } = repo();
    const created = createWorktree(paths, config, dir, 'alpha');
    writeFileSync(join(created.path, 'app.js'), 'console.log(2);\n');
    const refused = removeWorktree(paths, config, 'alpha');
    assert.equal(refused.removed, false);
    assert.match(refused.why, /uncommitted changes/, 'preserving what you did not create applies here too');
  });

  it('notices a stash while worktrees are live', () => {
    const { root, paths, dir, g } = repo();
    createWorktree(paths, config, dir, 'alpha');
    assert.equal(stashRisk(root), null, 'no stash, no risk');

    writeFileSync(join(root, 'app.js'), 'console.log(3);\n');
    g(['stash']);
    const risk = stashRisk(root);
    // .git is shared, so the symptom appears in a different worktree from the
    // one that caused it.
    assert.ok(risk);
    assert.match(risk.fix, /visible in all of them/);
  });
});

describe('the merge queue', () => {
  const repo = () => {
    const root = scratch();
    install(root);
    const g = (args, cwd = root) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    g(['init', '-q', '-b', 'main']);
    g(['config', 'user.email', 't@e.com']);
    g(['config', 'user.name', 'T']);
    // Run state must not be tracked, or `git add -A` on a unit branch sweeps it
    // in and every later checkout conflicts with the untracked copy.
    writeFileSync(join(root, '.gitignore'), '.plumbline/runs/\n');
    writeFileSync(join(root, 'a.txt'), 'base\n');
    writeFileSync(join(root, 'b.txt'), 'base\n');
    g(['add', '-A']);
    g(['commit', '-qm', 'base']);
    const paths = projectPaths(root);
    const { dir } = createRun(paths, { slug: 'q', goal: 'g' });
    addUnit(dir, { slug: 'alpha', files: ['a.txt'] });
    addUnit(dir, { slug: 'beta', files: ['b.txt'] });
    return { root, paths, dir, g };
  };
  const branch = (g, root, name, file, body) => {
    g(['checkout', '-q', '-b', name]);
    writeFileSync(join(root, file), body);
    g(['add', '-A']);
    g(['commit', '-qm', name]);
    g(['checkout', '-q', 'main']);
  };
  const green = async () => [{ gate: 'tests', command: ['t'], ok: true }];
  const red = async () => [{ gate: 'tests', command: ['t'], ok: false, tail: 'boom' }];

  it('lands a clean unit and records it', async () => {
    const { root, paths, dir, g } = repo();
    branch(g, root, 'wt/alpha', 'a.txt', 'alpha\n');
    queueAdd(dir, 'alpha');
    const [result] = await queueRun(paths, {}, dir, { runGatesFn: green });
    assert.equal(result.outcome, 'landed');
    assert.equal(readFileSync(join(root, 'a.txt'), 'utf8').replace(/\r\n/g, '\n'), 'alpha\n');
    assert.equal(pending(dir).length, 0, 'a landed unit leaves the queue');
  });

  it('evicts on a red gate and records the gate, not just the failure', async () => {
    const { root, paths, dir, g } = repo();
    branch(g, root, 'wt/alpha', 'a.txt', 'alpha\n');
    queueAdd(dir, 'alpha');
    const [result] = await queueRun(paths, {}, dir, { runGatesFn: red });
    assert.equal(result.outcome, 'evicted');
    // An eviction that records nothing is a unit that fails the same way twice.
    const record = readQueue(dir).find((e) => e.event === 'evicted');
    assert.deepEqual(record.gates, ['tests']);
    assert.match(record.output, /boom/);
    assert.match(record.range, /main\.\.wt\/alpha/);
  });

  it('runs the gates after the rebase, not before', async () => {
    const { root, paths, dir, g } = repo();
    // main moves after the branch is cut, so a unit that passed on its own
    // branch has not been tested against what landed underneath it.
    branch(g, root, 'wt/alpha', 'a.txt', 'alpha\n');
    writeFileSync(join(root, 'b.txt'), 'main moved\n');
    g(['add', '-A']);
    g(['commit', '-qm', 'main moves']);
    queueAdd(dir, 'alpha');
    let sawBoth = false;
    await queueRun(paths, {}, dir, {
      runGatesFn: async () => {
        sawBoth = readFileSync(join(root, 'b.txt'), 'utf8') === 'main moved\n';
        return green();
      },
    });
    assert.equal(sawBoth, true, 'the gate saw the rebased tree, including what landed underneath');
  });

  it('never lands two overlapping units in one pass', async () => {
    const { root, paths, dir, g } = repo();
    addUnit(dir, { slug: 'wide', files: ['a.txt', 'b.txt'] });
    branch(g, root, 'wt/alpha', 'a.txt', 'alpha\n');
    branch(g, root, 'wt/wide', 'b.txt', 'wide\n');
    queueAdd(dir, 'alpha');
    queueAdd(dir, 'wide');
    const results = await queueRun(paths, {}, dir, { runGatesFn: green });
    assert.equal(results[0].outcome, 'landed');
    assert.equal(results[1].outcome, 'deferred', 'the overlapping unit waits for the next pass');
    assert.match(results[1].why, /overlaps alpha/);
  });

  it('raises an A1 rather than rebasing forever', async () => {
    const { root, paths, dir, g } = repo();
    branch(g, root, 'wt/alpha', 'a.txt', 'alpha\n');
    queueAdd(dir, 'alpha');
    for (let i = 0; i < 3; i += 1) {
      await queueRun(paths, {}, dir, { runGatesFn: red });
      queueAdd(dir, 'alpha');
    }
    const results = await queueRun(paths, {}, dir, { runGatesFn: red });
    assert.equal(results[0].stormed, true);
    const attention = readFileSync(join(dir, 'ATTENTION.md'), 'utf8');
    assert.match(attention, /evicted/, 'the conflict history is in the entry, not lost');
  });

  it('refuses to queue a unit nobody planned', () => {
    const { dir } = repo();
    assert.throws(() => queueAdd(dir, 'ghost'), /not in the plan/);
  });
});

describe('the watchdog spawns where the work is', () => {
  it('runs the agent at the repository root, not inside the run directory', async () => {
    const root = scratch();
    install(root);
    const paths = projectPaths(root);
    const { runId, dir } = createRun(paths, { slug: 'cwd', goal: 'g' });
    // An agent spawned inside .plumbline/runs/<id>/ has no source in its
    // working directory: it cannot read the code, run the gates, or commit.
    // Unattended operation could not work at all, and the symptom was an agent
    // that looked busy and changed nothing.
    const probe = join(root, 'probe.mjs');
    writeFileSync(probe, "console.log('CWD=' + process.cwd()); process.exit(0);\n");
    await watch(paths, { ...readConfig(paths.config), watchdog: 'off' }, runId, ['node', probe], {
      minWaitMs: 1, log: () => {},
    });
    const output = readFileSync(join(dir, 'agent-output.log'), 'utf8');
    assert.match(output, /CWD=/);
    assert.doesNotMatch(output, /\.plumbline[/\\]runs/, 'never the run directory');
    assert.ok(output.includes(`CWD=${realpathSync(root)}`) || output.includes(`CWD=${root}`), 'the repository root');
  });
});
