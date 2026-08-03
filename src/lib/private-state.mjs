import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { packageVersion } from './paths.mjs';
import {
  manualCliCommand,
  releasedSnapshotCommandSet,
  runtimeCommandSet,
  runtimeDigest,
} from './runtime-integrity.mjs';
import {
  inspectSafePath,
  readFileSnapshot,
  safeAppendMissingLines,
  safeAtomicWrite,
  safeReadFile,
} from './safe-fs.mjs';

export const PRIVATE_MANIFEST_SCHEMA = 2;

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
    runtimeRoot: join(storeRoot, 'runtime'),
    execRoot: join(storeRoot, 'exec'),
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

function canonicalDir(path, label) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error(`${label} must be absolute.`);
  let canonical;
  try {
    canonical = realpathSync(path);
  } catch {
    throw new Error(`${label} does not exist.`);
  }
  const stat = lstatSync(canonical);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`${label} must be a canonical directory.`);
  if (canonical !== resolve(path)) throw new Error(`${label} must be canonical.`);
  return canonical;
}

function sameCommands(actual, expected, { legacy = false } = {}) {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return false;
  const keys = Object.keys(actual).sort().join(',');
  const releasedKeys = legacy
    ? 'claudeContext,cli,geminiContext,guards,statusLine'
    : 'claudeContext,geminiContext,guards,statusLine';
  const currentKeys = 'claudeContext,geminiContext,guards,statusLine,telemetry';
  if (keys !== releasedKeys && (!legacy && keys !== currentKeys)) return false;
  if (!actual.guards || Object.keys(actual.guards).sort().join(',') !== 'Stop,TaskCompleted,TeammateIdle') return false;
  if (keys === currentKeys) {
    if (!actual.telemetry || Object.keys(actual.telemetry).join(',') !== 'claudePostToolUse') return false;
    return JSON.stringify(actual) === JSON.stringify(expected);
  }
  const { telemetry: _telemetry, ...releasedExpected } = expected;
  return JSON.stringify(actual) === JSON.stringify(releasedExpected);
}

function normalizedAbsolute(path, label) {
  if (typeof path !== 'string' || !isAbsolute(path) || resolve(path) !== path) {
    throw new Error(`${label} must be a normalized absolute path`);
  }
  return path;
}

export function validatePrivateManifest(root, manifest, { verifyRuntime = true, win = process.platform === 'win32' } = {}) {
  const layout = privateLayout(root);
  try {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('manifest must be an object');
    if (manifest.schemaVersion !== PRIVATE_MANIFEST_SCHEMA) throw new Error('unsupported schema version');
    if (manifest.projectRoot !== layout.projectRoot) throw new Error('manifest belongs to another project root');
    if (typeof manifest.plumbline !== 'string' || typeof manifest.installedAt !== 'string') throw new Error('manifest metadata is incomplete');
    const authenticated = validateAutomaticIdentity(layout, manifest, { verifyRuntime, win });
    if (!authenticated.valid) throw new Error(authenticated.reason);
    const source = manifest.source;
    const nodePath = authenticated.identity.nodePath;
    const sourceRoot = canonicalDir(source.packageRoot, 'source package root');
    const sourceScript = canonicalFile(source.scriptPath, 'source script');
    if (sourceScript !== join(sourceRoot, 'bin', 'plumb.mjs')) throw new Error('source script does not belong to source package root');
    const sourceIdentity = { nodePath, sourceRoot, sourceScript };
    if (source.cliCommand !== manualCliCommand(sourceIdentity, { win })) throw new Error('manual CLI command does not match source identity');

    const identity = { ...authenticated.identity, sourceRoot, sourceScript };
    return { valid: true, layout, manifest, identity, sourceIdentity, commands: manifest.automaticCommands };
  } catch (error) {
    return { valid: false, layout, manifest, reason: error.message };
  }
}

