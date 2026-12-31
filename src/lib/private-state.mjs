import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { packageVersion } from './paths.mjs';
import { manualCliCommand, plainCommandSet, stableNodePath } from './commands.mjs';
import {
  inspectSafePath,
  readFileSnapshot,
  safeAppendMissingLines,
  safeAtomicWrite,
  safeReadFile,
} from './safe-fs.mjs';

/**
 * Schema 3 and 4 are the plain-command era: the manifest records which node
 * binary and which checkout the installation wired, and the exact command
 * strings written into tool settings. Health is byte equality against those
 * strings. Schema 4 is the era where every wired tool has a hook command, so
 * it adds the Codex and Cursor commands to that set — a manifest that predates
 * them cannot authenticate a hook it never recorded, so it is reported as
 * stale rather than partially trusted. Schema 2 recorded a
 * content-addressed runtime snapshot and eval-bootstrap commands.
 *
 * Schema 5 adds Cursor's own stop command.
 *
 * Every superseded schema is reported honestly and rewritten by init.
 */
export const PRIVATE_MANIFEST_SCHEMA = 5;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function git(root, args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function gitMarker(root) {
  let cursor = root;
  while (true) {
    try {
      const marker = lstatSync(join(cursor, '.git'));
      if (marker.isFile()) return true;
      if (marker.isDirectory()) {
        try {
          lstatSync(join(cursor, '.git', 'HEAD'));
          return true;
        } catch {
          // An empty directory named .git is not evidence of a worktree.
        }
      }
    } catch {
      // Keep walking to support invocation from a repository subdirectory.
    }
    const parent = dirname(cursor);
    if (parent === cursor) return false;
    cursor = parent;
  }
}

function gitError(error, operation) {
  const detail = String(error?.stderr ?? error?.message ?? '').trim().split(/\r?\n/).at(-1);
  return new Error(`Git ${operation} state is unknown${detail ? `: ${detail}` : ''}; refusing machine-local mutation.`);
}

function gitLayout(projectRoot) {
  try {
    const inside = git(projectRoot, ['rev-parse', '--is-inside-work-tree']);
    if (inside !== 'true') {
      if (inside === 'false') return { state: 'non-git' };
      throw new Error(`unexpected rev-parse result: ${inside}`);
    }
    const rawCommon = resolve(git(projectRoot, ['rev-parse', '--path-format=absolute', '--git-common-dir']));
    const common = realpathSync(rawCommon);
    const rawExclude = resolve(git(projectRoot, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']));
    const relativeExclude = relative(rawCommon, rawExclude);
    if (relativeExclude === '..' || relativeExclude.startsWith(`..${sep}`) || isAbsolute(relativeExclude)) {
      throw new Error('Git local exclude is outside the resolved common metadata directory.');
    }
    const exclude = resolve(common, relativeExclude);
    return { state: 'git', common, exclude };
  } catch (error) {
    const stderr = String(error?.stderr ?? '');
    if (error?.status !== undefined && !gitMarker(projectRoot) && /not a git repository/i.test(stderr)) {
      return { state: 'non-git' };
    }
    throw gitError(error, 'discovery');
  }
}

/** Machine-private location selected without environment or registry authority. */
export function privateLayout(root) {
  const projectRoot = realpathSync(root);
  const gitState = gitLayout(projectRoot);
  const inGit = gitState.state === 'git';
  const privateAnchor = inGit ? gitState.common : projectRoot;
  const storeRoot = inGit ? join(gitState.common, 'plumbline') : join(projectRoot, '.plumbline', 'private');
  const installId = sha256(projectRoot);
  return {
    kind: inGit ? 'git-common-dir' : 'non-git-fallback',
    gitDiscovery: gitState.state,
    projectRoot,
    privateAnchor,
    gitCommonDir: inGit ? gitState.common : null,
    excludePath: inGit ? gitState.exclude : null,
    storeRoot,
    installsRoot: join(storeRoot, 'installs'),
    installId,
    manifestPath: join(storeRoot, 'installs', installId, 'installed.json'),
    legacyManifestPath: join(projectRoot, '.plumbline', 'installed.json'),
  };
}

export function gitTrackingState(root, path, { layout = privateLayout(root) } = {}) {
  if (!layout.gitCommonDir) return { state: 'untracked' };
  const rel = relative(layout.projectRoot, resolve(path)).split(sep).join('/');
  if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) {
    return { state: 'unknown', reason: 'path is outside the confirmed Git worktree' };
  }
  try {
    git(layout.projectRoot, ['ls-files', '--error-unmatch', '--', rel]);
    return { state: 'tracked' };
  } catch (error) {
    const stderr = String(error?.stderr ?? '');
    if (error?.status === 1 && /did not match any file\(s\) known to git/i.test(stderr)) {
      return { state: 'untracked' };
    }
    return { state: 'unknown', reason: gitError(error, 'tracking').message };
  }
}

function canonicalFile(path, label) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error(`${label} must be absolute.`);
  let canonical;
  try {
    canonical = realpathSync(path);
  } catch {
    throw new Error(`${label} does not exist.`);
  }
  const stat = lstatSync(canonical);
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error(`${label} must be a canonical regular file.`);
  if (canonical !== resolve(path)) throw new Error(`${label} must be canonical.`);
  return canonical;
}

/** Canonical, or the upgrade-proof alias `stableNodePath` gives for it. */
function nodeFile(path) {
  let canonical;
  try {
    canonical = realpathSync(path);
  } catch {
    throw new Error('Node executable does not exist.');
  }
  if (path !== canonical && path === stableNodePath(canonical)) {
    canonicalFile(canonical, 'Node executable');
    return path;
  }
  return canonicalFile(path, 'Node executable');
}

function normalizedAbsolute(path, label) {
  if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path) {
    throw new Error(`${label} must be a normalized absolute path`);
  }
  return path;
}

