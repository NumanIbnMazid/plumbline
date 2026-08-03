import { execFile } from 'node:child_process';
import { parseStamp } from './time.mjs';

export const DIFF_MAX_BYTES = 400 * 1024;
const COMMIT = /^[0-9a-f]{7,40}$/;
const SOURCE = 'manifest.json (baseCommit) + Git history';

function git(root, args, maxBuffer = DIFF_MAX_BYTES * 4) {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: root, maxBuffer }, (error, stdout) => {
      resolve({
        ok: !error,
        stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? ''),
      });
    });
  });
}

async function gitOutput(exec, root, args, maxBuffer) {
  const result = await exec(root, args, maxBuffer);
  return result?.ok ? result.stdout : null;
}

function sinceArg(since) {
  if (!since) return null;
  const ms = parseStamp(since);
  if (ms === null) throw new Error('since must be a timestamp like 2026-08-03 01:30:00');
  return `--since=${new Date(ms).toISOString()}`;
}

function nameStatus(output) {
  const parts = String(output ?? '').split('\0');
  const files = [];
  for (let index = 0; index < parts.length;) {
    const status = parts[index++];
    if (!status) continue;
    const first = parts[index++] ?? '';
    const renamed = /^[RC]/.test(status);
    const path = renamed ? (parts[index++] ?? '') : first;
    if (path) files.push({ status, path, source: SOURCE });
  }
  return files;
}

function commits(output) {
  return String(output ?? '')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, ts, ...subject] = line.split('\t');
      return { sha, ts, subject: subject.join('\t'), source: SOURCE };
    })
    .filter((entry) => COMMIT.test(entry.sha));
}

async function changedFiles(root, range, log, exec) {
  if (!log) {
    const output = await gitOutput(exec, root, ['diff', '--name-status', '-z', range]);
    return output === null ? null : nameStatus(output);
  }
  const seen = new Map();
  for (const commit of log) {
    // A normal diff-tree prints no file list for a merge. Compare its first
    // parent so a PR merge still contributes the files the owner expects.
    const output = await gitOutput(exec, root, ['diff-tree', '--first-parent', '-m', '--no-commit-id', '--name-status', '-r', '-z', commit.sha]);
    if (output === null) return null;
    for (const file of nameStatus(output)) seen.set(file.path, file);
  }
  return [...seen.values()].sort((a, b) => a.path.localeCompare(b.path));
}

/** A bounded, read-only description of the commits and files after a run's recorded baseline. */
export async function runDiff(root, run, { since = '', exec = git } = {}) {
  const base = typeof run?.baseCommit === 'string' && COMMIT.test(run.baseCommit) ? run.baseCommit : null;
  const filter = sinceArg(since);
  const empty = {
    base,
    baseKnown: Boolean(base),
    files: [],
    commits: [],
    summary: '',
    unavailable: base ? '' : 'manifest.json records no usable baseCommit',
    source: SOURCE,
  };
  if (!base) return empty;

  const range = `${base}..HEAD`;
  const logArgs = ['log', '--format=%H%x09%cI%x09%s'];
  if (filter) logArgs.push(filter);
  logArgs.push(range);
  const logOutput = await gitOutput(exec, root, logArgs);
  if (logOutput === null) {
    return { ...empty, unavailable: 'Git history is unavailable for the recorded baseCommit' };
  }
  const history = commits(logOutput);
  const files = await changedFiles(root, range, filter ? history : null, exec);
  if (files === null) return { ...empty, commits: history, unavailable: 'Git diff is unavailable' };
  const statOutput = filter ? null : await gitOutput(exec, root, ['diff', '--shortstat', range]);
  const stat = filter
    ? (files.length ? `${files.length} file${files.length === 1 ? '' : 's'} changed since ${since}` : '')
    : (statOutput === null
        ? `${files.length} file${files.length === 1 ? '' : 's'} changed; shortstat unavailable`
        : String(statOutput).trim());
  return { ...empty, files, commits: history, summary: stat, unavailable: '' };
}

function utf8Prefix(bytes, maxBytes) {
  if (bytes.length <= maxBytes) return bytes.toString('utf8');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let end = maxBytes; end >= Math.max(0, maxBytes - 3); end -= 1) {
    try {
      return decoder.decode(bytes.subarray(0, end));
    } catch {
      // A UTF-8 code point spans at most four bytes, so three retries suffice.
    }
  }
  return '';
}

/** Return one patch only after the path appears in the bounded run diff. */
export async function runPatch(root, run, file, { exec = git, maxBytes = DIFF_MAX_BYTES } = {}) {
  const listing = await runDiff(root, run, { exec });
  if (listing.unavailable) return { ...listing };
  if (!listing.files.some((entry) => entry.path === file)) return null;
  const patch = await gitOutput(
    exec,
    root,
    ['diff', `${listing.base}..HEAD`, '--', file],
    Math.max(DIFF_MAX_BYTES * 4, maxBytes * 4),
  );
  if (patch === null) {
    return { base: listing.base, file, unavailable: 'Git patch is unavailable', source: SOURCE };
  }
  const truncated = patch.length > maxBytes;
  return {
    base: listing.base,
    file,
    patch: utf8Prefix(patch, maxBytes),
    truncated,
    source: SOURCE,
  };
}
