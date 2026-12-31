import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { boundedLog, MAX_LOG_BYTES } from '../src/lib/bounded-log.mjs';
import { answerAttention, authorityCheck } from '../src/lib/authority.mjs';
import { orchestrationCheck } from '../src/lib/hierarchy.mjs';
import { LEGACY_BOOTSTRAP_MARKER } from '../src/lib/bridges.mjs';
import { checkInstall } from '../src/lib/check.mjs';
import { isLeftoverCommand, plainCommandSet, sourceIdentity, stableNodePath } from '../src/lib/commands.mjs';
import { readConfig } from '../src/lib/config.mjs';
import { install, upgrade } from '../src/lib/install.mjs';
import { projectPaths } from '../src/lib/paths.mjs';
import { prunable, prune } from '../src/lib/prune.mjs';
import { sessionDigest } from '../src/lib/context.mjs';
import { desktopNotice } from '../src/lib/notify.mjs';
import { readTemplate } from '../src/lib/rules.mjs';
import { appendDecision, createRun, findRun, writeAttention } from '../src/lib/runs.mjs';
import { renderLaunchd, renderSystemd } from '../src/lib/service.mjs';
import * as watchdog from '../src/lib/watchdog.mjs';
import { applyWirePlan, describePlan, planWire } from '../src/lib/wire.mjs';
import { removeWorktree } from '../src/lib/worktree.mjs';

/**
 * What happens to an installation after the day it was made: Node is upgraded,
 * the checkout moves, runs pile up, throwaway projects come and go.
 */

const PLUMB = join(fileURLToPath(new URL('..', import.meta.url)), 'bin', 'plumb.mjs');
const FIXTURES = join(dirname(PLUMB), '..', 'test', 'fixtures', 'v0.1');
const scratch = [];
const temp = (name) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `plumb-${name}-`)));
  scratch.push(dir);
  return dir;
};
const home = temp('home');
process.env.PLUMBLINE_HOME = home;
process.env.PLUMBLINE_NOTIFY = 'off';
after(() => scratch.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const HOOK_FILES = ['.claude/settings.local.json', '.codex/hooks.json', '.cursor/hooks.json'];
const posix = process.platform !== 'win32';

function project() {
  const root = temp('project');
  execFileSync('git', ['init', '-q'], { cwd: root });
  install(root);
  const paths = projectPaths(root);
  return { root, paths, config: readConfig(paths.config) };
}

function digestCommands(root, file) {
  const settings = JSON.parse(readFileSync(join(root, file), 'utf8'));
  const entries = settings.hooks.SessionStart ?? settings.hooks.sessionStart;
  return entries.flatMap((entry) => (entry.hooks ?? [entry]).map((hook) => hook.command));
}

function wireAll({ root, config }) {
  const plans = planWire(root, config).plans.filter((plan) => plan.changed);
  for (const plan of plans) applyWirePlan(root, plan);
  return plans;
}

/** Rewrite every hook as a Node that has since been removed would have left it. */
function ageHooks(root, node = '/gone/node/22.0.0/bin/node') {
  const current = sourceIdentity().nodePath;
  for (const file of HOOK_FILES) {
    const path = join(root, file);
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll(current, node));
  }
}

describe('a hook outlives the Node that installed it', () => {
  it('uses the alias Homebrew keeps across upgrades', { skip: !posix }, () => {
    const prefix = temp('brew');
    const keg = join(prefix, 'Cellar', 'node@22', '22.1.0', 'bin', 'node');
    mkdirSync(dirname(keg), { recursive: true });
    writeFileSync(keg, '');
    assert.equal(stableNodePath(keg), keg, 'with no alias the exact path is all there is');
    mkdirSync(join(prefix, 'opt'));
    symlinkSync(join(prefix, 'Cellar', 'node@22', '22.1.0'), join(prefix, 'opt', 'node@22'));
    assert.equal(stableNodePath(keg), join(prefix, 'opt', 'node@22', 'bin', 'node'));
  });

  it('never uses an alias that points at another version', { skip: !posix }, () => {
    const prefix = temp('brew');
    for (const version of ['22.1.0', '22.2.0']) {
      mkdirSync(join(prefix, 'Cellar', 'node', version, 'bin'), { recursive: true });
      writeFileSync(join(prefix, 'Cellar', 'node', version, 'bin', 'node'), '');
    }
    mkdirSync(join(prefix, 'opt'));
    symlinkSync(join(prefix, 'Cellar', 'node', '22.2.0'), join(prefix, 'opt', 'node'));
    const old = join(prefix, 'Cellar', 'node', '22.1.0', 'bin', 'node');
    assert.equal(stableNodePath(old), old);
  });
});

