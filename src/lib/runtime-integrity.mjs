import { createHash } from 'node:crypto';
import { chmodSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { PACKAGE_ROOT } from './paths.mjs';
import { inspectSafePath, safeEnsureDirectory, safeRename } from './safe-fs.mjs';

const RUNTIME_DIRS = ['bin', 'dash', 'src'];
const RUNTIME_FILES = ['package.json'];
const VERIFY_MARKER = 'PLUMBLINE_RUNTIME_SHA256';
export const RUNTIME_ENTRY_MODULE = 'src/cli/main.mjs';

function entryKind(path) {
  const stat = lstatSync(path);
  if (stat.isSymbolicLink()) throw new Error(`Runtime integrity refuses symbolic links: ${path}`);
  if (stat.isDirectory()) return 'directory';
  if (stat.isFile()) return 'file';
  throw new Error(`Runtime integrity refuses non-regular entries: ${path}`);
}

function updateRecord(hash, name, bytes) {
  const pathBytes = Buffer.from(name, 'utf8');
  hash.update(String(pathBytes.length));
  hash.update('\0');
  hash.update(pathBytes);
  hash.update('\0');
  hash.update(String(bytes.length));
  hash.update('\0');
  hash.update(bytes);
}

function runtimeFiles(root) {
  const files = [];
  const walk = (path, name) => {
    const kind = entryKind(path);
    if (kind === 'file') {
      files.push([name, path]);
      return;
    }
    for (const entry of readdirSync(path).sort()) walk(join(path, entry), `${name}/${entry}`);
  };
  for (const name of RUNTIME_DIRS) walk(join(root, name), name);
  for (const name of RUNTIME_FILES) {
    if (entryKind(join(root, name)) !== 'file') throw new Error(`Runtime file is not regular: ${name}`);
    files.push([name, join(root, name)]);
  }
  return files.sort(([left], [right]) => left.localeCompare(right));
}

function closureBytes(root) {
  return runtimeFiles(root).map(([name, file]) => [name, readFileSync(file)]);
}

function digestBytes(entries) {
  const hash = createHash('sha256');
  for (const [name, bytes] of entries) updateRecord(hash, name, bytes);
  return hash.digest('hex');
}

/** Deterministic identity of the zero-dependency runtime closure. */
export function runtimeDigest(root) {
  const canonical = realpathSync(root);
  if (entryKind(canonical) !== 'directory') throw new Error(`Runtime root is not a directory: ${canonical}`);
  return digestBytes(closureBytes(canonical));
}

function fallbackLayout(projectRoot) {
  const project = realpathSync(projectRoot);
  const storeRoot = join(project, '.plumbline', 'private');
  return {
    kind: 'non-git',
    projectRoot: project,
    privateAnchor: project,
    storeRoot,
    runtimeRoot: join(storeRoot, 'runtime'),
    execRoot: join(storeRoot, 'exec'),
  };
}

export function runtimeDisposition(identity) {
  const inspected = inspectSafePath(identity.privateAnchor, identity.packageRoot, { final: 'directory' });
  if (!inspected.exists) return { action: 'create', valid: false };
  try {
    return runtimeDigest(identity.packageRoot) === identity.digest
      ? { action: 'reuse', valid: true }
      : { action: 'quarantine-and-rebuild', valid: false };
  } catch (error) {
    return { action: 'quarantine-and-rebuild', valid: false, reason: error.message };
  }
}

function writableOwnedTree(path) {
  try {
    chmodSync(path, 0o700);
    if (lstatSync(path).isDirectory()) for (const name of readdirSync(path)) writableOwnedTree(join(path, name));
  } catch {
    // Cleanup is best effort; verification errors remain primary.
  }
}

function cleanStaleExecutions(layout, now = Date.now()) {
  for (const name of readdirSync(layout.execRoot)) {
    if (!/^run-[a-zA-Z0-9_-]+$/.test(name)) continue;
    const path = join(layout.execRoot, name);
    let stat;
    try {
      stat = lstatSync(path);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isDirectory() || now - stat.mtimeMs < 24 * 60 * 60 * 1000) continue;
    inspectSafePath(layout.privateAnchor, path, { final: 'directory' });
    writableOwnedTree(path);
    rmSync(path, { recursive: true });
  }
}

/** Publish source bytes into the private stable object without importing them there. */
export function ensureRuntimeSnapshot(projectRoot, { sourceRoot = PACKAGE_ROOT, layout } = {}) {
  const selected = layout ?? fallbackLayout(projectRoot);
  const source = realpathSync(sourceRoot);
  const entries = closureBytes(source);
  const digest = digestBytes(entries);
  const destination = join(selected.runtimeRoot, digest);
  const identity = {
    digest,
    packageRoot: destination,
    privateAnchor: selected.privateAnchor,
  };
  safeEnsureDirectory(selected.privateAnchor, selected.storeRoot, { privateMode: true });
  safeEnsureDirectory(selected.privateAnchor, selected.runtimeRoot, { privateMode: true });
  safeEnsureDirectory(selected.privateAnchor, selected.execRoot, { privateMode: true });
  cleanStaleExecutions(selected);
  const disposition = runtimeDisposition(identity);
  let quarantine = null;
  if (disposition.action === 'reuse') return { digest, packageRoot: destination, action: 'reuse' };
  if (disposition.action === 'quarantine-and-rebuild') {
    quarantine = `${destination}.invalid.${process.pid}.${Date.now()}`;
    safeRename(selected.privateAnchor, destination, quarantine);
  }

  const temporary = join(selected.runtimeRoot, `.${digest}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`);
  safeEnsureDirectory(selected.privateAnchor, temporary, { privateMode: true });
  try {
    for (const [name, bytes] of entries) {
      const target = join(temporary, ...name.split('/'));
      safeEnsureDirectory(selected.privateAnchor, dirname(target), { privateMode: true });
      // The directory is an unpublished unique sibling. Exclusive creation is
      // enough here; the directory rename below is the atomic publication and
      // execution re-hashes every byte after a crash or partial write.
      writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
    }
    if (runtimeDigest(temporary) !== digest) throw new Error('Runtime source changed during private materialization.');
    if (runtimeDigest(source) !== digest) throw new Error('Runtime source changed during private materialization.');
    const existing = inspectSafePath(selected.privateAnchor, destination, { final: 'directory' });
    if (existing.exists) {
      if (runtimeDigest(destination) === digest) {
        writableOwnedTree(temporary);
        rmSync(temporary, { recursive: true });
        return { digest, packageRoot: destination, action: 'reuse', quarantine };
      }
      throw new Error('Private runtime identity was concurrently populated with different content.');
    }
    safeRename(selected.privateAnchor, temporary, destination);
  } catch (error) {
    try {
      const owned = inspectSafePath(selected.privateAnchor, temporary, { final: 'directory' });
      if (owned.exists) {
        writableOwnedTree(temporary);
        rmSync(temporary, { recursive: true });
      }
    } catch {
      // Preserve primary publication error.
    }
    throw error;
  }
  return { digest, packageRoot: destination, action: quarantine ? 'quarantine-and-rebuild' : 'create', quarantine };
}

function canonicalSourceRoot(options = {}) {
  if (options.sourceRoot) return options.sourceRoot;
  if (options.scriptPath) return dirname(dirname(options.scriptPath));
  return PACKAGE_ROOT;
}

/** Resolve source, private stable object, and fresh-execution identities. */
export function runtimeIdentity(projectRoot, options = {}) {
  const layout = options.layout ?? fallbackLayout(projectRoot);
  const nodeCandidate = options.nodePath ?? process.execPath;
  if (typeof nodeCandidate !== 'string' || !isAbsolute(nodeCandidate)) throw new Error('Node executable must be an absolute path.');
  let nodePath;
  let sourceRoot;
  try {
    nodePath = realpathSync(nodeCandidate);
    sourceRoot = realpathSync(canonicalSourceRoot(options));
  } catch {
    throw new Error('Trusted Plumbline executable is missing or is not a file; refusing executable commands.');
  }
  if (!statSync(nodePath).isFile()) throw new Error('Trusted Node executable is not a file.');
  const sourceScript = join(sourceRoot, 'bin', 'plumb.mjs');
  try {
    if (!statSync(sourceScript).isFile()) throw new Error('not regular');
  } catch {
    throw new Error('Trusted Plumbline executable is missing or is not a file; refusing executable commands.');
  }
  if (options.scriptPath && realpathSync(options.scriptPath) !== sourceScript) {
    throw new Error('Trusted Plumbline executable does not belong to the runtime closure.');
  }
  const digest = runtimeDigest(sourceRoot);
  let publication = { packageRoot: join(layout.runtimeRoot, digest), action: runtimeDisposition({
    privateAnchor: layout.privateAnchor,
    packageRoot: join(layout.runtimeRoot, digest),
    digest,
  }).action };
  if (options.materialize) publication = ensureRuntimeSnapshot(projectRoot, { sourceRoot, layout });
  return {
    digest,
    nodePath,
    sourceRoot,
    sourceScript,
    storeRoot: layout.storeRoot,
    privateAnchor: layout.privateAnchor,
    packageRoot: publication.packageRoot,
    execRoot: layout.execRoot,
    entryModule: RUNTIME_ENTRY_MODULE,
    publicationAction: publication.action,
  };
}

function posixQuote(value) {
  if (/[\0-]/.test(value)) throw new Error('Command arguments cannot contain control characters.');
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function cmdQuote(value) {
  if (/[\0-"%!]/.test(value)) throw new Error('Command argument cannot be represented safely for cmd.exe.');
  return `"${value}"`;
}

function quoteCommand(values, win) {
  const quote = win ? cmdQuote : posixQuote;
  return values.map((value) => quote(String(value))).join(' ');
}

export function manualCliCommand(identity, { win = process.platform === 'win32' } = {}) {
  for (const [label, value] of [['Node executable', identity?.nodePath], ['Plumbline script', identity?.sourceScript]]) {
    if (typeof value !== 'string' || !isAbsolute(value)) throw new Error(`${label} must be an absolute path.`);
  }
  return quoteCommand([identity.nodePath, identity.sourceScript], win);
}

async function verifierBootstrap() {
  const { createHash } = require('node:crypto');
  const { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } = require('node:fs');
  const { join, relative, resolve, sep } = require('node:path');
  const { pathToFileURL } = require('node:url');
  const storeRoot = process.argv[2];
  const packageRoot = process.argv[3];
  const expected = process.argv[4];
  const execRoot = process.argv[5];
  const originRoot = process.argv[6];
  const entryModule = process.argv[7];
  const args = process.argv.slice(8);
  let fresh = null;
  const fail = (message) => {
    // Optional high-frequency hooks must still refuse unverified code, but a
    // damaged snapshot should not turn every tool call into a recurring error.
    if (args.includes('--best-effort')) {
      process.exitCode = 0;
      return;
    }
    process.stderr.write(`plumb: runtime integrity check failed (${message}); run plumb upgrade\n`);
    process.exitCode = 1;
  };
  const contained = (anchor, candidate) => {
    const rel = relative(anchor, candidate);
    return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !rel.startsWith(sep));
  };
  const kind = (path, wanted) => {
    const stat = lstatSync(path);
    if (stat.isSymbolicLink() || !stat[wanted]()) throw new Error(`unsafe ${path}`);
    return stat;
  };
  const record = (hash, name, bytes) => {
    const pathBytes = Buffer.from(name, 'utf8');
    hash.update(String(pathBytes.length));
    hash.update('\0'); hash.update(pathBytes); hash.update('\0');
    hash.update(String(bytes.length)); hash.update('\0'); hash.update(bytes);
  };
  try {
    if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error('invalid identity');
    const store = realpathSync(storeRoot);
    if (store !== resolve(storeRoot)) throw new Error('non-canonical private store');
    kind(store, 'isDirectory');
    if (resolve(packageRoot) !== join(store, 'runtime', expected)) throw new Error('runtime outside private identity');
    if (resolve(execRoot) !== join(store, 'exec')) throw new Error('execution root outside private identity');
    if (realpathSync(packageRoot) !== resolve(packageRoot) || realpathSync(execRoot) !== resolve(execRoot)) throw new Error('non-canonical private path');
    kind(packageRoot, 'isDirectory'); kind(execRoot, 'isDirectory');
    const origin = realpathSync(originRoot);
    kind(origin, 'isDirectory');
    if (entryModule !== 'src/cli/main.mjs') throw new Error('unexpected entry module');
    fresh = mkdtempSync(join(execRoot, 'run-'));
    chmodSync(fresh, 0o700);
    if (!contained(execRoot, fresh) || realpathSync(fresh) !== resolve(fresh)) throw new Error('unsafe execution directory');
    const files = [];
    const walk = (path, name) => {
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error('symbolic link');
      if (stat.isFile()) { files.push([name, readFileSync(path)]); return; }
      if (!stat.isDirectory()) throw new Error('non-regular entry');
      for (const child of readdirSync(path).sort()) walk(join(path, child), `${name}/${child}`);
    };
    for (const name of ['bin', 'dash', 'src']) walk(join(packageRoot, name), name);
    walk(join(packageRoot, 'package.json'), 'package.json');
    files.sort(([left], [right]) => left.localeCompare(right));
    const hash = createHash('sha256');
    for (const [name, bytes] of files) {
      record(hash, name, bytes);
      const target = join(fresh, ...name.split('/'));
      if (!contained(fresh, target)) throw new Error('unsafe closure path');
      mkdirSync(require('node:path').dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
    }
    if (hash.digest('hex') !== expected) throw new Error('content mismatch');
    Object.defineProperty(globalThis, '__PLUMBLINE_VERIFIED_ORIGIN__', { value: origin, writable: false, configurable: false });
    process.argv = [process.execPath, join(fresh, entryModule), ...args];
    const module = await import(pathToFileURL(join(fresh, entryModule)).href);
    const code = await module.main(args);
    process.exitCode = typeof code === 'number' ? code : 0;
  } catch (error) {
    fail(error?.message ?? 'verification error');
  } finally {
    if (fresh) {
      try { rmSync(fresh, { recursive: true, force: true }); } catch { /* owned stale execution is cleaned later */ }
    }
  }
}

const BOOTSTRAP = `${verifierBootstrap.toString()};verifierBootstrap();`;
const LOADER = "/*PLUMBLINE_RUNTIME_SHA256*/eval(Buffer.from(process.argv[1],'base64').toString())";
const ENCODED_BOOTSTRAP = Buffer.from(BOOTSTRAP).toString('base64');

/** Build a shell-safe command that copies verified bytes and awaits the fresh CLI. */
export function verifiedRuntimeCommand(identity, args = [], { win = process.platform === 'win32' } = {}) {
  for (const [label, value] of [
    ['Node executable', identity?.nodePath],
    ['private store', identity?.storeRoot],
    ['runtime root', identity?.packageRoot],
    ['execution root', identity?.execRoot],
    ['source root', identity?.sourceRoot],
  ]) {
    if (typeof value !== 'string' || !isAbsolute(value)) throw new Error(`${label} must be an absolute path.`);
  }
  if (!/^[a-f0-9]{64}$/.test(identity?.digest ?? '')) throw new Error('Runtime digest must be a SHA-256 identity.');
  if (identity.entryModule !== RUNTIME_ENTRY_MODULE) throw new Error('Runtime entry module is invalid.');
  if (resolve(identity.packageRoot) !== join(resolve(identity.storeRoot), 'runtime', identity.digest)) {
    throw new Error('Runtime root must match its private content identity.');
  }
  if (resolve(identity.execRoot) !== join(resolve(identity.storeRoot), 'exec')) {
    throw new Error('Execution root must belong to the private store.');
  }
  return quoteCommand([
    identity.nodePath,
    '-e',
    LOADER,
    ENCODED_BOOTSTRAP,
    identity.storeRoot,
    identity.packageRoot,
    identity.digest,
    identity.execRoot,
    identity.sourceRoot,
    identity.entryModule,
    ...args,
  ], win);
}

export function runtimeCommandSet(identity, { win = process.platform === 'win32' } = {}) {
  const command = (args) => verifiedRuntimeCommand(identity, args, { win });
  return {
    claudeContext: command(['context']),
    geminiContext: command(['context', '--format', 'gemini-hook']),
    statusLine: command(['status-line']),
    telemetry: {
      claudePostToolUse: command([
        'event',
        'ingest',
        '--format',
        'claude-post-tool-use',
        '--stdin',
        '--best-effort',
      ]),
    },
    guards: {
      Stop: command(['guard', 'stop']),
      TaskCompleted: command(['guard', 'task-completed']),
      TeammateIdle: command(['guard', 'teammate-idle']),
    },
  };
}

// Exact constructor for the immediately preceding worktree-snapshot manifest.
// It exists only to authenticate one untracked migration and is never executed
// or selected as a new command.
function legacyVerifierBootstrap() {
  const { createHash } = require('node:crypto');
  const { lstatSync, readFileSync, readdirSync, realpathSync } = require('node:fs');
  const { join, resolve } = require('node:path');
  const { pathToFileURL } = require('node:url');
  const packageRoot = process.argv[2];
  const expected = process.argv[3];
  const fail = (message) => {
    process.stderr.write(`plumb: runtime integrity check failed (${message}); run plumb upgrade\n`);
    process.exit(1);
  };
  try {
    if (!/^[a-f0-9]{64}$/.test(expected)) return fail('invalid identity');
    if (realpathSync(packageRoot) !== resolve(packageRoot)) return fail('non-canonical runtime path');
    const hash = createHash('sha256');
    const files = [];
    const walk = (path, name) => {
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error('symbolic link');
      if (stat.isFile()) {
        files.push([name, path]);
        return;
      }
      if (!stat.isDirectory()) throw new Error('non-regular entry');
      for (const entry of readdirSync(path).sort()) walk(join(path, entry), `${name}/${entry}`);
    };
    for (const name of ['bin', 'dash', 'src']) walk(join(packageRoot, name), name);
    for (const name of ['package.json']) walk(join(packageRoot, name), name);
    files.sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    for (const [name, file] of files) {
      const bytes = readFileSync(file);
      const pathBytes = Buffer.from(name, 'utf8');
      hash.update(String(pathBytes.length)); hash.update('\0'); hash.update(pathBytes); hash.update('\0');
      hash.update(String(bytes.length)); hash.update('\0'); hash.update(bytes);
    }
    if (hash.digest('hex') !== expected) return fail('content mismatch');
    const script = join(packageRoot, 'bin', 'plumb.mjs');
    process.argv = [process.execPath, script, ...process.argv.slice(4)];
    import(pathToFileURL(script).href).catch((error) => fail(error?.message ?? 'import failed'));
  } catch (error) {
    fail(error?.message ?? 'verification error');
  }
}

const LEGACY_BOOTSTRAP_SOURCE = legacyVerifierBootstrap.toString()
  .replace('function legacyVerifierBootstrap()', 'function verifierBootstrap()');
const LEGACY_BOOTSTRAP = Buffer.from(`${LEGACY_BOOTSTRAP_SOURCE};verifierBootstrap();`).toString('base64');
const LEGACY_LOADER = "/*PLUMBLINE_RUNTIME_SHA256*/eval(Buffer.from(process.argv[1],'base64').toString())";

export function releasedSnapshotCommandSet(identity, { win = process.platform === 'win32' } = {}) {
  const base = (args) => quoteCommand([
    identity.nodePath, '-e', LEGACY_LOADER, LEGACY_BOOTSTRAP, identity.packageRoot, identity.digest, ...args,
  ], win);
  return {
    cli: base([]),
    claudeContext: base(['context']),
    geminiContext: base(['context', '--format', 'gemini-hook']),
    statusLine: base(['status-line']),
    guards: {
      Stop: base(['guard', 'stop']),
      TaskCompleted: base(['guard', 'task-completed']),
      TeammateIdle: base(['guard', 'teammate-idle']),
    },
  };
}

export const RUNTIME_VERIFY_MARKER = VERIFY_MARKER;
