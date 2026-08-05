import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

function contained(anchor, candidate) {
  const rel = relative(anchor, candidate);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

function missing(error) {
  return error?.code === 'ENOENT';
}

export function canonicalDirectory(path, label = 'filesystem anchor') {
  let canonical;
  try {
    canonical = realpathSync(path);
  } catch {
    throw new Error(`${label} does not exist: ${path}`);
  }
  const stat = lstatSync(canonical);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`${label} is not a directory: ${path}`);
  return canonical;
}

/** Inspect a destination without following any component supplied beneath the anchor. */
export function inspectSafePath(anchorPath, targetPath, { final = 'any' } = {}) {
  const anchor = canonicalDirectory(anchorPath);
  const lexicalAnchor = resolve(anchorPath);
  const candidate = resolve(targetPath);
  const target = contained(lexicalAnchor, candidate)
    ? resolve(anchor, relative(lexicalAnchor, candidate))
    : contained(anchor, candidate)
      ? candidate
      : null;
  if (!target) throw new Error(`refusing path outside ${anchor}: ${candidate}`);
  if (target === anchor) return { anchor, target, exists: true, stat: lstatSync(anchor) };

  const parts = relative(anchor, target).split(sep).filter(Boolean);
  let cursor = anchor;
  for (let index = 0; index < parts.length; index += 1) {
    cursor = resolve(cursor, parts[index]);
    let stat;
    try {
      stat = lstatSync(cursor);
    } catch (error) {
      if (!missing(error)) throw error;
      return { anchor, target, exists: false, missingAt: cursor };
    }
    if (stat.isSymbolicLink()) throw new Error(`refusing symbolic-link destination component: ${cursor}`);
    const last = index === parts.length - 1;
    if (!last && !stat.isDirectory()) throw new Error(`destination parent is not a directory: ${cursor}`);
    if (last) {
      if (final === 'file' && !stat.isFile()) throw new Error(`destination is not a regular file: ${cursor}`);
      if (final === 'directory' && !stat.isDirectory()) throw new Error(`destination is not a directory: ${cursor}`);
      if (final === 'any' && !stat.isFile() && !stat.isDirectory()) {
        throw new Error(`destination is not a regular file or directory: ${cursor}`);
      }
      const canonical = realpathSync(cursor);
      if (!contained(anchor, canonical)) throw new Error(`destination resolves outside ${anchor}: ${cursor}`);
      return { anchor, target, exists: true, stat, canonical };
    }
  }
  return { anchor, target, exists: false };
}

export function safeExists(anchor, target, options) {
  return inspectSafePath(anchor, target, options).exists;
}

function sameEntry(left, right) {
  return left.dev === right.dev && left.ino === right.ino && left.isFile() && right.isFile();
}

function snapshotIdentity(stat, bytes) {
  return {
    exists: true,
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mode: stat.mode,
    digest: createHash('sha256').update(bytes).digest('hex'),
  };
}

function expectedIdentity(value) {
  return value?.identity ?? value;
}

export function sameFileIdentity(left, right) {
  const expected = expectedIdentity(left);
  const actual = expectedIdentity(right);
  if (!expected || !actual || expected.exists !== actual.exists) return false;
  if (!expected.exists) return true;
  return expected.dev === actual.dev
    && expected.ino === actual.ino
    && expected.size === actual.size
    && expected.mode === actual.mode
    && expected.digest === actual.digest;
}

export function publicationConflict(path, detail = 'publication target changed concurrently') {
  const error = new Error(`${detail}: ${path}`);
  error.code = 'PLUMBLINE_PUBLICATION_CONFLICT';
  error.path = path;
  return error;
}