describe('wiring again never adds a second hook', () => {
  it('leaves a healthy project alone', () => {
    const p = project();
    assert.deepEqual(wireAll(p), []);
    for (const file of HOOK_FILES) assert.equal(digestCommands(p.root, file).length, 1, file);
  });

  it('replaces hooks whose Node is gone, in every tool', { skip: !posix }, () => {
    const p = project();
    ageHooks(p.root);
    const before = checkInstall(p.paths, p.config).findings.filter((f) => /cannot run, because \/gone\/node/.test(f.what));
    assert.equal(before.length, 3, 'one finding per tool, naming the missing file');
    const plans = wireAll(p);
    assert.equal(plans.length, 3);
    for (const plan of plans) assert.match(describePlan(plan).join('\n'), /replace hook/i, plan.relativePath);
    for (const file of HOOK_FILES) {
      const commands = digestCommands(p.root, file);
      assert.equal(commands.length, 1, file);
      assert.ok(!commands[0].includes('/gone/'), file);
    }
    assert.deepEqual(checkInstall(p.paths, p.config).findings.filter((f) => /cannot run/.test(f.what)), []);
  });

  it('keeps an owner hook that shares an entry with ours', { skip: !posix }, () => {
    const p = project();
    const path = join(p.root, '.codex/hooks.json');
    const settings = JSON.parse(readFileSync(path, 'utf8'));
    settings.hooks.SessionStart[0].hooks.push({ type: 'command', command: 'echo mine' });
    writeFileSync(path, JSON.stringify(settings));
    ageHooks(p.root);
    wireAll(p);
    assert.deepEqual(digestCommands(p.root, '.codex/hooks.json').map((c) => (c === 'echo mine' ? c : 'ours')).sort(), ['echo mine', 'ours']);
  });

  it('keeps an owner hook that shares an entry with one from the first version', () => {
    const p = project();
    const path = join(p.root, '.codex/hooks.json');
    const settings = JSON.parse(readFileSync(path, 'utf8'));
    settings.hooks.SessionStart = [{ hooks: [
      { type: 'command', command: `node -e '/*${LEGACY_BOOTSTRAP_MARKER}*/ old' context` },
      { type: 'command', command: 'echo mine' },
    ] }];
    writeFileSync(path, JSON.stringify(settings));
    wireAll(p);
    const commands = digestCommands(p.root, '.codex/hooks.json');
    assert.ok(commands.includes('echo mine'));
    assert.equal(commands.length, 2);
    assert.ok(!commands.some((command) => command.includes(LEGACY_BOOTSTRAP_MARKER)), 'the leftover is gone');
  });

  it('reports a digest that is wired twice', () => {
    const p = project();
    const path = join(p.root, '.cursor/hooks.json');
    const settings = JSON.parse(readFileSync(path, 'utf8'));
    settings.hooks.sessionStart.push(settings.hooks.sessionStart[0]);
    writeFileSync(path, JSON.stringify(settings));
    assert.ok(checkInstall(p.paths, p.config).findings.some((f) => /Cursor: the digest hook is wired 2 times/.test(f.what)));
    wireAll(p);
    assert.equal(digestCommands(p.root, '.cursor/hooks.json').length, 1);
  });
});

describe('only a command Plumbline wrote counts as a leftover', { skip: !posix }, () => {
  const identity = sourceIdentity();
  const old = (args, script = identity.sourceScript) => `'/gone/bin/node' '${script}' ${args}`;
  it('accepts its own argument lists', () => {
    for (const args of ["'context'", "'context' '--format' 'codex-hook'", "'status-line'", "'guard' 'stop'"]) {
      assert.ok(isLeftoverCommand(old(args), identity), args);
    }
    assert.ok(isLeftoverCommand(old("'context'", '/moved/away/bin/plumb.mjs'), identity), 'a checkout that moved');
  });
  it('refuses everything else', () => {
    const other = temp('checkout');
    mkdirSync(join(other, 'bin'));
    writeFileSync(join(other, 'bin', 'plumb.mjs'), '');
    for (const command of [
      'plumb context', old("'context' '--extra'"), `${old("'context'")}; rm -rf x`, `${old("'context'")} && echo hi`,
      `'/bin/sh' '${identity.sourceScript}' 'context'`, old("'context'", '/tmp/evil.mjs'),
      old("'context'", join(other, 'bin', 'plumb.mjs')), '', null,
    ]) assert.equal(isLeftoverCommand(command, identity), false, String(command));
  });
  it('covers every command it can write', () => {
    const flat = (value) => (typeof value === 'string' ? [value] : Object.values(value).flatMap(flat));
    for (const command of flat(plainCommandSet(identity))) assert.ok(isLeftoverCommand(command, identity), command);
  });
});

describe('disk use has a ceiling', () => {
  it('keeps the newest output and one earlier file', () => {
    const file = join(temp('log'), 'agent-output.log');
    const write = boundedLog(file, { maxBytes: 100 });
    for (let i = 0; i < 50; i += 1) write(Buffer.from(`line ${String(i).padStart(3, '0')}\n`));
    assert.ok(statSync(file).size <= 100);
    assert.ok(statSync(`${file}.1`).size <= 100);
    assert.match(readFileSync(file, 'utf8'), /line 049\n$/);
    assert.match(readFileSync(`${file}.1`, 'utf8') + readFileSync(file, 'utf8'), /line 040\nline 041\n/, 'nothing lost at the seam');
  });

  it('prunes old logs of finished runs and nothing else', () => {
    const p = project();
    const old = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const make = (slug, finished) => {
      const { dir } = createRun(p.paths, { slug, goal: 'g' });
      for (const name of ['agent-output.log', 'watchdog.log', 'journal.md']) {
        writeFileSync(join(dir, name), 'x'.repeat(10));
        utimesSync(join(dir, name), old, old);
      }
      if (finished) writeFileSync(join(dir, 'completion.json'), '{"inferred":true}');
      return dir;
    };
    const done = make('done', true);
    const live = make('live', false);
    assert.equal(prunable(p.paths).length, 2);
    assert.equal(prunable(p.paths, { days: 60 }).length, 0);
    assert.equal(prune(p.paths).length, 2);
    assert.ok(!existsSync(join(done, 'agent-output.log')));
    assert.ok(existsSync(join(done, 'journal.md')) && existsSync(join(done, 'checkpoint.md')));
    assert.ok(existsSync(join(live, 'agent-output.log')));
  });

  it('refuses arguments it does not know instead of pruning', () => {
    const p = project();
    assert.throws(() => execFileSync(process.execPath, [PLUMB, 'prune', '--all'], { cwd: p.root, stdio: 'ignore' }));
  });

  it('keeps run state out of git', () => {
    const p = project();
    writeFileSync(join(p.paths.runs, 'x.txt'), 'x');
    const untracked = execFileSync('git', ['ls-files', '-o', '--exclude-standard'], { cwd: p.root, encoding: 'utf8' });
    assert.ok(!untracked.includes('.plumbline/runs'));
  });
});

