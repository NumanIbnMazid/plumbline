import { execFileSync } from 'node:child_process';
import { basename, join } from 'node:path';
import {
  BEGIN,
  automaticCommands,
  bridgeBlock,
  CODEX_HOOKS_FILE,
  CURSOR_HOOKS_FILE,
  claudeWiringDisposition,
  codexWiringDisposition,
  cursorWiringDisposition,
  geminiWiringDisposition,
  upsertBlock,
  wireCursor,
} from './bridges.mjs';
import { defaultConfig, readConfig, writeConfig } from './config.mjs';
import { HOME_DIR, packageVersion, projectPaths } from './paths.mjs';
import {
  buildPrivateManifest,
  appendLocalExcludes,
  gitTrackingState,
  planLocalExcludes,
  privateLayout,
  readOwnershipState,
  overPermissiveOwnedFiles,
  tightenOwnedFiles,
  writePrivateManifest,
} from './private-state.mjs';
import { recordProject } from './registry.mjs';
import {
  inspectSafePath,
  preflightSafePaths,
  publicationConflict,
  restoreFileSnapshot,
  safeExclusiveCreate,
  safeEnsureDirectory,
  safeReadFile,
} from './safe-fs.mjs';
import {
  agentNames,
  commandNames,
  coreDrift,
  installAgents,
  installCommands,
  installCore,
  installSkills,
  installOutputPaths,
  skillDirectories,
  installProject,
  listMarkdown,
  planRetiredCommands,
  readTemplate,
  readTemplateSet,
  ruleSurface,
} from './rules.mjs';

function rootFile(root, name) {
  return join(root, ...name.split('/'));
}

function preflight(root, config, layout) {
  const projectFiles = [
    rootFile(root, 'plumbline.config.json'),
    rootFile(root, '.plumbline/installed.json'),
    rootFile(root, 'AGENTS.md'),
    ...(config.tools.claude ? [
      rootFile(root, 'CLAUDE.md'),
      rootFile(root, '.claude/settings.local.json'),
      rootFile(root, '.claude/settings.json'),
    ] : []),
    ...(config.tools.cursor ? [rootFile(root, '.cursor/rules/plumbline.mdc'), rootFile(root, CURSOR_HOOKS_FILE)] : []),
    ...(config.tools.gemini ? [rootFile(root, '.gemini/settings.json')] : []),
    ...(config.tools.codex ? [rootFile(root, CODEX_HOOKS_FILE)] : []),
    ...installOutputPaths(root, config),
  ];
  preflightSafePaths(root, projectFiles.map((path) => ({ path, final: 'file' })));
  preflightSafePaths(layout.privateAnchor, [
    { path: layout.storeRoot, final: 'directory' },
    { path: layout.installsRoot, final: 'directory' },
    { path: layout.manifestPath, final: 'file' },
    ...(layout.excludePath ? [{ path: layout.excludePath, final: 'file' }] : []),
  ]);
}

function configForPlan(root, force) {
  const paths = projectPaths(root);
  const inspected = inspectSafePath(root, paths.config, { final: 'file' });
  const fresh = !inspected.exists;
  const config = fresh || force ? defaultConfig(basename(root)) : readConfig(paths.config);
  return { paths, fresh, config };
}

function prospectiveSurface(paths) {
  const core = [...readTemplateSet('core').keys()];
  const project = [...new Set([...listMarkdown(paths.project), ...readTemplateSet('project').keys()])].sort();
  return { core, project, coreCount: core.length, projectCount: project.length };
}

function manifestDisposition(ownership, manifest) {
  if (ownership.status !== 'valid' || ownership.source !== 'private') {
    return ownership.source === 'private' ? 'updated' : 'created';
  }
  return JSON.stringify(ownership.manifest) === JSON.stringify(manifest) ? 'unchanged' : 'updated';
}

