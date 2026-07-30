import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { BEGIN, bridgeBlock, contextCommand, upsertBlock, wireClaude, wireCursor, wireGemini } from './bridges.mjs';
import { defaultConfig, readConfig, writeConfig } from './config.mjs';
import { HOME_DIR, packageVersion, projectPaths } from './paths.mjs';
import { recordProject } from './registry.mjs';
import { agentNames, commandNames, coreDrift, installAgents, installCommands, installCore, installProject, listMarkdown, readTemplate, readTemplateSet, ruleSurface } from './rules.mjs';

/**
 * Report what `install` would do, touching nothing.
 *
 * `init` writes to files the owner may care about — root bridges and tool
 * settings. It is merge-safe and tested, but "trust me" is a poor answer for
 * someone about to run it against a repository they maintain, so the same
 * decisions are reported without side effects.
 */
export function planInstall(root, { force = false } = {}) {
  const paths = projectPaths(root);
  const fresh = !existsSync(paths.config);
  const actions = [];

  actions.push({
    item: 'plumbline.config.json',
    action: fresh ? 'would create' : force ? 'would reset' : 'would keep (yours)',
  });

  const shipped = readTemplateSet('core');
  for (const [name, body] of shipped) {
    const target = join(paths.core, name);
    const current = existsSync(target) ? readTemplate(target) : null;
    if (current === null) actions.push({ item: `${HOME_DIR}/core/${name}`, action: 'would add' });
    else if (current !== body) actions.push({ item: `${HOME_DIR}/core/${name}`, action: 'would update' });
  }
  for (const name of listMarkdown(paths.core)) {
    if (!shipped.has(name)) {
      actions.push({ item: `${HOME_DIR}/core/${name}`, action: 'retired (yours to delete)' });
    }
  }

  for (const name of readTemplateSet('project').keys()) {
    if (!existsSync(join(paths.project, name))) {
      actions.push({ item: `${HOME_DIR}/project/${name}`, action: 'would create' });
    } else {
      actions.push({ item: `${HOME_DIR}/project/${name}`, action: 'would keep (yours)' });
    }
  }

  const config = fresh ? defaultConfig(basename(root)) : readConfig(paths.config);
  const bridges = [['AGENTS.md', true], ['CLAUDE.md', config.tools.claude]];
  for (const [file, enabled] of bridges) {
    if (!enabled) continue;
    const full = join(root, file);
    if (!existsSync(full)) actions.push({ item: file, action: 'would create' });
    else if (readFileSync(full, 'utf8').includes(BEGIN)) {
      actions.push({ item: file, action: 'would replace only its managed block' });
    } else {
      actions.push({ item: file, action: 'would append a managed block, keeping your content' });
    }
  }
  if (config.tools.claude) {
    actions.push({ item: '.claude/settings.json', action: 'would merge a SessionStart hook' });
  }
  if (config.tools.cursor) {
    actions.push({ item: '.cursor/rules/plumbline.mdc', action: 'would write (managed file)' });
  }
  if (config.tools.gemini) {
    actions.push({ item: '.gemini/settings.json', action: 'would merge context and hook' });
  }

  const commands = commandNames();
  if (commands.length > 0) {
    if (config.tools.claude) actions.push({ item: `.claude/commands/ (${commands.length} files)`, action: 'would write (managed)' });
    if (config.tools.cursor) actions.push({ item: `.cursor/commands/ (${commands.length} files)`, action: 'would write (managed)' });
  }
  return { paths, config, actions, fresh, hookCommand: contextCommand(root), commands };
}