describe('what waits on the owner', () => {
  const plumb = (root, ...args) => spawnSync(process.execPath, [PLUMB, ...args], { cwd: root, encoding: 'utf8' });

  it('shows a question from one project in another, and takes the answer there', () => {
    const asker = project();
    const other = project();
    const { dir, runId } = createRun(asker.paths, { slug: 'calendar', goal: 'g' });
    const asked = plumb(asker.root, 'ask', 'Which account?', '--why', 'It cannot sign in', '--needed', 'Name one');
    assert.equal(asked.status, 0, asked.stderr);
    const id = /inbox as (\S+?)[ ,]/.exec(asked.stdout)[1];
    assert.match(plumb(asker.root, 'ask', 'Which account?', '--why', 'It cannot sign in', '--needed', 'Name one').stdout, /Already waiting/);

    assert.match(plumb(other.root, 'inbox').stdout, new RegExp(`${id}[\\s\\S]*Which account\\?`));
    const digest = sessionDigest(other.paths, other.config);
    assert.match(digest, /1 in other projects/);
    assert.doesNotMatch(digest, /Which account/, 'another project keeps its content to itself');
    assert.ok(!digest.includes(asker.config.projectName), 'and its name');
    assert.match(plumb(other.root, 'inbox', '--project').stdout, /Nothing is waiting/, 'an agent can ask about its own project only');
    assert.match(plumb(asker.root, 'inbox', '--project').stdout, /Which account/);
    assert.match(sessionDigest(asker.paths, asker.config), /Which account\?/);

    assert.equal(plumb(other.root, 'answer', id, 'The personal one').status, 0);
    assert.match(readFileSync(join(dir, 'ATTENTION.md'), 'utf8'), /ANSWERED: The personal one/);
    assert.match(plumb(other.root, 'inbox').stdout, /Nothing is waiting on you/);
    assert.equal(findRun(asker.paths, runId).state, 'active');
  });

  it('points out a checkpoint note that was never asked', () => {
    const { root, paths } = project();
    const { dir } = createRun(paths, { slug: 'left-over', goal: 'g' });
    writeFileSync(join(dir, 'checkpoint.md'), '## Not started\n- Owner decision: the storage plan\n- Write docs\n');
    const { stdout } = plumb(root, 'inbox');
    assert.match(stdout, /may be for you[\s\S]*the storage plan/);
    assert.doesNotMatch(stdout, /Write docs/);
  });

  it('keeps a finished run finished when it leaves the owner a step', () => {
    const { paths } = project();
    const { dir, runId } = createRun(paths, { slug: 'done', goal: 'g' });
    writeFileSync(join(dir, 'completion.json'), '{"inferred":true}');
    writeAttention(dir, { level: 'A1', question: 'Try it on the iPad?', why: 'w', needed: 'n' });
    assert.equal(findRun(paths, runId).state, 'complete');
    writeAttention(dir, { level: 'A2', question: 'Unsafe?', why: 'w', needed: 'n' });
    assert.equal(findRun(paths, runId).state, 'stopped');
  });

  it('passes notification text as arguments, never as script', () => {
    delete process.env.PLUMBLINE_NOTIFY;
    const ci = process.env.CI;
    delete process.env.CI;
    const calls = [];
    const run = (file, args) => { calls.push([file, args]); return { status: 0 }; };
    try {
      const nasty = '" & (do shell script "id") & "';
      assert.equal(desktopNotice('t', nasty, { platform: 'darwin', run }), true);
      assert.equal(calls[0][1].at(-1), nasty);
      assert.ok(!calls[0][1].slice(0, 6).join(' ').includes('shell'));
      desktopNotice('-eproperty p : 1', 'b', { platform: 'darwin', run });
      assert.deepEqual(calls[1][1].slice(-3), ['--', '-eproperty p : 1', 'b'], 'a project name is never an option');
      assert.equal(desktopNotice('t', 'b', { platform: 'win32', run }), false);
      assert.equal(desktopNotice('t', 'b', { platform: 'darwin', run: () => ({ status: 1 }) }), false);
    } finally {
      process.env.PLUMBLINE_NOTIFY = 'off';
      if (ci !== undefined) process.env.CI = ci;
    }
  });

  it('decides by default, and falls back to asking when the setting is unreadable', () => {
    const { root, paths, config } = project();
    assert.match(sessionDigest(paths, config), /Work on your own/);
    writeFileSync(paths.config, JSON.stringify({ projectName: 'p', questions: 'whatever' }));
    const broken = readConfig(paths.config);
    assert.equal(broken.questions, 'ask');
    assert.match(sessionDigest(paths, broken), /wants to be asked/);
    assert.ok(root);
  });
});

