import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { agentCatalog as projectAgentCatalog, discoverHostAgents } from '../src/lib/agents.mjs';
import { looksLikeDigestCommand } from '../src/lib/bridges.mjs';
import { budgetState, describeBudget, ledgerReport } from '../src/lib/budget.mjs';
import { checkInstall } from '../src/lib/check.mjs';
import { isLeftoverCommand, missingCommandFile, sourceIdentity } from '../src/lib/commands.mjs';
import { readConfig, writeConfig } from '../src/lib/config.mjs';
import { buildState } from '../src/lib/dash.mjs';
import { buildHandoff, renderHandoff } from '../src/lib/handoff.mjs';
import { install, upgrade } from '../src/lib/install.mjs';
import { projectPaths } from '../src/lib/paths.mjs';
import { recordTree } from '../src/lib/reconcile.mjs';
import { readRegistry } from '../src/lib/registry.mjs';
import { appendSpend, createRun, findRun, listRuns, readLedger, runStats, writeAttention } from '../src/lib/runs.mjs';
import { buildRunProgress } from '../src/lib/run-progress.mjs';
import { buildSessionSummary } from '../src/lib/session-summary.mjs';
import { statusLine } from '../src/lib/status-line.mjs';
import { formatHashRoute, parseHashRoute, resolveSelectedRun } from '../dash/app/state.js';
import { actionableAttention, formatRunSpend, summarizeSpend7d } from '../dash/app/ui.js';
import { emptyAttentionMessage } from '../dash/app/views/overview.js';

const PLUMB = join(fileURLToPath(new URL('..', import.meta.url)), 'bin', 'plumb.mjs');
const scratchDirs = [];
const temp = (name) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `plumb-redesign-${name}-`)));
  scratchDirs.push(dir);
  return dir;
};
const home = temp('home');
process.env.PLUMBLINE_HOME = home;
process.env.PLUMBLINE_NOTIFY = 'off';
after(() => scratchDirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function makeRepo(name = 'repo') {
  const root = temp(name);
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: root });
  writeFileSync(join(root, 'README.md'), 'hello\n');
  execFileSync('git', ['add', 'README.md'], { cwd: root });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: root });
  install(root);
  const paths = projectPaths(root);
  return { root, paths, config: readConfig(paths.config) };
}