function tracksRuns(root) {
  try {
    return execFileSync('git', ['ls-files', '--', `${HOME_DIR}/runs`], {
      cwd: root, encoding: 'utf8', shell: false, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() !== '';
  } catch {
    return false;
  }
}

function planAutomaticWiring(root, { config, ownership, commandOptions = {}, layout = privateLayout(root) }) {
  const wiring = {
    claude: config.tools.claude
      ? claudeWiringDisposition(root, {
          guard: config.guard === 'on',
          telemetry: config.telemetry.claude === 'on',
          commandOptions,
          ownership,
        })
      : null,
    gemini: config.tools.gemini ? geminiWiringDisposition(root, { commandOptions, ownership }) : null,
    codex: config.tools.codex
      ? codexWiringDisposition(root, { guard: config.guard === 'on', commandOptions, ownership })
      : null,
    cursor: config.tools.cursor
      ? cursorWiringDisposition(root, { guard: config.guard === 'on', commandOptions, ownership })
      : null,
  };
  const excludePaths = [
    ...(wiring.claude?.local.publish ? ['.claude/settings.local.json'] : []),
    ...(wiring.gemini?.publish ? ['.gemini/settings.json'] : []),
    ...(wiring.codex?.publish ? [CODEX_HOOKS_FILE] : []),
    ...(wiring.cursor?.publish ? [CURSOR_HOOKS_FILE] : []),
    // Persistent agent memory: model-authored notes about this project and the
    // owner, written by any role of theirs that declares `memory: project`. It is local
    // evidence, never shared history — committing it would both leak private
    // context and turn a model's own notes into branch-controlled instructions
    // that later sessions read as guidance.
    ...(config.tools.claude ? ['.claude/agent-memory/'] : []),
    // Run state, unless this project already chose to share its runs.
    ...(tracksRuns(root) ? [] : [`${HOME_DIR}/runs/`]),
  ];
  return { wiring, excludes: planLocalExcludes(root, excludePaths), layout };
}

function automaticActionEntries(layout, wiring, excludes) {
  const actions = [];
  if (wiring.claude) {
    const exclude = excludes.entries.find((entry) => entry.path === '.claude/settings.local.json');
    const claudeCurrent = wiring.claude.actions
      .filter((entry) => entry.item.startsWith('.claude/settings.local.json'))
      .every((entry) => entry.action === 'unchanged' || entry.action === 'disabled (config off)');
    actions.push({
      item: layout.excludePath ?? '.claude/settings.local.json',
      action: exclude
        ? `${exclude.action} Claude local exclude`
        : claudeCurrent
          ? 'unchanged'
        : wiring.claude.workspace.tracked
        ? 'not-applicable (tracked Claude local settings)'
        : 'not-applicable (existing Claude settings preserved)',
    });
    actions.push(...wiring.claude.actions);
  }
  if (wiring.gemini) {
    const exclude = excludes.entries.find((entry) => entry.path === '.gemini/settings.json');
    actions.push({
      item: layout.excludePath ?? '.gemini/settings.json',
      action: exclude
        ? `${exclude.action} Gemini local exclude`
        : wiring.gemini.action === 'unchanged'
          ? 'unchanged'
        : wiring.gemini.workspace.tracked
        ? 'not-applicable (tracked Gemini settings)'
        : 'not-applicable (existing Gemini settings preserved)',
    });
    actions.push({
      item: '.gemini/settings.json',
      action: wiring.gemini.action,
    });
  }
  if (wiring.codex) {
    // Excluded locally like every other settings file Plumbline writes: the
    // hook command names this machine's node binary and this checkout's
    // absolute path, so committing it would both leak the layout and hand
    // every other clone a command that cannot run.
    const exclude = excludes.entries.find((entry) => entry.path === CODEX_HOOKS_FILE);
    actions.push({
      item: layout.excludePath ?? CODEX_HOOKS_FILE,
      action: exclude
        ? `${exclude.action} Codex local exclude`
        : wiring.codex.action === 'unchanged'
          ? 'unchanged'
        : wiring.codex.workspace.tracked
        ? 'not-applicable (tracked Codex hooks file)'
        : 'not-applicable (existing Codex hooks preserved)',
    });
    actions.push({ item: CODEX_HOOKS_FILE, action: wiring.codex.action });
  }
  if (wiring.cursor) {
    const exclude = excludes.entries.find((entry) => entry.path === CURSOR_HOOKS_FILE);
    actions.push({
      item: layout.excludePath ?? CURSOR_HOOKS_FILE,
      action: exclude
        ? `${exclude.action} Cursor local exclude`
        : wiring.cursor.action === 'unchanged'
          ? 'unchanged'
        : wiring.cursor.workspace.tracked
        ? 'not-applicable (tracked Cursor hooks file)'
        : 'not-applicable (existing Cursor hooks preserved)',
    });
    actions.push({ item: CURSOR_HOOKS_FILE, action: wiring.cursor.action });
  }
  return actions;
}

function terminalTrackingError(file, state, compensationError) {
  const detail = compensationError
    ? 'Exact worktree compensation was unsafe, so concurrent bytes were preserved.'
    : 'The exclusively created worktree file was removed by exact compensation.';
  const error = new Error(
    `Git tracking became ${state} after Plumbline published ${file}. ${detail} `
    + 'The Git index was not changed; inspect both the worktree and Git index before retrying. No private manifest was published.',
  );
  error.code = 'PLUMBLINE_TRACKING_CHANGED';
  error.path = file;
  if (compensationError) error.cause = compensationError;
  return error;
}

function prePublicationTrackingError(file, reason) {
  const error = new Error(
    `${reason ?? `Git tracking state is unknown for ${file}; refusing machine-local mutation.`} `
    + 'No settings were published and no private manifest was published.',
  );
  error.code = 'PLUMBLINE_GIT_TRACKING_UNKNOWN';
  error.path = file;
  return error;
}

function assertExactExcludes(plan) {
  if (!plan.layout.excludePath || plan.paths.length === 0) return;
  const current = safeReadFile(plan.layout.privateAnchor, plan.layout.excludePath, { encoding: 'utf8' });
  const lines = current.split(/\r?\n/);
  const missing = plan.paths.filter((path) => !lines.includes(path));
  if (missing.length > 0) {
    throw publicationConflict(
      plan.layout.excludePath,
      `exact local exclude missing before settings publication (${missing.join(', ')})`,
    );
  }
}

function publishSettings(root, disposition, workspace, relativeTarget, { attempt, barrier }) {
  barrier?.('before-publication', { attempt, relativeTarget });
  const beforeTracking = gitTrackingState(root, workspace.path, { layout: workspace.layout });
  if (beforeTracking.state === 'unknown') {
    throw prePublicationTrackingError(workspace.path, beforeTracking.reason);
  }
  if (beforeTracking.state === 'tracked') {
    throw Object.assign(new Error(`Git tracking became ${beforeTracking.state} before publication: ${workspace.path}`), {
      code: 'PLUMBLINE_PUBLICATION_CONFLICT', path: workspace.path,
    });
  }
  const result = safeExclusiveCreate(
    root,
    disposition.file,
    `${JSON.stringify(disposition.next, null, 2)}\n`,
    // Machine-local settings can hold private values (env, key helpers) and
    // absolute owner paths; 0600 so no other local user can read or rewrite
    // what the owner's next session will execute (issue #110).
    { mode: 0o600, beforePublish: () => barrier?.('at-exclusive-publication', { attempt, relativeTarget }) },
  );
  barrier?.('after-settings-publication-before-tracking-postcheck', { attempt, relativeTarget });
  const afterTracking = gitTrackingState(root, workspace.path, { layout: workspace.layout });
  if (afterTracking.state === 'untracked') return result;
  let compensationError;
  try {
    restoreFileSnapshot(root, disposition.file, result.snapshot, disposition.snapshot);
  } catch (error) {
    compensationError = error;
  }
  throw terminalTrackingError(disposition.file, afterTracking.state, compensationError);
}

function mergeExcludeEntries(previous, current) {
  const merged = new Map(previous.map((entry) => [entry.path, entry]));
  for (const entry of current) merged.set(entry.path, entry);
  return [...merged.values()];
}

/** Append exclusions, then exclusively publish only settings paths still missing. */
export function applyAutomaticWiring(root, specification, { maxAttempts = 2, barrier } = {}) {
  let excludeEntries = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const planned = planAutomaticWiring(root, specification);
    barrier?.('after-plan-before-publication', { attempt, relativeTarget: '*', planned });
    try {
      const excludes = appendLocalExcludes(planned.excludes, {
        beforeAppend: () => barrier?.('before-exclude-append', {
          attempt, relativeTarget: '.git/info/exclude',
        }),
        beforePublish: () => barrier?.('before-exclude-publication', {
          attempt, relativeTarget: '.git/info/exclude',
        }),
      });
      excludeEntries = mergeExcludeEntries(excludeEntries, excludes.entries);
      assertExactExcludes(planned.excludes);

      if (planned.wiring.claude?.local.publish) {
        publishSettings(
          root,
          planned.wiring.claude.local,
          planned.wiring.claude.workspace,
          '.claude/settings.local.json',
          { attempt, barrier },
        );
      }
      if (planned.wiring.gemini?.publish) {
        publishSettings(
          root,
          planned.wiring.gemini,
          planned.wiring.gemini.workspace,
          '.gemini/settings.json',
          { attempt, barrier },
        );
      }
      if (planned.wiring.codex?.publish) {
        publishSettings(
          root,
          planned.wiring.codex,
          planned.wiring.codex.workspace,
          CODEX_HOOKS_FILE,
          { attempt, barrier },
        );
      }
      if (planned.wiring.cursor?.publish) {
        publishSettings(
          root,
          planned.wiring.cursor,
          planned.wiring.cursor.workspace,
          CURSOR_HOOKS_FILE,
          { attempt, barrier },
        );
      }
      const actualExcludes = { ...planned.excludes, entries: excludeEntries };
      return {
        ...planned,
        excludes: actualExcludes,
        actions: automaticActionEntries(planned.layout, planned.wiring, actualExcludes),
        attempt,
      };
    } catch (error) {
      if (error?.code !== 'PLUMBLINE_PUBLICATION_CONFLICT') throw error;
      if (attempt === maxAttempts) {
        const exhausted = new Error(
          `automatic settings publication did not converge after ${attempt} attempt(s); no private manifest was published`,
        );
        exhausted.code = 'PLUMBLINE_CONCURRENT_CHANGE';
        exhausted.cause = error;
        throw exhausted;
      }
    }
  }
  throw new Error('automatic settings publication retry loop ended unexpectedly');
}

/** The one read-only decision model consumed by dry-run and apply. */
export function planInstall(root, { force = false, sourceRoot } = {}) {
  const canonicalRoot = privateLayout(root).projectRoot;
  const { paths, fresh, config } = configForPlan(canonicalRoot, force);
  const layout = privateLayout(canonicalRoot);
  const ownership = readOwnershipState(canonicalRoot);
  if (ownership.status === 'unknown') throw new Error(ownership.reason ?? 'installation ownership is unknown; refusing mutation');
  const commands = automaticCommands(canonicalRoot, { sourceRoot });
  preflight(canonicalRoot, config, layout);
  const commandSet = {
    claudeContext: commands.claudeContext,
    geminiContext: commands.geminiContext,
    codexContext: commands.codexContext,
    cursorContext: commands.cursorContext,
    cursorStop: commands.cursorStop,
    statusLine: commands.statusLine,
    telemetry: commands.telemetry,
    guards: commands.guards,
  };
  const installedAt = ownership.status === 'valid' && ownership.source === 'private'
    ? ownership.manifest.installedAt
    : new Date().toISOString();
  // What `apply` will tighten. Planning must stay side-effect-free — this is
  // what `--dry-run` prints, and a dry run that quietly changed permissions
  // would be the opposite of a preview.
  const tightenable = overPermissiveOwnedFiles(canonicalRoot, { ownership });
  const manifest = buildPrivateManifest(canonicalRoot, {
    config,
    surface: prospectiveSurface(paths),
    identity: commands.identity,
    commands: commandSet,
    installedAt,
  });
  const manifestAction = manifestDisposition(ownership, manifest);
  const { wiring, excludes } = planAutomaticWiring(canonicalRoot, {
    config, ownership, commandOptions: { identity: commands.identity }, layout,
  });
  const actions = [];
  actions.push({ item: 'plumbline.config.json', action: fresh ? 'would create' : force ? 'would reset' : 'would keep (yours)' });
  actions.push({ item: layout.storeRoot, action: `selected ${layout.kind} private root` });
  actions.push({ item: layout.manifestPath, action: manifestAction });
  if (ownership.status === 'tracked-legacy') {
    actions.push({ item: layout.legacyManifestPath, action: 'ignored (tracked legacy is not ownership authority)' });
  }

  const shipped = readTemplateSet('core');
  for (const [name, body] of shipped) {
    const target = join(paths.core, name);
    const current = inspectSafePath(canonicalRoot, target, { final: 'file' }).exists ? readTemplate(target) : null;
    if (current === null) actions.push({ item: `${HOME_DIR}/core/${name}`, action: 'would add' });
    else if (current !== body) actions.push({ item: `${HOME_DIR}/core/${name}`, action: 'would update' });
  }
  for (const name of listMarkdown(paths.core)) if (!shipped.has(name)) actions.push({ item: `${HOME_DIR}/core/${name}`, action: 'retired (yours to delete)' });
  for (const name of readTemplateSet('project').keys()) {
    const exists = inspectSafePath(canonicalRoot, join(paths.project, name), { final: 'file' }).exists;
    actions.push({ item: `${HOME_DIR}/project/${name}`, action: exists ? 'would keep (yours)' : 'would create' });
  }

  for (const [file, enabled] of [['AGENTS.md', true], ['CLAUDE.md', config.tools.claude]]) {
    if (!enabled) continue;
    const full = join(canonicalRoot, file);
    const current = safeReadFile(canonicalRoot, full, { encoding: 'utf8', missingValue: null });
    if (current === null) actions.push({ item: file, action: 'would create' });
    else if (current.includes(BEGIN)) actions.push({ item: file, action: 'would replace only its managed block' });
    else actions.push({ item: file, action: 'would append a managed block, keeping your content' });
  }
  if (config.tools.claude) actions.push(...automaticActionEntries(layout, { claude: wiring.claude, gemini: null }, excludes));
  if (config.tools.cursor) actions.push({ item: '.cursor/rules/plumbline.mdc', action: 'would write (managed file)' });
  if (config.tools.gemini) actions.push(...automaticActionEntries(layout, { claude: null, gemini: wiring.gemini }, excludes));
  if (config.tools.codex) actions.push(...automaticActionEntries(layout, { claude: null, gemini: null, codex: wiring.codex }, excludes));
  if (config.tools.cursor) actions.push(...automaticActionEntries(layout, { claude: null, gemini: null, cursor: wiring.cursor }, excludes));
  const commandNamesList = commandNames();
  if (commandNamesList.length > 0) {
    for (const directory of skillDirectories(canonicalRoot, config)) {
      actions.push({ item: `${directory}/ (${commandNamesList.length} workflow skills)`, action: 'would write (managed)' });
    }
    if (skillDirectories(canonicalRoot, config).length > 0) {
      for (const { directory, remove, kept } of planRetiredCommands(canonicalRoot)) {
        for (const name of remove) actions.push({ item: `${directory}/${name}`, action: 'would remove (now a skill)' });
        for (const name of kept) actions.push({ item: `${directory}/${name}`, action: 'would keep (you changed it)' });
      }
    }
  }
  return {
    paths, config, actions, fresh,
    hookCommand: commands.claudeContext,
    commands: commandNamesList,
    layout, ownership, identity: commands.identity, tightenable,
    wiring, excludes, manifest, manifestAction,
  };
}

function apply(root, { force = false, sourceRoot, barrier, maxAttempts } = {}) {
  const plan = planInstall(root, { force, sourceRoot });
  const { paths, fresh, config, layout } = plan;
  const actions = [];
  // Repair the permissions of files an earlier Plumbline created too openly.
  // Only the mode changes; contents are never touched, and only files this
  // installation can authenticate as its own are considered.
  const tightened = tightenOwnedFiles(root, { ownership: plan.ownership });
  safeEnsureDirectory(root, paths.home);
  safeEnsureDirectory(root, paths.runs);
  if (fresh || force) {
    writeConfig(paths.config, defaultConfig(basename(root)), { root });
    actions.push({ item: 'plumbline.config.json', action: fresh ? 'created' : 'reset' });
  } else actions.push({ item: 'plumbline.config.json', action: 'kept (yours)' });

  const core = installCore(paths);
  for (const entry of core.written) actions.push({ item: `${HOME_DIR}/core/${entry.name}`, action: entry.action });
  const created = installProject(paths);
  for (const name of created) actions.push({ item: `${HOME_DIR}/project/${name}`, action: 'created' });
  if (!created.length) actions.push({ item: `${HOME_DIR}/project/`, action: 'kept (yours)' });

  const currentConfig = readConfig(paths.config);
  const commands = automaticCommands(root, { sourceRoot });
  const automatic = applyAutomaticWiring(root, {
    config: currentConfig,
    ownership: plan.ownership,
    commandOptions: { identity: commands.identity },
    layout,
  }, { barrier, maxAttempts });
  actions.push(...staticToolActions(root, currentConfig));
  actions.push(...automatic.actions);
  actions.push(...installCommands(root, currentConfig));
  actions.push(...installAgents(root, currentConfig));
  actions.push(...installSkills(root, currentConfig));
  const surface = ruleSurface(paths);
  if (JSON.stringify(surface) !== JSON.stringify({
    core: plan.manifest.core,
    project: plan.manifest.project,
    coreCount: plan.manifest.core.length,
    projectCount: plan.manifest.project.length,
  })) throw new Error('installed rule surface differed from the preflight plan');
  const manifest = plan.manifest;
  const manifestWrite = writePrivateManifest(root, manifest);
  if (manifestWrite !== plan.manifestAction) {
    throw new Error(`private manifest changed after planning (${plan.manifestAction} -> ${manifestWrite}); rerun init`);
  }
  actions.push({ item: layout.manifestPath, action: manifestWrite });
  recordProject(root, { name: currentConfig.projectName, version: packageVersion() });
  return { plan, paths, config: currentConfig, actions, fresh, drift: coreDrift(paths), surface, manifest, automatic, tightened };
}

export function install(root, options = {}) {
  return apply(privateLayout(root).projectRoot, options);
}

function staticToolActions(root, config) {
  const actions = [];
  const block = bridgeBlock({ home: HOME_DIR, tool: 'agents' });
  actions.push({ item: 'AGENTS.md', action: upsertBlock(join(root, 'AGENTS.md'), block, { root }) });
  if (config.tools.claude) {
    actions.push({ item: 'CLAUDE.md', action: upsertBlock(join(root, 'CLAUDE.md'), bridgeBlock({ home: HOME_DIR, tool: 'claude' }), { root }) });
  }
  if (config.tools.cursor) actions.push({ item: '.cursor/rules/plumbline.mdc', action: wireCursor(root, HOME_DIR) });
  return actions;
}

export function wireTools(root, config, { ownership, previousCommands = ownership, commandOptions = {}, layout = privateLayout(root) } = {}) {
  const trusted = ownership ?? previousCommands;
  const automatic = applyAutomaticWiring(root, { config, ownership: trusted, commandOptions, layout });
  const actions = staticToolActions(root, config);
  actions.push(...automatic.actions);
  actions.push(...installCommands(root, config));
  actions.push(...installAgents(root, config));
  actions.push(...installSkills(root, config));
  return actions;
}

export function readInstallDisposition(pathsOrRoot, options) {
  const root = typeof pathsOrRoot === 'string' ? pathsOrRoot : pathsOrRoot.root;
  try {
    return readOwnershipState(root, options);
  } catch (error) {
    return { status: 'unknown', source: 'none', reason: error.message };
  }
}

export function readInstalledManifest(pathsOrRoot) {
  const state = readInstallDisposition(pathsOrRoot);
  return state.status === 'valid' && state.source === 'private' ? state.manifest : null;
}

export const NOOP_ACTIONS = new Set(['unchanged', 'kept (yours)', 'reuse', 'disabled (config off)']);

export function upgrade(root, options = {}) {
  const canonical = privateLayout(root).projectRoot;
  const paths = projectPaths(canonical);
  if (!inspectSafePath(canonical, paths.config, { final: 'file' }).exists) {
    throw new Error('nothing to upgrade here — run "plumb init" first');
  }
  const before = readOwnershipState(canonical);
  const result = apply(canonical, options);
  return {
    from: before.status === 'valid' ? before.manifest?.plumbline ?? 'legacy' : 'unknown',
    to: packageVersion(),
    actions: result.actions,
    unchanged: result.actions.every((entry) => NOOP_ACTIONS.has(entry.action)),
  };
}