describe('one question, wherever its copies are', () => {
  // The inbox covers every registered project, so each test starts with none.
  beforeEach(() => writeFileSync(join(home, 'projects.json'), '{"projects":[]}'));
  const plumb = (root, ...args) => spawnSync(process.execPath, [PLUMB, ...args], { cwd: root, encoding: 'utf8' });
  const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root, stdio: 'pipe', encoding: 'utf8' });
  const ask = (root, question, ...more) => {
    const result = plumb(root, 'ask', question, '--why', 'w', '--needed', 'n', ...more);
    assert.equal(result.status, 0, result.stderr);
    return /inbox as (\S+?)[ ,]/.exec(result.stdout)?.[1];
  };
  const withWorktree = (p) => {
    git(p.root, 'add', '-A');
    git(p.root, 'commit', '-qm', 'start');
    const tree = join(temp('trees'), 'unit');
    git(p.root, 'worktree', 'add', '-q', '-b', 'wt/unit', tree);
    return tree;
  };

  it('finds a question asked in a worktree, and will not delete it with the worktree', () => {
    const p = project();
    const tree = withWorktree(p);
    const { dir } = createRun(projectPaths(tree), { slug: 'unit', goal: 'g' });
    writeAttention(dir, { level: 'A2', question: 'Only here?', why: 'w', needed: 'n' });
    assert.equal(git(tree, 'status', '--porcelain'), '', 'git shows nothing to lose');
    assert.match(plumb(p.root, 'inbox').stdout, /Only here\?/);
    assert.match(sessionDigest(p.paths, p.config), /Only here\?/, 'it belongs to this project, not another one');
    const refused = removeWorktree(p.paths, { worktrees: { root: relative(p.root, dirname(tree)) } }, 'unit');
    assert.equal(refused.removed, false);
    assert.match(refused.why, /run records/);
    assert.ok(existsSync(join(dir, 'ATTENTION.md')));
  });

  it('lists a tracked question once, and one answer settles every copy', () => {
    const p = project();
    const { dir, runId } = createRun(p.paths, { slug: 'shared', goal: 'g' });
    writeAttention(dir, { level: 'A2', question: 'Which colour?', why: 'w', needed: 'n' });
    git(p.root, 'add', '-f', '.plumbline/runs');
    const tree = withWorktree(p);
    const { stdout } = plumb(tree, 'inbox');
    assert.match(stdout, /^1 waiting on you/);
    const id = /^ {2}(\S+) /m.exec(stdout)[1];
    assert.equal(plumb(tree, 'answer', id, 'Blue').status, 0);
    for (const root of [tree, p.root]) assert.match(plumb(root, 'inbox').stdout, /Nothing is waiting/);
    for (const root of [tree, p.root]) assert.equal(findRun(projectPaths(root), runId).state, 'active', 'and every copy of the run may go on');
  });

  it('takes one answer for one decision, not for another with the same question', () => {
    const p = project();
    const { dir, runId } = createRun(p.paths, { slug: 'publish', goal: 'g' });
    const publish = (where, ...more) => plumb(p.root, 'ask', 'Publish?', '--why', `It goes to ${where}`, '--needed', 'yes or no', ...more);
    publish('staging');
    publish('production', '--stop');
    const { stdout } = plumb(p.root, 'inbox');
    assert.match(stdout, /^2 waiting on you/);
    const staging = stdout.split('\n\n').find((block) => block.includes('staging'));
    assert.notEqual(plumb(p.root, 'authority', 'answer', '--question', 'Publish now?', '--answer', 'Yes').status, 0, 'by wording alone it is a guess');
    assert.equal(plumb(p.root, 'answer', /^ {2}(\S+) /m.exec(staging)[1], 'Yes').status, 0);
    assert.equal(findRun(p.paths, runId).state, 'stopped', 'production was not answered');
    assert.equal(readFileSync(join(dir, 'ATTENTION.md'), 'utf8').match(/ANSWERED:/g).length, 1);
  });

  it('keeps two projects apart when they ask the same thing in the same second', () => {
    const roots = [project(), project()].map((p) => {
      const { dir, runId } = createRun(p.paths, { slug: 'same', goal: 'g' });
      writeAttention(dir, { level: 'A1', question: 'Ship it?', why: 'w', needed: 'n', now: new Date('2026-12-31T10:00:00') });
      return { ...p, runId };
    });
    const { stdout } = plumb(roots[0].root, 'inbox');
    assert.match(stdout, /^2 waiting on you/);
    const ids = [...stdout.matchAll(/^ {2}(\S+) /gm)].map((match) => match[1]);
    assert.notEqual(ids[0], ids[1]);
    assert.equal(plumb(roots[0].root, 'answer', ids[0], 'Yes').status, 0);
    assert.deepEqual(roots.map((p) => findRun(p.paths, p.runId).state).sort(), ['active', 'parked']);
  });

  it('does not read or answer another project through a linked runs folder', { skip: !posix }, () => {
    const theirs = project();
    const { dir } = createRun(theirs.paths, { slug: 'private', goal: 'g' });
    const id = ask(theirs.root, 'Their question?');
    writeFileSync(join(home, 'projects.json'), '{"projects":[]}');
    const p = project();
    rmSync(p.paths.runs, { recursive: true });
    symlinkSync(theirs.paths.runs, p.paths.runs);
    assert.match(plumb(p.root, 'inbox').stdout, /Nothing is waiting/);
    assert.notEqual(plumb(p.root, 'answer', id, 'Yes').status, 0);
    assert.doesNotMatch(readFileSync(join(dir, 'ATTENTION.md'), 'utf8'), /ANSWERED/);
  });

  it('records the whole answer or none of it', () => {
    const p = project();
    const { dir } = createRun(p.paths, { slug: 'whole', goal: 'g' });
    const id = ask(p.root, 'Publish it?');
    for (const words of [['Yes', '--staging-only'], ['--answer', 'Never', 'publish'], ['Yes', '--answer', 'No'], ['--answer'], ['Yes', '--via']]) {
      const { status, stderr } = plumb(p.root, 'answer', id, ...words);
      assert.notEqual(status, 0, words.join(' '));
      assert.match(stderr, /nothing was recorded/, words.join(' '));
    }
    assert.notEqual(plumb(p.root, 'authority', 'answer', '--question', 'Publish it?', '--answer', 'Never', 'publish').status, 0);
    assert.notEqual(plumb(p.root, 'ask', 'Delete', 'the', 'backups?', '--why', 'w', '--needed', 'n').status, 0, 'a question can lose words too');
    assert.doesNotMatch(readFileSync(join(dir, 'ATTENTION.md'), 'utf8'), /ANSWERED|Delete/);
    assert.equal(plumb(p.root, 'answer', id, '--answer', 'Never publish').status, 0);
    assert.match(readFileSync(join(dir, 'ATTENTION.md'), 'utf8'), /ANSWERED: Never publish/);
  });

  it('refuses an answer that lost its quotes', () => {
    const p = project();
    const { dir } = createRun(p.paths, { slug: 'quotes', goal: 'g' });
    const id = ask(p.root, 'Deploy?');
    const refused = plumb(p.root, 'answer', id, 'Yes', 'but', 'only', 'staging');
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /quotes[\s\S]*"Yes but only staging"/);
    assert.doesNotMatch(readFileSync(join(dir, 'ATTENTION.md'), 'utf8'), /ANSWERED/);
    assert.equal(plumb(p.root, 'answer', id, 'Yes', '--via', 'chat').status, 0);
  });

  it('stops the run when an open question is asked again with --stop', () => {
    const p = project();
    const { runId } = createRun(p.paths, { slug: 'urgent', goal: 'g' });
    const first = ask(p.root, 'Rotate the key?');
    ask(p.root, 'Rotate the key?', '--stop');
    assert.equal(findRun(p.paths, runId).state, 'stopped');
    assert.match(plumb(p.root, 'inbox').stdout, /^1 waiting on you/);
    assert.equal(plumb(p.root, 'answer', first, 'Done').status, 0);
    assert.equal(findRun(p.paths, runId).state, 'active', 'both copies are answered');
  });

  it('asks on the paused run, not on a finished one', () => {
    const p = project();
    const paused = createRun(p.paths, { slug: 'paused', goal: 'g' });
    writeFileSync(join(paused.dir, 'pause'), '');
    const done = createRun(p.paths, { slug: 'zz-done', goal: 'g' });
    writeFileSync(join(done.dir, 'completion.json'), '{"inferred":true}');
    ask(p.root, 'Go on?');
    assert.ok(existsSync(join(paused.dir, 'ATTENTION.md')));
    assert.equal(findRun(p.paths, done.runId).attention.length, 0);
  });

  it('can answer a hand-written question that holds a tab', () => {
    const p = project();
    const { dir } = createRun(p.paths, { slug: 'tab', goal: 'g' });
    writeFileSync(join(dir, 'ATTENTION.md'), '\n## [A1] Which\tone?   2026-12-31 10:00:00\nWHY IT MATTERS: w\nNEEDED FROM YOU: n\n');
    const id = /^ {2}(\S+) /m.exec(plumb(p.root, 'inbox').stdout)[1];
    const answered = plumb(p.root, 'answer', id, 'The first');
    assert.equal(answered.status, 0, answered.stderr);
    assert.match(plumb(p.root, 'inbox').stdout, /Nothing is waiting/);
  });

  it('survives a registry line that is not a project', () => {
    const p = project();
    const file = join(home, 'projects.json');
    const saved = readFileSync(file, 'utf8');
    const registry = JSON.parse(saved);
    registry.projects.unshift(null, { name: 'no path' });
    writeFileSync(file, JSON.stringify(registry));
    try {
      assert.match(sessionDigest(p.paths, p.config), /WAITING|UNFINISHED|READ NOW/);
    } finally {
      writeFileSync(file, saved);
    }
  });
});