/**
 * Byte equality against the exact command set this source identity produces.
 * There is deliberately no weaker acceptance: a near-miss is foreign.
 */
function sameCommands(actual, expected) {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
  if (Object.keys(actual).sort().join(',') !== 'claudeContext,codexContext,cursorContext,cursorStop,geminiContext,guards,statusLine,telemetry') return false;
  if (!actual.guards || Object.keys(actual.guards).sort().join(',') !== 'Stop,TaskCompleted,TeammateIdle') return false;
  if (!actual.telemetry || Object.keys(actual.telemetry).join(',') !== 'claudePostToolUse') return false;
  return JSON.stringify(actual) === JSON.stringify(expected);
}

/**
 * Recompute the command set from the recorded source identity and require the
 * recorded commands to match byte for byte. No hashes, no snapshot — the
 * recorded node binary and checkout ARE the identity.
 */
export function authenticateRecordedCommands(layout, manifest, { win = process.platform === 'win32' } = {}) {
  try {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('manifest must be an object');
    if (manifest.schemaVersion !== PRIVATE_MANIFEST_SCHEMA) {
      throw new Error(
        manifest.schemaVersion === 2
          ? 'manifest is from the eval-bootstrap era (schema 2); run "plumb init" to re-record it plainly (only init writes the ownership manifest), then "plumb wire" if your tool settings already exist'
          : manifest.schemaVersion === 3
            ? 'manifest predates the Codex and Cursor hook commands (schema 3); run "plumb init" to re-record it (only init writes the ownership manifest), then "plumb wire" if your tool settings already exist'
            : manifest.schemaVersion === 4
              ? 'manifest predates the current Cursor stop command (schema 4); run "plumb init" to re-record it (only init writes the ownership manifest), then "plumb wire" if your tool settings already exist'
              : 'unsupported schema version',
      );
    }
    if (manifest.projectRoot !== layout.projectRoot) throw new Error('manifest belongs to another project root');
    const source = manifest.source;
    if (!source || typeof source !== 'object') throw new Error('source identity is missing');
    const nodePath = normalizedAbsolute(source.nodePath, 'Node executable');
    const sourceRoot = normalizedAbsolute(source.packageRoot, 'source package root');
    const sourceScript = normalizedAbsolute(source.scriptPath, 'source script');
    if (source.scriptPath !== join(source.packageRoot, 'bin', 'plumb.mjs')) throw new Error('source script path is inconsistent');
    const identity = { nodePath, sourceRoot, sourceScript };
    if (source.cliCommand !== manualCliCommand(identity, { win })) throw new Error('manual CLI command does not match source identity');
    if (!sameCommands(manifest.automaticCommands, plainCommandSet(identity, { win }))) {
      throw new Error('automatic commands do not match their recorded identity');
    }
    return { valid: true, identity, commands: manifest.automaticCommands };
  } catch (error) {
    return { valid: false, reason: error.message };
  }
}