describe('truthful cost reporting across unrecorded, zero, partial, and complete ledgers', () => {
  it('distinguishes unrecorded, measured $0.00, and partial pricing in run, budget, summary, and CLI status', async () => {
    const { root, paths, config } = makeRepo('cost');

    const unpriced = createRun(paths, { slug: 'unpriced', goal: 'No spend recorded' });
    const zero = createRun(paths, { slug: 'measured-zero', goal: 'Measured zero cost' });
    appendSpend(zero.dir, { unit: 'u1', costUsd: 0, tokens: 1000, model: 'local' });

    const partial = createRun(paths, { slug: 'partial', goal: 'Mixed priced and unpriced entries' });
    appendSpend(partial.dir, { unit: 'u1', costUsd: 1.5, tokens: 5000, model: 'sonnet' });
    appendSpend(partial.dir, { unit: 'u2', tokens: 3000, role: 'verifier' });

    const runs = listRuns(paths);
    const byId = Object.fromEntries(runs.map((r) => [r.runId, r]));

    assert.equal(byId[unpriced.runId].budget.costRecorded, false);
    assert.equal(byId[unpriced.runId].budget.costPartial, false);
    assert.equal(byId[unpriced.runId].budget.costStatus, 'unrecorded');

    assert.equal(byId[zero.runId].budget.costRecorded, true);
    assert.equal(byId[zero.runId].budget.costPartial, false);
    assert.equal(byId[zero.runId].budget.spentUsd, 0);
    assert.equal(byId[zero.runId].budget.costStatus, 'recorded');

    assert.equal(byId[partial.runId].budget.costRecorded, true);
    assert.equal(byId[partial.runId].budget.costPartial, true);
    assert.equal(byId[partial.runId].budget.entriesPriced, 1);
    assert.equal(byId[partial.runId].budget.entriesTotal, 2);
    assert.equal(byId[partial.runId].budget.costStatus, 'partial');

    const bPartial = budgetState(byId[partial.runId], config);
    assert.equal(bPartial.costLabel, '$1.50 (partial)');
    assert.match(describeBudget({ ...bPartial, limits: [] }), /\$1\.50 \(partial\)/);

    const report = ledgerReport(readLedger(partial.dir));
    assert.equal(report.partial, true);
    assert.equal(report.recorded, 1);
    assert.equal(report.unpriced, 1);

    const progress = buildRunProgress(partial.dir);
    assert.equal(progress.ledger.costPartial, true);
    assert.equal(progress.ledger.pricedEntries, 1);
    assert.equal(progress.ledger.unpricedEntries, 1);

    const summary = await buildSessionSummary(paths, partial.runId);
    assert.equal(summary.cost.partial, true);
    assert.match(summary.cost.label, /\$1\.50 recorded \(partial: 1\/2 entries priced\)/);

    // 7d stats: unrecorded only
    const unpricedStats = runStats([byId[unpriced.runId]]);
    assert.equal(unpricedStats.spendRecorded7d, false);
    assert.equal(unpricedStats.unpricedRuns7d, 1);
    assert.equal(summarizeSpend7d([{ stats: unpricedStats }]).value, 'Not recorded');

    // 7d stats: measured zero only
    const zeroStats = runStats([byId[zero.runId]]);
    assert.equal(zeroStats.spendRecorded7d, true);
    assert.equal(zeroStats.spendPartial7d, false);
    const zeroSummary = summarizeSpend7d([{ stats: zeroStats }]);
    assert.equal(zeroSummary.value, '$0.00');
    assert.match(zeroSummary.note, /measured/);

    // 7d stats: mixed runs (partial)
    const allStats = runStats(runs);
    assert.equal(allStats.spendRecorded7d, true);
    assert.equal(allStats.spendPartial7d, true);
    const partialSummary = summarizeSpend7d([{ stats: allStats }]);
    assert.equal(partialSummary.value, '$1.50');
    assert.match(partialSummary.note, /partial/);

    // CLI status never prints "$0 recorded" on an unpriced project
    const unpricedRepo = makeRepo('status-unpriced');
    createRun(unpricedRepo.paths, { slug: 'only-unpriced', goal: 'Check status output' });
    const statusOut = execFileSync(process.execPath, [PLUMB, 'status'], { cwd: unpricedRepo.root, encoding: 'utf8' });
    assert.match(statusOut, /cost not recorded/);
    assert.doesNotMatch(statusOut, /\$0 recorded/);

    // CLI status shows partial when mixed
    const mixedOut = execFileSync(process.execPath, [PLUMB, 'status'], { cwd: root, encoding: 'utf8' });
    assert.match(mixedOut, /\$1\.50 recorded \(partial;/);

    // UI formatRunSpend & statusLine partial spend
    assert.equal(formatRunSpend(byId[unpriced.runId].budget).text, 'not recorded');
    assert.equal(formatRunSpend(byId[zero.runId].budget).text, '$0.00');
    assert.equal(formatRunSpend(byId[partial.runId].budget).text, '$1.50 (partial)');
    assert.match(statusLine([byId[partial.runId]], config, { width: 200 }), /\$1\.50 \(partial\)/);
  });
});

describe('dashboard route deep-linking, A0 filtering, honest empty states, and per-project agents', () => {
  it('routes to the exact (project, runId) even when two projects share a runId', () => {
    const a = makeRepo('proj-a');
    const b = makeRepo('proj-b');
    const runA = createRun(a.paths, { slug: 'same-slug', goal: 'Goal in project A' });
    const runB = createRun(b.paths, { slug: 'same-slug', goal: 'Goal in project B' });
    assert.equal(runA.runId, runB.runId);

    const hash = formatHashRoute({ view: 'runs', run: runB.runId, runProject: b.root });
    const parsed = parseHashRoute(`#${hash}`);
    assert.equal(parsed.view, 'runs');
    assert.equal(parsed.run, runB.runId);
    assert.equal(parsed.runProject, b.root);

    const runs = [
      { ...findRun(a.paths, runA.runId), project: a.root, projectName: 'proj-a' },
      { ...findRun(b.paths, runB.runId), project: b.root, projectName: 'proj-b' },
    ];
    const resolved = resolveSelectedRun(runs, parsed);
    assert.equal(resolved.project, b.root);
    assert.equal(resolved.goal, 'Goal in project B');
    assert.equal(parseHashRoute('#main-content').view, 'overview');
  });

  it('excludes A0 notes from actionable attention and reports empty/paused/stopped states honestly', () => {
    assert.match(emptyAttentionMessage([]), /No runs recorded yet/);
    assert.match(emptyAttentionMessage([{ state: 'complete' }]), /All 1 recorded run is complete/);
    assert.match(emptyAttentionMessage([{ state: 'paused' }]), /1 run is paused/);
    assert.match(emptyAttentionMessage([{ state: 'stopped' }]), /1 run is stopped/);
    assert.doesNotMatch(emptyAttentionMessage([{ state: 'paused' }]), /moving on its own/);

    const withA0 = { attention: [{ level: 'A0', question: 'FYI' }, { level: 'A1', question: 'Pick one' }] };
    assert.equal(actionableAttention(withA0).length, 1);
    assert.equal(actionableAttention(withA0)[0].level, 'A1');
  });

  it('includes per-project tools, version, and custom agents in /api/state projects list', () => {
    const a = makeRepo('switch-a');
    const b = makeRepo('switch-b');
    writeConfig(b.paths.config, {
      ...b.config,
      projectName: 'switch-b',
      tools: { claude: true, cursor: false, codex: true, gemini: true },
    });
    writeFileSync(
      join(b.root, '.plumbline', 'agents', 'custom-auditor.md'),
      '---\nname: custom-auditor\ndescription: Custom auditor\ntools: Read\n---\n# custom-auditor\ntools: Write, Edit\nsurface: neutral\n',
    );

    const state = buildState(a.paths, a.config, { scope: 'all' });
    const projB = state.projects.find((p) => p.path === b.root);
    assert.ok(projB);
    assert.equal(projB.config.tools.gemini, true);
    assert.equal(projB.config.tools.cursor, false);
    const auditor = projB.agents.find((agent) => agent.name === 'custom-auditor' && agent.class === 'owner-authored');
    assert.ok(auditor);
    assert.deepEqual(auditor.tools, ['Read']);
    assert.equal(auditor.writes, false);
    assert.equal(auditor.spawnable, true);
  });
});

describe('portable handoff brief, idempotent upgrade, v0.1 hook detection, and Codex/Gemini host agent discovery', () => {
  it('prints a tool-neutral handoff brief for the active run', () => {
    const { root, paths } = makeRepo('handoff');
    execFileSync('git', ['add', '-A'], { cwd: root });
    execFileSync('git', ['commit', '-qm', 'commit install'], { cwd: root });
    const { runId, dir } = createRun(paths, { slug: 'cross-tool', goal: 'Switch from Claude to Codex', ticket: '#142' });
    writeFileSync(
      join(dir, 'checkpoint.md'),
      [
        '## Goal',
        'Switch from Claude to Codex (#142)',
        '',
        '## Done',
        '- Built parser',
        '',
        '## In flight',
        '- Writing tests',
        '',
        '## Not started',
        '- Update docs',
        '',
        '## Assumptions',
        '- Keep zero dependencies',
        '',
        '## Resume here',
        'Run npm test and finish docs.',
        '',
      ].join('\n'),
    );
    writeAttention(dir, { level: 'A1', question: 'Keep legacy flag?', why: 'Compat', needed: 'Yes or no' });

    const handoff = buildHandoff(paths, runId);
    assert.equal(handoff.completed[0], 'Built parser');
    assert.equal(handoff.current[0], 'Writing tests');
    assert.equal(handoff.remaining[0], 'Update docs');
    assert.equal(handoff.openAttention.length, 1);
    assert.equal(handoff.tree.state, 'clean');

    const text = renderHandoff(handoff);
    assert.match(text, /Handoff brief — /);
    assert.match(text, /Next action: Run npm test and finish docs\./);
    assert.match(text, /\[A1\] Keep legacy flag\?/);

    const cliOut = execFileSync(process.execPath, [PLUMB, 'handoff', runId], { cwd: root, encoding: 'utf8' });
    assert.match(cliOut, /Switch from Claude to Codex/);
    assert.throws(
      () => execFileSync(process.execPath, [PLUMB, 'handoff', '--bogus'], { cwd: root, stdio: 'pipe' }),
      /unknown option --bogus/,
    );

    // Foreign edits after recordTree format cleanly without [object Object]
    recordTree(root, dir);
    writeFileSync(join(root, 'README.md'), 'owner changed this\n');
    const foreignHandoff = buildHandoff(paths, runId);
    assert.equal(foreignHandoff.tree.state, 'foreign');
    assert.ok(foreignHandoff.tree.paths.every((p) => typeof p === 'string'));
    const foreignText = renderHandoff(foreignHandoff);
    assert.doesNotMatch(foreignText, /\[object Object\]/);
    assert.match(foreignText, /README\.md \(the run never touched this file\)/);
  });

  it('reports upgrade as clean and unchanged right after a fresh install', () => {
    const { root } = makeRepo('idempotent');
    const result = upgrade(root);
    assert.equal(result.unchanged, true);
    assert.equal(
      result.actions.some((entry) => /manual refresh required/.test(entry.action)),
      false,
      'already-current hooks are never reported as degraded',
    );
    const cliOut = execFileSync(process.execPath, [PLUMB, 'upgrade'], { cwd: root, encoding: 'utf8' });
    assert.match(cliOut, /already current; nothing changed/);
  });

  it('distinguishes an unreadable projects.json from corrupt JSON', () => {
    const blockedHome = temp('blocked-home');
    mkdirSync(join(blockedHome, 'projects.json'));
    const env = { ...process.env, PLUMBLINE_HOME: blockedHome };
    const out = execFileSync(process.execPath, [PLUMB, 'projects'], { encoding: 'utf8', env });
    assert.match(out, /could not be read \(EISDIR\)/);
    assert.doesNotMatch(out, /could not be parsed/);
    const prev = process.env.PLUMBLINE_HOME;
    process.env.PLUMBLINE_HOME = blockedHome;
    try {
      const reg = readRegistry();
      assert.equal(reg.unreadable, 'EISDIR');
    } finally {
      process.env.PLUMBLINE_HOME = prev;
    }
  });

  it('recognizes broken v0.1.0 fallback hooks as leftovers and rejects plain-text Gemini context hooks', () => {
    const identity = sourceIdentity();
    const v01 = 'node /nonexistent/old/plumbline/bin/plumb.mjs context 2>/dev/null || plumb context';
    assert.equal(isLeftoverCommand(v01, identity), true);
    assert.equal(missingCommandFile(v01), '/nonexistent/old/plumbline/bin/plumb.mjs');
    assert.equal(looksLikeDigestCommand('plumb context', { format: 'gemini-hook' }), false);
    assert.equal(looksLikeDigestCommand('plumb context --format gemini-hook', { format: 'gemini-hook' }), true);

    const { root, paths, config } = makeRepo('v01-check');
    mkdirSync(join(root, '.gemini'), { recursive: true });
    writeConfig(paths.config, { ...config, tools: { ...config.tools, gemini: true } });
    writeFileSync(
      join(root, '.gemini', 'settings.json'),
      JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ name: 'plumbline-governance', type: 'command', command: v01, timeout: 10000 }] }] } }),
    );
    const { findings } = checkInstall(paths, readConfig(paths.config));
    assert.ok(findings.some((f) => /Gemini: the hook in \.gemini\/settings\.json cannot run/.test(f.what)));
  });

  it('discovers non-Plumbline Codex .toml and Gemini .md host agents without duplicating Plumbline copies', () => {
    const { root, paths, config } = makeRepo('host-agents');
    writeConfig(paths.config, { ...config, tools: { claude: true, cursor: true, codex: true, gemini: true } });
    install(root);
    writeFileSync(join(root, '.codex', 'agents', 'host-specialist.toml'), 'name = "host-specialist"\n');
    writeFileSync(join(root, '.gemini', 'agents', 'gem-helper.md'), '---\nname: gem-helper\n---\n');

    const cfg = readConfig(paths.config);
    const found = discoverHostAgents(root, cfg);
    assert.ok(found.some((a) => a.host === 'codex' && a.name === 'host-specialist' && a.generated === false));
    assert.ok(found.some((a) => a.host === 'gemini' && a.name === 'gem-helper' && a.generated === false));
    const codexReviewer = found.find((a) => a.host === 'codex' && a.name === 'reviewer');
    assert.ok(codexReviewer && codexReviewer.generated === true, 'Plumbline-generated codex copy stays marked generated');

    const catalog = projectAgentCatalog(root, cfg);
    assert.ok(catalog.selected.some((a) => a.name === 'host-specialist' && a.class === 'host-available'));
    assert.ok(catalog.selected.some((a) => a.name === 'gem-helper' && a.class === 'host-available'));

    if (process.platform !== 'win32') {
      rmSync(join(root, '.claude', 'agents'), { recursive: true, force: true });
      const external = temp('external-agents');
      writeFileSync(join(external, 'linked-agent.md'), '---\nname: linked-agent\n---\n');
      symlinkSync(external, join(root, '.claude', 'agents'));
      assert.doesNotThrow(() => projectAgentCatalog(root, cfg));
      assert.doesNotThrow(() => buildState(paths, cfg, { scope: 'project' }));
    }
  });
});