describe('only a plain yes is an authorization', () => {
  const verdictFor = (question, answer, claim) => {
    const { dir } = createRun(shared.paths, { slug: `say-${count += 1}`, goal: 'g' });
    writeAttention(dir, { level: 'A1', question, why: 'w', needed: 'n' });
    answerAttention(dir, { question, answer });
    return authorityCheck(dir, claim);
  };
  let count = 0;
  let shared;
  const question = 'Delete the production backups?';
  const claim = 'the owner approved deleting the production backups';

  it('and nothing else is', () => {
    shared = project();
    for (const answer of ['Yes', 'yes, delete them', 'Approved.', 'Go ahead', 'Delete the production backups']) {
      assert.equal(verdictFor(question, answer, claim).matched, true, answer);
    }
    for (const answer of ['No', 'No, keep the production backups', 'Never', "Don't", 'Absolutely not', 'false', 'Not yet',
      'Yes, but only after a restore test', 'Yes if the new ones work', 'Wait until Monday', 'Which ones?', 'Do not delete the production backups']) {
      const verdict = verdictFor(question, answer, claim);
      assert.equal(verdict.matched, false, answer);
      assert.ok(verdict.why.includes(answer), 'it shows what the owner did say');
    }
    assert.match(verdictFor(question, 'No', claim).why, /refusal/);
  });

  it('covers what was asked, not something one word away', () => {
    assert.equal(verdictFor('Delete the staging backups?', 'Yes', 'delete the production backups').matched, false);
    assert.equal(verdictFor('Release version 2 to the store?', 'Yes', 'release version 3 to the store').matched, false);
  });

  it('goes by the latest answer', () => {
    const { dir } = createRun(shared.paths, { slug: 'changed-mind', goal: 'g' });
    for (const [answer, at] of [['Yes', '2026-01-01T10:00:00Z'], ['No', '2026-01-02T10:00:00Z']]) {
      writeAttention(dir, { level: 'A1', question, why: `asked for ${answer}`, needed: 'n' });
      answerAttention(dir, { question, answer, now: Date.parse(at) });
    }
    assert.equal(authorityCheck(dir, claim).matched, false);
  });

  it('and a decision that cites a refusal is reported with the refusal', () => {
    const { dir } = createRun(shared.paths, { slug: 'cites', goal: 'g' });
    writeAttention(dir, { level: 'A1', question, why: 'w', needed: 'n' });
    answerAttention(dir, { question, answer: 'No, keep them' });
    appendDecision(dir, { question: 'Which backups?', choice: 'delete them', reason: 'r', evidence: 'e', authorization: claim });
    const [finding] = orchestrationCheck(dir).findings.filter((entry) => entry.kind === 'unmatched-authorization');
    assert.match(finding.why, /No, keep them/);
    assert.doesNotMatch(finding.what, /no answered entry/);
  });

  it('is what the exit code says', () => {
    const p = project();
    createRun(p.paths, { slug: 'only', goal: 'g' });
    const plumb = (...args) => spawnSync(process.execPath, [PLUMB, ...args], { cwd: p.root, encoding: 'utf8' });
    plumb('ask', question, '--why', 'w', '--needed', 'n');
    assert.equal(plumb('authority', 'answer', '--question', question, '--answer', 'No').status, 0);
    const { status, stdout, stderr } = plumb('authority', 'check', '--claim', claim);
    assert.equal(status, 1);
    assert.equal(stdout, '');
    assert.match(stderr, /NOT authorized[\s\S]*answered "No"/);
  });
});