/** Read through a descriptor bound to the exact regular file that was inspected. */
export function readBoundFile(anchorPath, inspected, { encoding = null } = {}) {
  if (!inspected?.exists || !inspected.stat?.isFile()) throw new Error(`file does not exist: ${inspected?.target ?? ''}`);
  let fd;
  try {
    fd = openSync(inspected.target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(fd);
    if (!sameEntry(inspected.stat, opened)) throw new Error(`file changed while being opened: ${inspected.target}`);
    const rechecked = inspectSafePath(anchorPath, inspected.target, { final: 'file' });
    if (!rechecked.exists || !sameEntry(rechecked.stat, opened)) {
      throw new Error(`file or its parent changed while being opened: ${inspected.target}`);
    }
    return readFileSync(fd, encoding ?? undefined);
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Snapshot bytes and identity from one no-follow descriptor. */
export function readFileSnapshot(anchorPath, filePath, { encoding = null } = {}) {
  const inspected = inspectSafePath(anchorPath, filePath, { final: 'file' });
  if (!inspected.exists) {
    return { file: inspected.target, exists: false, bytes: null, text: null, identity: { exists: false } };
  }
  let fd;
  try {
    fd = openSync(inspected.target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(fd);
    if (!sameEntry(inspected.stat, opened)) throw publicationConflict(inspected.target, 'file changed while being opened');
    const bytes = readFileSync(fd);
    const completed = fstatSync(fd);
    if (!sameEntry(opened, completed) || completed.size !== bytes.length) {
      throw publicationConflict(inspected.target, 'file changed while being read');
    }
    const rechecked = inspectSafePath(anchorPath, inspected.target, { final: 'file' });
    if (!rechecked.exists || !sameEntry(rechecked.stat, completed)) {
      throw publicationConflict(inspected.target, 'file or its parent changed while being read');
    }
    return {
      file: inspected.target,
      exists: true,
      bytes,
      text: encoding === null ? null : bytes.toString(encoding),
      identity: snapshotIdentity(completed, bytes),
    };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function safeEnsureDirectory(anchorPath, directoryPath, { privateMode = false } = {}) {
  const anchor = canonicalDirectory(anchorPath);
  const lexicalAnchor = resolve(anchorPath);
  const candidate = resolve(directoryPath);
  const target = contained(lexicalAnchor, candidate)
    ? resolve(anchor, relative(lexicalAnchor, candidate))
    : contained(anchor, candidate)
      ? candidate
      : null;
  if (!target) throw new Error(`refusing directory outside ${anchor}: ${candidate}`);
  if (target === anchor) return anchor;
  let cursor = anchor;
  for (const part of relative(anchor, target).split(sep).filter(Boolean)) {
    cursor = resolve(cursor, part);
    let stat;
    try {
      stat = lstatSync(cursor);
    } catch (error) {
      if (!missing(error)) throw error;
      mkdirSync(cursor, { mode: privateMode ? 0o700 : 0o777 });
      stat = lstatSync(cursor);
    }
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`destination directory component is unsafe: ${cursor}`);
    }
    if (privateMode && process.platform !== 'win32') chmodSync(cursor, 0o700);
  }
  inspectSafePath(anchor, target, { final: 'directory' });
  return target;
}

export function safeReadFile(anchor, file, { encoding = null, missingValue } = {}) {
  const snapshot = readFileSnapshot(anchor, file, { encoding });
  if (!snapshot.exists) {
    if (arguments[2] && Object.hasOwn(arguments[2], 'missingValue')) return missingValue;
    throw new Error(`file does not exist: ${file}`);
  }
  return encoding === null ? snapshot.bytes : snapshot.text;
}

/** Append through a no-follow descriptor, or exclusively create the first line. */
export function safeAppendFile(anchorPath, filePath, content, { privateMode = false, mode } = {}) {
  const initial = readFileSnapshot(anchorPath, filePath);
  if (!initial.exists) {
    return safeExclusiveCreate(anchorPath, filePath, content, { privateMode, mode }).action;
  }
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
  let fd;
  try {
    fd = openSync(initial.file, constants.O_WRONLY | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(fd);
    if (
      initial.identity.dev !== opened.dev ||
      initial.identity.ino !== opened.ino ||
      !opened.isFile()
    ) {
      throw publicationConflict(initial.file, 'append target changed while being opened');
    }
    const beforeWrite = inspectSafePath(anchorPath, initial.file, { final: 'file' });
    if (!beforeWrite.exists || !sameEntry(beforeWrite.stat, opened)) {
      throw publicationConflict(initial.file, 'append target or parent changed before write');
    }
    writeFileSync(fd, bytes);
    fsyncSync(fd);
    const completed = fstatSync(fd);
    const afterWrite = inspectSafePath(anchorPath, initial.file, { final: 'file' });
    if (!afterWrite.exists || !sameEntry(afterWrite.stat, completed)) {
      throw publicationConflict(initial.file, 'append target or parent changed after write');
    }
    return 'appended';
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function flushDirectory(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_DIRECTORY ?? 0));
    fsyncSync(fd);
  } catch {
    // Some platforms do not expose directory fsync. The file itself was flushed.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function atomicWrite(anchorPath, filePath, content, {
  privateMode = false,
  mode,
} = {}) {
  const anchor = canonicalDirectory(anchorPath);
  const before = readFileSnapshot(anchorPath, filePath);
  const target = before.file;
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
  if (before.exists && Buffer.compare(before.bytes, bytes) === 0) {
    return { action: 'unchanged', snapshot: before };
  }
  safeEnsureDirectory(anchor, dirname(target), { privateMode });
  const rechecked = inspectSafePath(anchor, target, { final: 'file' });
  // No explicit mode and no existing file: leave the mode to the umask instead
  // of forcing 0666 — an unconditional chmod made every managed file
  // world-writable on shared hosts (issue #110).
  const fileMode = mode ?? (rechecked.exists ? rechecked.stat.mode & 0o777 : privateMode ? 0o600 : null);
  const temporary = `${target}.plumbline-tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  inspectSafePath(anchor, temporary, { final: 'file' });
  let fd;
  try {
    fd = openSync(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
      fileMode ?? 0o666,
    );
    writeFileSync(fd, bytes);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    if (fileMode !== null && process.platform !== 'win32') chmodSync(temporary, fileMode);
    const immediatelyBefore = readFileSnapshot(anchor, target);
    if (!sameFileIdentity(immediatelyBefore, before)) {
      throw publicationConflict(target, 'managed-file target changed before replacement');
    }
    renameSync(temporary, target);
    flushDirectory(dirname(target));
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    try {
      if (existsSync(temporary)) {
        // This path was created exclusively by this invocation.
        const stat = lstatSync(temporary);
        if (stat.isFile() && !stat.isSymbolicLink()) unlinkSync(temporary);
      }
    } catch {
      // Preserve the primary error; an owned temp can be inspected later.
    }
    throw error;
  }
  return {
    action: rechecked.exists ? 'updated' : 'created',
    snapshot: readFileSnapshot(anchor, target),
  };
}

/** Compare-before-write, sibling-temp, no-follow/exclusive, flushed atomic replacement. */
export function safeAtomicWrite(anchorPath, filePath, content, options = {}) {
  return atomicWrite(anchorPath, filePath, content, options).action;
}

/** Publish complete bytes only if the final pathname is still missing. */
export function safeExclusiveCreate(anchorPath, filePath, content, {
  privateMode = false,
  mode,
  beforePublish,
  afterPublish,
} = {}) {
  const anchor = canonicalDirectory(anchorPath);
  const initial = readFileSnapshot(anchorPath, filePath);
  if (initial.exists) throw publicationConflict(initial.file, 'exclusive publication requires a missing target');
  safeEnsureDirectory(anchor, dirname(initial.file), { privateMode });
  const target = inspectSafePath(anchor, initial.file, { final: 'file' });
  if (target.exists) throw publicationConflict(target.target, 'exclusive publication target appeared');
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(String(content));
  // Same umask posture as atomicWrite above (issue #110).
  const fileMode = mode ?? (privateMode ? 0o600 : null);
  const temporary = `${target.target}.plumbline-publish-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  inspectSafePath(anchor, temporary, { final: 'file' });
  let fd;
  try {
    fd = openSync(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0),
      fileMode ?? 0o666,
    );
    writeFileSync(fd, bytes);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    if (fileMode !== null && process.platform !== 'win32') chmodSync(temporary, fileMode);
    const publication = readFileSnapshot(anchor, temporary);
    const publicationIdentity = { ...publication, file: target.target };
    beforePublish?.({ path: target.target });
    try {
      linkSync(temporary, target.target);
    } catch (error) {
      if (error?.code === 'EEXIST') throw publicationConflict(target.target, 'exclusive publication target appeared');
      throw error;
    }
    afterPublish?.({ path: target.target });
    unlinkSync(temporary);
    flushDirectory(dirname(target.target));
    return { action: 'created', snapshot: publicationIdentity };
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    try {
      if (existsSync(temporary)) unlinkSync(temporary);
    } catch {
      // Preserve the publication failure.
    }
    throw error;
  }
}

/** Restore only while the path still names the exact bytes written by this process. */
export function restoreFileSnapshot(anchorPath, filePath, writtenIdentity, originalSnapshot) {
  const current = readFileSnapshot(anchorPath, filePath);
  if (!sameFileIdentity(current, writtenIdentity)) {
    throw publicationConflict(filePath, 'refusing unsafe compensation because the file changed again');
  }
  if (originalSnapshot.exists) {
    throw new Error('creation-only compensation cannot replace an existing original file');
  }

  const inspected = inspectSafePath(anchorPath, filePath, { final: 'file' });
  const temporary = `${inspected.target}.plumbline-restore-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  inspectSafePath(anchorPath, temporary, { final: 'file' });
  renameSync(inspected.target, temporary);
  try {
    const moved = readFileSnapshot(anchorPath, temporary);
    if (!sameFileIdentity(moved, writtenIdentity)) {
      if (!readFileSnapshot(anchorPath, inspected.target).exists) renameSync(temporary, inspected.target);
      throw publicationConflict(filePath, 'refusing unsafe compensation because the file changed during removal');
    }
    unlinkSync(temporary);
    flushDirectory(dirname(inspected.target));
    return readFileSnapshot(anchorPath, inspected.target);
  } catch (error) {
    try {
      if (existsSync(temporary) && !readFileSnapshot(anchorPath, inspected.target).exists) renameSync(temporary, inspected.target);
    } catch {
      // Preserve the primary compensation error for owner inspection.
    }
    throw error;
  }
}

function appendedText(current, lines) {
  const existing = current.split(/\r?\n/);
  const missingLines = [...new Set(lines)].filter((line) => !existing.includes(line));
  if (missingLines.length === 0) return { missingLines, addition: '' };
  const prefix = current.length > 0 && !current.endsWith('\n') ? '\n' : '';
  return { missingLines, addition: `${prefix}${missingLines.join('\n')}\n` };
}

/** Add exact lines without ever replacing existing owner bytes. */
export function safeAppendMissingLines(anchorPath, filePath, lines, { beforeAppend, beforePublish } = {}) {
  const anchor = canonicalDirectory(anchorPath);
  const initial = readFileSnapshot(anchorPath, filePath, { encoding: 'utf8' });
  if (!initial.exists) {
    const { missingLines, addition } = appendedText('', lines);
    const result = safeExclusiveCreate(anchor, initial.file, addition, { beforePublish });
    return { ...result, appended: missingLines };
  }

  let fd;
  try {
    fd = openSync(initial.file, constants.O_RDWR | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== initial.identity.dev || opened.ino !== initial.identity.ino) {
      throw publicationConflict(initial.file, 'exclude file changed while being opened');
    }
    const currentBytes = readFileSync(fd);
    const current = currentBytes.toString('utf8');
    const { missingLines } = appendedText(current, lines);
    const addition = missingLines.length === 0 ? '' : `\n${missingLines.join('\n')}\n`;
    if (addition.length === 0) return { action: 'unchanged', snapshot: initial, appended: [] };
    beforeAppend?.({ path: initial.file, missingLines });
    const rebound = inspectSafePath(anchor, initial.file, { final: 'file' });
    if (!rebound.exists || rebound.stat.dev !== opened.dev || rebound.stat.ino !== opened.ino) {
      throw publicationConflict(initial.file, 'exclude file was replaced before append');
    }
    writeFileSync(fd, addition);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    const final = readFileSnapshot(anchor, initial.file, { encoding: 'utf8' });
    if (final.identity.dev !== opened.dev || final.identity.ino !== opened.ino) {
      throw publicationConflict(initial.file, 'exclude file was replaced after append');
    }
    const finalLines = final.text.split(/\r?\n/);
    if (!missingLines.every((line) => finalLines.includes(line))) {
      throw publicationConflict(initial.file, 'exclude append did not establish every exact line');
    }
    return { action: 'update', snapshot: final, appended: missingLines };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function safeRename(anchor, from, to) {
  const source = inspectSafePath(anchor, from, { final: 'any' });
  if (!source.exists) throw new Error(`rename source does not exist: ${from}`);
  const destination = inspectSafePath(anchor, to, { final: 'any' });
  if (destination.exists) throw new Error(`rename destination already exists: ${to}`);
  safeEnsureDirectory(anchor, dirname(to), { privateMode: true });
  renameSync(source.target, destination.target);
  flushDirectory(dirname(destination.target));
}

export function preflightSafePaths(anchor, entries) {
  for (const entry of entries) inspectSafePath(anchor, entry.path ?? entry, { final: entry.final ?? 'any' });
}