export function authenticateRecordedCommands(layout, manifest, {
  win = process.platform === 'win32',
} = {}) {
  try {
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('manifest must be an object');
    if (manifest.schemaVersion !== PRIVATE_MANIFEST_SCHEMA) throw new Error('unsupported schema version');
    if (manifest.projectRoot !== layout.projectRoot) throw new Error('manifest belongs to another project root');
    const source = manifest.source;
    if (!source || typeof source !== 'object') throw new Error('source identity is missing');
    const nodePath = normalizedAbsolute(source.nodePath, 'Node executable');
    const sourceRoot = normalizedAbsolute(source.packageRoot, 'source package root');
    const sourceScript = normalizedAbsolute(source.scriptPath, 'source script');
    if (source.scriptPath !== join(source.packageRoot, 'bin', 'plumb.mjs')) throw new Error('source script path is inconsistent');
    const automatic = manifest.automatic;
    if (!automatic || typeof automatic !== 'object') throw new Error('automatic identity is missing');
    if (!/^[a-f0-9]{64}$/.test(automatic.digest ?? '')) throw new Error('automatic digest is invalid');
    if (automatic.storeRoot !== layout.storeRoot) throw new Error('private store does not match this project');
    if (automatic.packageRoot !== join(layout.runtimeRoot, automatic.digest)) throw new Error('runtime root is outside the private content store');
    if (automatic.execRoot !== layout.execRoot) throw new Error('execution root is outside the private store');
    if (automatic.entryModule !== 'src/cli/main.mjs') throw new Error('automatic entry module is unsupported');
    const runtime = inspectSafePath(layout.privateAnchor, automatic.packageRoot, { final: 'directory' });
    if (!runtime.exists) throw new Error('private runtime root is missing');
    const identity = {
      nodePath,
      sourceRoot,
      sourceScript,
      storeRoot: automatic.storeRoot,
      privateAnchor: layout.privateAnchor,
      packageRoot: automatic.packageRoot,
      execRoot: automatic.execRoot,
      digest: automatic.digest,
      entryModule: automatic.entryModule,
    };
    if (!sameCommands(manifest.automaticCommands, runtimeCommandSet(identity, { win }))) {
      throw new Error('automatic commands do not match their recorded identity');
    }
    if (runtimeDigest(identity.packageRoot) !== identity.digest) throw new Error('private runtime content is invalid');
    return { valid: true, identity, commands: manifest.automaticCommands };
  } catch (error) {
    return { valid: false, reason: error.message };
  }
}

function validateAutomaticIdentity(layout, manifest, options = {}) {
  const authenticated = authenticateRecordedCommands(layout, manifest, options);
  if (!authenticated.valid) return authenticated;
  try {
    const nodePath = canonicalFile(authenticated.identity.nodePath, 'Node executable');
    const execution = inspectSafePath(layout.privateAnchor, authenticated.identity.execRoot, { final: 'directory' });
    if (!execution.exists) throw new Error('private execution root is missing');
    return { ...authenticated, identity: { ...authenticated.identity, nodePath } };
  } catch (error) {
    return { valid: false, reason: error.message };
  }
}

function validateLegacyManifest(root, manifest, { win = process.platform === 'win32' } = {}) {
  try {
    const layout = privateLayout(root);
    const identity = manifest?.runtime;
    if (!identity || typeof identity !== 'object') throw new Error('legacy runtime identity is missing');
    const nodePath = canonicalFile(identity.nodePath, 'legacy Node executable');
    if (!/^[a-f0-9]{64}$/.test(identity.digest ?? '')) throw new Error('legacy digest is invalid');
    const expectedRoot = join(layout.projectRoot, '.plumbline', 'runtime', identity.digest);
    if (identity.packageRoot !== expectedRoot || identity.scriptPath !== join(expectedRoot, 'bin', 'plumb.mjs')) {
      throw new Error('legacy runtime path is not the released worktree layout');
    }
    if (runtimeDigest(expectedRoot) !== identity.digest) throw new Error('legacy runtime content is invalid');
    const expected = releasedSnapshotCommandSet({ nodePath, packageRoot: expectedRoot, digest: identity.digest }, { win });
    if (!sameCommands(manifest.automaticCommands, expected, { legacy: true })) {
      throw new Error('legacy commands do not match their runtime identity');
    }
    return { valid: true, layout, manifest, commands: manifest.automaticCommands, legacy: true };
  } catch (error) {
    return { valid: false, reason: error.message, legacy: true };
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
    const authenticated = validated.valid ? validated : authenticateRecordedCommands(layout, privateValue.value, options);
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
  if (legacy.invalid) return { status: 'invalid', source: 'legacy', layout, reason: legacy.reason };
  const validated = validateLegacyManifest(root, legacy.value, options);
  return validated.valid
    ? { status: 'valid', source: 'legacy', ...validated }
    : { status: 'invalid', source: 'legacy', layout, manifest: legacy.value, reason: validated.reason };
}

export function buildPrivateManifest(root, { config, surface, identity, commands, installedAt = new Date().toISOString() }) {
  const layout = privateLayout(root);
  const sourceIdentity = { nodePath: identity.nodePath, sourceRoot: identity.sourceRoot, sourceScript: identity.sourceScript };
  return {
    schemaVersion: PRIVATE_MANIFEST_SCHEMA,
    plumbline: packageVersion(),
    installedAt,
    projectRoot: layout.projectRoot,
    source: {
      nodePath: identity.nodePath,
      packageRoot: identity.sourceRoot,
      scriptPath: identity.sourceScript,
      cliCommand: manualCliCommand(sourceIdentity),
    },
    automatic: {
      storeRoot: identity.storeRoot,
      packageRoot: identity.packageRoot,
      execRoot: identity.execRoot,
      digest: identity.digest,
      entryModule: identity.entryModule,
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