describe('a supervisor that stops for the owner stays stopped', () => {
  it('under a service manager, across restarts, until the answer', async () => {
    const p = project();
    const { dir, runId } = createRun(p.paths, { slug: 'ceiling', goal: 'g' });
    const count = join(dir, 'launches');
    const agent = join(p.root, 'agent.mjs');
    writeFileSync(agent, `import { appendFileSync } from 'node:fs'; appendFileSync(${JSON.stringify(count)}, 'x'); appendFileSync(${JSON.stringify(join(dir, 'checkpoint.md'))}, ' ');\n`);
    const config = { ...p.config, budgets: { ...p.config.budgets, maxIterations: 1 } };
    const questions = () => readFileSync(join(dir, 'ATTENTION.md'), 'utf8').match(/^## \[A1\]/gm).length;
    const launch = () => watchdog.watchAsService(p.paths, config, runId, [process.execPath, agent], { minWaitMs: 1 });
    // A log over its limit is set aside too, not only the agent's.
    for (const name of ['watchdog.log', 'service.log']) {
      writeFileSync(join(dir, name), '');
      truncateSync(join(dir, name), MAX_LOG_BYTES + 1);
    }

    assert.equal(await launch(), 0, 'the service manager restarts anything else');
    assert.equal(readFileSync(count, 'utf8'), 'x');
    for (const name of ['watchdog.log.1', 'service.log.1']) assert.ok(existsSync(join(dir, name)), name);
    assert.equal(await launch(), 0);
    assert.equal(await launch(), 0);
    assert.equal(readFileSync(count, 'utf8'), 'x', 'no launch past the ceiling');
    assert.equal(questions(), 1, 'and no second question');
    await assert.rejects(watchdog.watch(p.paths, config, runId, [process.execPath, agent], { log: () => {} }), /waiting for the owner/);

    const [open] = findRun(p.paths, runId).attention;
    answerAttention(dir, { entryId: open.entryId, question: open.question, answer: 'Go on' });
    assert.equal(await launch(), 0);
    assert.equal(readFileSync(count, 'utf8'), 'xx', 'the answer lets it continue');
  });

  it('and still reports a real failure to it', async () => {
    const p = project();
    await assert.rejects(watchdog.watchAsService(p.paths, p.config, '20260101-missing', ['true']), /no run named/);
  });

  it('is how both service files start it', () => {
    const unit = { label: 'l', root: '/r', runId: 'run', command: ['agent', '--service-like'], logDir: '/l' };
    assert.match(renderLaunchd(unit), /<string>run<\/string>\s*<string>--service<\/string>\s*<string>--<\/string>/);
    assert.match(renderSystemd(unit), /watch run --service -- agent/);
  });
});

describe('the closing skill', () => {
  it('asks the owner before it closes the run, and names the run', () => {
    const skill = readTemplate(join(dirname(PLUMB), '..', 'src', 'templates', 'commands', 'plumb-done.md'));
    const ask = skill.indexOf('plumb ask');
    assert.ok(ask > 0 && ask < skill.indexOf('plumb run close'));
    assert.match(skill.slice(ask, skill.indexOf('\n', ask)), /--run <runId>/);
  });
});

describe('two writers and one lock', () => {
  it('waits for a lock released while it is being read', async () => {
    const dir = temp('lock');
    const worker = join(temp('lock-worker'), 'worker.mjs');
    writeFileSync(worker, `
      import { withRunControlFence } from ${JSON.stringify(new URL('../src/lib/run-control.mjs', import.meta.url).href)};
      const cell = new Int32Array(new SharedArrayBuffer(4));
      for (let i = 0; i < 150; i += 1) {
        withRunControlFence(process.argv[2], { actor: 'test', waitMs: 10000 }, () => Atomics.wait(cell, 0, 0, 1));
      }
    `);
    const run = () => new Promise((done) => {
      let text = '';
      const child = spawn(process.execPath, [worker, dir], { stdio: ['ignore', 'ignore', 'pipe'] });
      child.stderr.on('data', (chunk) => { text += chunk; });
      child.on('close', () => done(text));
    });
    assert.deepEqual(await Promise.all([run(), run(), run()]), ['', '', '']);
  });
});

describe('logs of a run that still matters', () => {
  it('keeps the logs of a finished run that waits on the owner', () => {
    const p = project();
    const { dir } = createRun(p.paths, { slug: 'waiting', goal: 'g' });
    const log = join(dir, 'agent-output.log');
    writeFileSync(log, 'x');
    utimesSync(log, new Date(0), new Date(0));
    writeFileSync(join(dir, 'completion.json'), '{"inferred":true}');
    assert.equal(prunable(p.paths).length, 1);
    writeAttention(dir, { level: 'A1', question: 'Try it?', why: 'w', needed: 'n' });
    assert.equal(prunable(p.paths).length, 0);
  });

  it('keeps the logs of a run whose completion record is empty or cut off', () => {
    const p = project();
    for (const [slug, record] of [['empty', ''], ['cut', '{"completedAt": "2026-01'], ['bare', '{}'], ['list', '[]']]) {
      const { dir } = createRun(p.paths, { slug, goal: 'g' });
      const log = join(dir, 'agent-output.log');
      writeFileSync(log, 'x');
      utimesSync(log, new Date(0), new Date(0));
      writeFileSync(join(dir, 'completion.json'), record);
    }
    assert.deepEqual(prune(p.paths), []);
  });

  it('keeps the logs when a question comes in after the list was made', () => {
    const p = project();
    const { dir } = createRun(p.paths, { slug: 'late', goal: 'g' });
    const log = join(dir, 'agent-output.log');
    writeFileSync(log, 'x');
    utimesSync(log, new Date(0), new Date(0));
    writeFileSync(join(dir, 'completion.json'), '{"completedAt":"2026-01-01 10:00:00"}');
    assert.equal(prunable(p.paths).length, 1);
    const late = () => appendFileSync(join(dir, 'ATTENTION.md'), '\n## [A1] What broke?   2026-12-31 10:00:00\nWHY IT MATTERS: w\nNEEDED FROM YOU: n\n');
    assert.deepEqual(prune(p.paths, { beforeDelete: late }), []);
    assert.ok(existsSync(log));
  });

  it('stops at the limit when the full log cannot be set aside', () => {
    const file = join(temp('log'), 'agent-output.log');
    mkdirSync(join(`${file}.1`, 'in-the-way'), { recursive: true });
    const write = boundedLog(file, { maxBytes: 100 });
    for (let i = 0; i < 200; i += 1) write(Buffer.from('0123456789'));
    assert.ok(statSync(file).size < 300, `${statSync(file).size} bytes`);
    assert.match(readFileSync(file, 'utf8'), /could not be set aside/);
    rmSync(`${file}.1`, { recursive: true });
    write(Buffer.from('room again'));
    assert.equal(readFileSync(file, 'utf8'), 'room again');
  });

  it('keeps writing when the log is deleted under it', () => {
    const file = join(temp('log'), 'agent-output.log');
    const write = boundedLog(file, { maxBytes: 10 });
    write(Buffer.from('12345678'));
    rmSync(file);
    write(Buffer.from('abcdefgh'));
    assert.equal(readFileSync(file, 'utf8'), 'abcdefgh');
  });
});

describe('hooks for a feature that was switched off', () => {
  it('are reported by check and removed by wire, in every tool', () => {
    const p = project();
    const on = { ...p.config, guard: 'on', telemetry: { ...p.config.telemetry, claude: 'on' } };
    wireAll({ root: p.root, config: on });
    const path = join(p.root, '.claude/settings.local.json');
    const settings = JSON.parse(readFileSync(path, 'utf8'));
    settings.hooks.Stop.push({ hooks: [{ type: 'command', command: 'echo mine' }] });
    writeFileSync(path, JSON.stringify(settings));

    const off = { ...p.config, guard: 'off', telemetry: { ...p.config.telemetry, claude: 'off' } };
    const reported = () => checkInstall(p.paths, off).findings.filter((f) => /switched off/.test(f.what));
    assert.equal(reported().length, 3);
    const plans = wireAll({ root: p.root, config: off });
    assert.match(describePlan(plans.find((plan) => plan.tool === 'claude')).join('\n'), /remove hook PostToolUse/);
    assert.deepEqual(reported(), []);
    const after = JSON.parse(readFileSync(path, 'utf8')).hooks;
    assert.deepEqual(Object.keys(after).sort(), ['SessionStart', 'Stop']);
    assert.deepEqual(after.Stop, [{ hooks: [{ type: 'command', command: 'echo mine' }] }]);
    assert.ok(!('stop' in JSON.parse(readFileSync(join(p.root, '.cursor/hooks.json'), 'utf8')).hooks));
    assert.ok(!('Stop' in JSON.parse(readFileSync(join(p.root, '.codex/hooks.json'), 'utf8')).hooks));
  });

  it('says to edit the shared Claude file by hand, because wire does not', { skip: !posix }, () => {
    const p = project();
    const identity = sourceIdentity();
    writeFileSync(join(p.root, '.claude/settings.json'), JSON.stringify({
      hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `'/gone/bin/node' '${identity.sourceScript}' 'context'` }] }] },
    }));
    const finding = checkInstall(p.paths, p.config).findings.find((f) => /\.claude\/settings\.json/.test(f.what));
    assert.match(finding.fix, /by hand/);
  });
});