export function install(root, { force = false } = {}) {
  const paths = projectPaths(root);
  const actions = [];
  const fresh = !existsSync(paths.config);

  mkdirSync(paths.home, { recursive: true });
  mkdirSync(paths.runs, { recursive: true });

  if (fresh || force) {
    const config = defaultConfig(basename(root));
    writeConfig(paths.config, config);
    actions.push({ item: 'plumbline.config.json', action: fresh ? 'created' : 'reset' });
  } else {
    actions.push({ item: 'plumbline.config.json', action: 'kept (yours)' });
  }

  const core = installCore(paths);
  for (const entry of core.written) actions.push({ item: `${HOME_DIR}/core/${entry.name}`, action: entry.action });
  const created = installProject(paths);
  for (const name of created) actions.push({ item: `${HOME_DIR}/project/${name}`, action: 'created' });
  if (created.length === 0) actions.push({ item: `${HOME_DIR}/project/`, action: 'kept (yours)' });

  const config = readConfig(paths.config);
  actions.push(...wireTools(root, config));

  writeInstalledManifest(paths, config);
  // Remember this project so "plumb update --all" can reach it later; without
  // a registry, updating the tool leaves every other project on old rules.
  recordProject(root, { name: config.projectName, version: packageVersion() });
  return { paths, config, actions, fresh, drift: coreDrift(paths), surface: ruleSurface(paths) };
}

export function wireTools(root, config) {
  const actions = [];
  const block = bridgeBlock({ home: HOME_DIR, tool: 'agents' });
  actions.push({ item: 'AGENTS.md', action: upsertBlock(join(root, 'AGENTS.md'), block) });

  if (config.tools.claude) {
    actions.push({
      item: 'CLAUDE.md',
      action: upsertBlock(join(root, 'CLAUDE.md'), bridgeBlock({ home: HOME_DIR, tool: 'claude' })),
    });
    actions.push({ item: '.claude/settings.json', action: wireClaude(root, { guard: config.guard === 'on' }) });
  }
  if (config.tools.cursor) {
    actions.push({ item: '.cursor/rules/plumbline.mdc', action: wireCursor(root, HOME_DIR) });
  }
  if (config.tools.gemini) {
    actions.push({ item: '.gemini/settings.json', action: wireGemini(root) });
  }
  actions.push(...installCommands(root, config));
  actions.push(...installAgents(root, config));
  // Codex CLI and Kimi read AGENTS.md natively, so they need no extra file.
  return actions;
}

function writeInstalledManifest(paths, config) {
  const surface = ruleSurface(paths);
  writeFileSync(
    paths.manifest,
    `${JSON.stringify(
      {
        plumbline: packageVersion(),
        installedAt: new Date().toISOString(),
        core: surface.core,
        project: surface.project,
        tools: config.tools,
      },
      null,
      2,
    )}\n`,
  );
}

export function readInstalledManifest(paths) {
  if (!existsSync(paths.manifest)) return null;
  try {
    return JSON.parse(readFileSync(paths.manifest, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Upgrade replaces the managed layer and rewires tool entrypoints. It never
 * touches `project/` or `plumbline.config.json`, which is the whole reason the
 * two layers are separate directories.
 */
export function upgrade(root) {
  const paths = projectPaths(root);
  if (!existsSync(paths.config)) {
    throw new Error('nothing to upgrade here — run "plumb init" first');
  }
  const before = readInstalledManifest(paths);
  const config = readConfig(paths.config);
  const core = installCore(paths);
  const created = installProject(paths);
  const actions = [
    ...core.written.map((entry) => ({ item: `${HOME_DIR}/core/${entry.name}`, action: entry.action })),
    ...core.removed.map((name) => ({ item: `${HOME_DIR}/core/${name}`, action: 'retired (delete it)' })),
    ...created.map((name) => ({ item: `${HOME_DIR}/project/${name}`, action: 'created' })),
    ...wireTools(root, config),
  ];
  writeInstalledManifest(paths, config);
  recordProject(root, { name: config.projectName, version: packageVersion() });
  return {
    from: before?.plumbline ?? 'unknown',
    to: packageVersion(),
    actions,
    unchanged: actions.every((entry) => entry.action === 'unchanged'),
  };
}