export function validatePrivateManifest(root, manifest, { win = process.platform === 'win32' } = {}) {
  const layout = privateLayout(root);
  try {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('manifest must be an object');
    if (typeof manifest.plumbline !== 'string' || typeof manifest.installedAt !== 'string') throw new Error('manifest metadata is incomplete');
    const authenticated = authenticateRecordedCommands(layout, manifest, { win });
    if (!authenticated.valid) throw new Error(authenticated.reason);
    // The recorded checkout must still exist and still be the recorded shape;
    // a moved or deleted checkout means every wired command is dead.
    const nodePath = nodeFile(authenticated.identity.nodePath);
    const sourceScript = canonicalFile(authenticated.identity.sourceScript, 'source script');
    const identity = { ...authenticated.identity, nodePath, sourceScript };
    return { valid: true, layout, manifest, identity, sourceIdentity: identity, commands: manifest.automaticCommands };
  } catch (error) {
    return { valid: false, layout, manifest, reason: error.message };
  }
}

function parseJson(anchor, file) {
  const raw = safeReadFile(anchor, file, { encoding: 'utf8', missingValue: null });
  if (raw === null) return { missing: true };
  try {
    return { value: JSON.parse(raw) };
  } catch (error) {
    return { invalid: true, reason: `invalid JSON: ${error.message}` };
  }
}

/** Closed ownership precedence with a structured disposition for every reader. */
export function readOwnershipState(root, options = {}) {
  const layout = privateLayout(root);
  let privateValue;
  try {
    privateValue = parseJson(layout.privateAnchor, layout.manifestPath);
  } catch (error) {
    return { status: 'invalid', source: 'private', layout, reason: error.message };
  }
  if (!privateValue.missing) {
    if (privateValue.invalid) return { status: 'invalid', source: 'private', layout, reason: privateValue.reason };
    const validated = validatePrivateManifest(root, privateValue.value, options);
    const authenticated = validated.valid
      ? validated
      : authenticateRecordedCommands(layout, privateValue.value, options);
    return validated.valid
      ? { status: 'valid', source: 'private', ...validated }
      : {
          status: 'invalid', source: 'private', layout, manifest: privateValue.value, reason: validated.reason,
          ...(authenticated.valid ? { authenticatedCommands: authenticated.commands } : {}),
        };
  }

  let legacy;
  try {
    legacy = parseJson(layout.projectRoot, layout.legacyManifestPath);
  } catch (error) {
    return { status: 'invalid', source: 'legacy', layout, reason: error.message };
  }
  if (legacy.missing) return { status: 'missing', source: 'none', layout };
  const tracking = gitTrackingState(root, layout.legacyManifestPath, { layout });
  if (tracking.state === 'unknown') {
    return { status: 'unknown', source: 'legacy', layout, manifest: legacy.value ?? null, reason: tracking.reason };
  }
  if (tracking.state === 'tracked') {
    return { status: 'tracked-legacy', source: 'legacy', layout, manifest: legacy.value ?? null };
  }
  return {
    status: 'invalid',
    source: 'legacy',
    layout,
    manifest: legacy.invalid ? null : legacy.value,
    reason: legacy.invalid
      ? legacy.reason
      : 'pre-release manifest without private ownership state; run "plumb init" to record one',
  };
}

export function buildPrivateManifest(root, { config, surface, identity, commands, installedAt = new Date().toISOString() }) {
  const layout = privateLayout(root);
  return {
    schemaVersion: PRIVATE_MANIFEST_SCHEMA,
    plumbline: packageVersion(),
    installedAt,
    projectRoot: layout.projectRoot,
    source: {
      nodePath: identity.nodePath,
      packageRoot: identity.sourceRoot,
      scriptPath: identity.sourceScript,
      cliCommand: manualCliCommand(identity),
    },
    automaticCommands: commands,
    core: surface.core,
    project: surface.project,
    tools: config.tools,
  };
}

export function writePrivateManifest(root, manifest) {
  const layout = privateLayout(root);
  return safeAtomicWrite(layout.privateAnchor, layout.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { privateMode: true, mode: 0o600 });
}

