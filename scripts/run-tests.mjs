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
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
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

const result = spawnSync(process.execPath, ['--test', ...files], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
