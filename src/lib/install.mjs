import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { bridgeBlock, upsertBlock, wireClaude, wireCursor, wireGemini } from './bridges.mjs';
import { defaultConfig, readConfig, writeConfig } from './config.mjs';
import { HOME_DIR, packageVersion, projectPaths } from './paths.mjs';
import { coreDrift, installCore, installProject, ruleSurface } from './rules.mjs';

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
    actions.push({ item: '.claude/settings.json', action: wireClaude(root) });
  }
  if (config.tools.cursor) {
    actions.push({ item: '.cursor/rules/plumbline.mdc', action: wireCursor(root, HOME_DIR) });
  }
  if (config.tools.gemini) {
    actions.push({ item: '.gemini/settings.json', action: wireGemini(root) });
  }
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
  return {
    from: before?.plumbline ?? 'unknown',
    to: packageVersion(),
    actions,
    unchanged: actions.every((entry) => entry.action === 'unchanged'),
  };
}