/** Pure, ordered local-exclude dispositions for every machine-local settings path. */
export function planLocalExcludes(root, relativePaths) {
  const layout = privateLayout(root);
  if (!layout.excludePath) {
    return {
      layout,
      paths: relativePaths,
      entries: relativePaths.map((path) => ({ path, action: 'not-applicable' })),
      changed: false,
    };
  }
  const snapshot = readFileSnapshot(layout.privateAnchor, layout.excludePath, { encoding: 'utf8' });
  const current = snapshot.exists ? snapshot.text : '';
  const entries = [];
  for (const path of relativePaths) {
    const lines = current.split(/\r?\n/);
    if (lines.includes(path)) {
      entries.push({ path, action: 'unchanged' });
      continue;
    }
    entries.push({ path, action: snapshot.exists ? 'update' : 'create' });
  }
  return { layout, paths: relativePaths, entries, snapshot, changed: entries.some((entry) => entry.action !== 'unchanged') };
}

export function appendLocalExcludes(plan, options = {}) {
  if (!plan.layout.excludePath || plan.paths.length === 0) return { entries: plan.entries, action: 'not-applicable' };
  const result = safeAppendMissingLines(plan.layout.privateAnchor, plan.layout.excludePath, plan.paths, options);
  return {
    ...result,
    entries: plan.paths.map((path) => ({
      path,
      action: result.appended.includes(path) ? result.action : 'unchanged',
    })),
  };
}

export function workspacePathDisposition(root, relativePath) {
  const layout = privateLayout(root);
  const path = join(layout.projectRoot, ...relativePath.split('/'));
  const inspected = inspectSafePath(layout.projectRoot, path, { final: 'file' });
  const tracking = gitTrackingState(root, path, { layout });
  return {
    path,
    exists: inspected.exists,
    tracking: tracking.state,
    tracked: tracking.state === 'tracked',
    unknown: tracking.state === 'unknown',
    reason: tracking.reason,
    layout,
  };
}

/**
 * Files Plumbline creates with an intended mode, and what that mode is.
 *
 * These hold machine-local absolute paths and the commands a coding agent
 * executes on every session. `.claude/settings.local.json` in particular is
 * arbitrary command execution in the owner's next session, so it is created
 * 0600 rather than left to whatever umask happens to be set.
 */
export const OWNED_FILE_MODES = [
  { path: '.claude/settings.local.json', mode: 0o600 },
  { path: '.gemini/settings.json', mode: 0o600 },
  { path: '.codex/hooks.json', mode: 0o600 },
  { path: '.cursor/hooks.json', mode: 0o600 },
];

/**
 * A file created before the mode was tightened keeps its old permissions
 * forever.
 *
 * The original defect — settings written 0666, world-writable, bypassing
 * umask — is fixed for anything created since. It was never fixed for anything
 * created before, because nothing looks. An install that predates the fix is
 * still carrying a settings file any local user can rewrite, and the file's
 * SessionStart hook runs automatically. Upgrading Plumbline did not help,
 * which is the worst property a security fix can have.
 *
 * Reported for a file Plumbline can authenticate as its own. Someone else's
 * file is their business, and silently tightening it would be Plumbline
 * deciding permissions it was never given.
 */
export function overPermissiveOwnedFiles(root, { ownership } = {}) {
  if (process.platform === 'win32') return [];
  const state = ownership ?? readOwnershipState(root);
  if (state.status !== 'valid' || state.source !== 'private') return [];
  const layout = state.layout ?? privateLayout(root);
  const risky = [];
  for (const { path, mode } of OWNED_FILE_MODES) {
    const file = join(layout.projectRoot, ...path.split('/'));
    let actual;
    try {
      const stat = lstatSync(file);
      if (stat.isSymbolicLink() || !stat.isFile()) continue;
      actual = stat.mode & 0o777;
    } catch {
      continue;
    }
    // Only report a mode that grants access the intended one withholds. A file
    // the owner deliberately made stricter is not a finding.
    if ((actual & ~mode) === 0) continue;
    risky.push({
      path,
      file,
      actual,
      intended: mode,
      writableByOthers: Boolean(actual & 0o022),
    });
  }
  return risky;
}

/**
 * Tighten the files above to their intended mode.
 *
 * Separate from the report on purpose: `plumb check` is read-only, and a
 * permission change on the owner's machine is a write that should happen where
 * the owner asked for one.
 */
export function tightenOwnedFiles(root, { ownership } = {}) {
  const changed = [];
  for (const entry of overPermissiveOwnedFiles(root, { ownership })) {
    chmodSync(entry.file, entry.intended);
    changed.push(entry);
  }
  return changed;
}