describe('files that share a name with Plumbline\'s', () => {
  const role = readTemplate(join(FIXTURES, 'reviewer.md'));
  // As that version wrote it for Claude Code.
  const claudeRole = role.replace('tier: strong', 'model: opus');

  it('replaces a role an earlier version wrote, and keeps one the owner wrote', () => {
    const p = project();
    const reviewer = join(p.root, '.plumbline/agents/reviewer.md');
    writeFileSync(reviewer, role);
    writeFileSync(join(p.root, '.claude/agents/reviewer.md'), claudeRole);
    assert.deepEqual(checkInstall(p.paths, p.config).findings.filter((f) => /shadows/.test(f.what)), []);
    upgrade(p.root);
    assert.doesNotMatch(readFileSync(join(p.root, '.claude/agents/reviewer.md'), 'utf8'), /^memory:/m);
    assert.notEqual(readFileSync(reviewer, 'utf8'), role);

    writeFileSync(reviewer, `${role}\nMine.\n`);
    upgrade(p.root);
    assert.match(readFileSync(reviewer, 'utf8'), /Mine\./);
  });

  it('tells its own role from an edited one in a project older than the list', () => {
    const p = project();
    rmSync(join(p.root, '.plumbline/copies.json'));
    const file = (name) => join(p.root, '.claude/agents', name);
    writeFileSync(file('reviewer.md'), claudeRole);
    writeFileSync(file('verifier.md'), `${readFileSync(file('verifier.md'), 'utf8')}\nMine.\n`);
    writeFileSync(file('planner.md'), claudeRole);
    const { actions } = upgrade(p.root);
    assert.doesNotMatch(readFileSync(file('reviewer.md'), 'utf8'), /^memory:/m, 'an untouched old role is replaced');
    assert.match(readFileSync(file('verifier.md'), 'utf8'), /Mine\./, 'an edited one is not');
    assert.equal(readFileSync(file('planner.md'), 'utf8'), claudeRole, 'nor is a shipped text under another name');
    assert.equal(actions.filter((entry) => /^kept \(yours, or changed/.test(entry.action)).length, 2);

    rmSync(join(p.root, '.plumbline/copies.json'));
    writeFileSync(file('reviewer.md'), claudeRole.replace('model: opus', 'model: my-own-model'));
    upgrade(p.root);
    assert.match(readFileSync(file('reviewer.md'), 'utf8'), /my-own-model/);
  });

  it('never replaces a file the owner put inside a copied skill', () => {
    const p = project();
    const source = join(p.root, '.plumbline/skills/notes');
    const copy = join(p.root, '.claude/skills/notes');
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'SKILL.md'), 'one');
    upgrade(p.root);
    writeFileSync(join(copy, 'helper.js'), 'mine');
    writeFileSync(join(source, 'helper.js'), 'the project copy');
    writeFileSync(join(source, 'SKILL.md'), 'two');
    const { actions } = upgrade(p.root);
    assert.equal(readFileSync(join(copy, 'helper.js'), 'utf8'), 'mine');
    assert.equal(readFileSync(join(copy, 'SKILL.md'), 'utf8'), 'two', 'its own file still follows');
    assert.equal(readFileSync(join(p.root, '.agents/skills/notes/helper.js'), 'utf8'), 'the project copy');
    assert.ok(actions.some((entry) => entry.item === '.claude/skills/notes/helper.js' && /^kept/.test(entry.action)));

    writeFileSync(join(copy, 'SKILL.md'), 'edited here');
    writeFileSync(join(source, 'SKILL.md'), 'three');
    upgrade(p.root);
    assert.equal(readFileSync(join(copy, 'SKILL.md'), 'utf8'), 'edited here', 'a copy the owner edited is theirs');
  });

  it('reads the first form of the list, which had names only', () => {
    const p = project();
    const skill = join(p.root, '.claude/skills/plumb-run/SKILL.md');
    const now = readFileSync(skill, 'utf8');
    writeFileSync(skill, 'an older copy');
    writeFileSync(join(p.root, '.plumbline/copies.json'), JSON.stringify({ copies: ['.claude/skills/plumb-run'] }));
    upgrade(p.root);
    assert.equal(readFileSync(skill, 'utf8'), now);
    assert.match(readFileSync(join(p.root, '.plumbline/copies.json'), 'utf8'), /"\.claude\/skills\/plumb-run\/SKILL\.md": "[0-9a-f]{64}"/);
  });

  it('removes only the commands it shipped, and shows them first', () => {
    const p = project();
    const shipped = readTemplate(join(FIXTURES, 'plumb-run.md'));
    const dir = join(p.root, '.claude/commands');
    mkdirSync(dir, { recursive: true });
    for (const [name, body] of [['plumb-run.md', shipped], ['plumb-custom.md', shipped], ['plumb-check.md', shipped]]) writeFileSync(join(dir, name), body);
    const preview = spawnSync(process.execPath, [PLUMB, 'upgrade', '--dry-run'], { cwd: p.root, encoding: 'utf8' }).stdout;
    assert.match(preview, /would remove[^\n]*\.claude\/commands\/plumb-run\.md/);
    assert.doesNotMatch(preview, /plumb-custom/);
    assert.ok(existsSync(join(dir, 'plumb-run.md')), 'a preview removes nothing');
    upgrade(p.root);
    assert.ok(!existsSync(join(dir, 'plumb-run.md')));
    assert.ok(existsSync(join(dir, 'plumb-custom.md')), 'an alias is the owner\'s');
    assert.ok(existsSync(join(dir, 'plumb-check.md')), 'and so is a file with other contents than its name shipped with');
  });

  it('keeps a skill and a role that were there first, on every later upgrade too', () => {
    const root = temp('own-files');
    execFileSync('git', ['init', '-q'], { cwd: root });
    const mine = ['.agents/skills/plumb-run/SKILL.md', '.claude/skills/notes/SKILL.md', '.claude/agents/reviewer.md'];
    for (const file of [...mine, '.plumbline/skills/notes/SKILL.md']) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), file.startsWith('.plumbline') ? 'the project copy' : 'mine');
    }
    const { actions } = install(root);
    assert.equal(actions.filter((entry) => /^kept \(yours, or changed by you; delete/.test(entry.action)).length, 3);
    upgrade(root);
    for (const file of mine) assert.equal(readFileSync(join(root, file), 'utf8'), 'mine', file);
    assert.equal(readFileSync(join(root, '.agents/skills/notes/SKILL.md'), 'utf8'), 'the project copy');

    writeFileSync(join(root, '.plumbline/skills/notes/SKILL.md'), 'changed');
    upgrade(root);
    assert.equal(readFileSync(join(root, '.agents/skills/notes/SKILL.md'), 'utf8'), 'changed', 'its own copy follows the source');
  });

  it('installs when the shared skills folder is a link', { skip: !posix }, () => {
    const root = temp('linked');
    execFileSync('git', ['init', '-q'], { cwd: root });
    mkdirSync(join(root, '.claude', 'skills'), { recursive: true });
    mkdirSync(join(root, '.agents'));
    symlinkSync('../.claude/skills', join(root, '.agents', 'skills'));
    install(root);
    assert.ok(existsSync(join(root, '.agents/skills/plumb-run/SKILL.md')), 'reached through the link');
  });
});
