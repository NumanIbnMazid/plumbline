#!/usr/bin/env node
/**
 * Run the test suite on every supported Node version.
 *
 * `node --test "test/*.test.mjs"` only expands globs on Node 21 and newer, and
 * `node --test test/` stopped accepting a bare directory on Node 26. Neither
 * form works across the range this package claims to support, so the file list
 * is expanded here — where it behaves identically everywhere, including on
 * Windows shells that do not glob.
 */
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const testDir = join(root, 'test');
const files = readdirSync(testDir)
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => join(testDir, name));

if (files.length === 0) {
  process.stderr.write('no test files found in test/\n');
  process.exit(1);
}

// One process per file, and the long file in slices, side by side. In order it
// takes over two minutes, long enough that people stop running it.
const SLICES = 4;
const jobs = files.flatMap((file) => (
  basename(file) === 'harness.test.mjs'
    ? Array.from({ length: SLICES }, (_, index) => ({ file, slice: `${index}/${SLICES}` }))
    : [{ file, slice: '0/1' }]
));

const totals = { tests: 0, pass: 0, fail: 0 };
let failed = false;
await Promise.all(jobs.map(({ file, slice }) => new Promise((done) => {
  const child = spawn(process.execPath, ['--test', '--test-reporter=tap', file], {
    cwd: root,
    env: { ...process.env, PLUMB_TEST_SLICE: slice },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const chunks = [];
  child.stdout.on('data', (chunk) => chunks.push(chunk));
  child.stderr.on('data', (chunk) => chunks.push(chunk));
  child.on('close', (code) => {
    const text = Buffer.concat(chunks).toString('utf8');
    process.stdout.write(`\n# ${basename(file)} ${slice}\n${text}`);
    for (const key of Object.keys(totals)) totals[key] += Number(new RegExp(`^# ${key} (\\d+)`, 'm').exec(text)?.[1] ?? 0);
    if (code !== 0) failed = true;
    done();
  });
})));

process.stdout.write(`\nTotal: ${totals.tests} tests, ${totals.pass} passed, ${totals.fail} failed.\n`);
process.exit(failed || totals.tests === 0 ? 1 : 0);
