import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const verifiedOrigin = globalThis.__PLUMBLINE_VERIFIED_ORIGIN__;
export const PACKAGE_ROOT = resolve(
  typeof verifiedOrigin === 'string' ? verifiedOrigin : fileURLToPath(new URL('../..', import.meta.url)),
);
export const CONFIG_FILE = 'plumbline.config.json';
export const HOME_DIR = '.plumbline';

/**
 * Find the project root: the nearest ancestor holding plumbline.config.json,
 * else the nearest git repository, else the starting directory. Deliberately
 * filesystem-based — no environment variable can move it silently.
 */
export function findProjectRoot(from = process.cwd()) {
  let dir = resolve(from);
  const seen = [];
  for (;;) {
    seen.push(dir);
    if (existsSync(join(dir, CONFIG_FILE))) return { root: dir, installed: true };
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const candidate of seen) {
    if (existsSync(join(candidate, '.git'))) return { root: candidate, installed: false };
  }
  return { root: resolve(from), installed: false };
}

export function projectPaths(root) {
  const canonicalRoot = existsSync(root) ? realpathSync(root) : resolve(root);
  const home = join(canonicalRoot, HOME_DIR);
  return {
    root: canonicalRoot,
    home,
    config: join(canonicalRoot, CONFIG_FILE),
    core: join(home, 'core'),
    project: join(home, 'project'),
    runs: join(home, 'runs'),
    manifest: join(home, 'installed.json'),
    workflow: join(home, 'WORKFLOW.md'),
  };
}

export function packageVersion() {
  try {
    const raw = readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8');
    return JSON.parse(raw).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export const templatePaths = {
  core: join(PACKAGE_ROOT, 'src', 'templates', 'core'),
  project: join(PACKAGE_ROOT, 'src', 'templates', 'project'),
  workflow: join(PACKAGE_ROOT, 'src', 'templates', 'WORKFLOW.md'),
  commands: join(PACKAGE_ROOT, 'src', 'templates', 'commands'),
  agents: join(PACKAGE_ROOT, 'src', 'templates', 'agents'),
  dash: join(PACKAGE_ROOT, 'dash', 'index.html'),
  docs: join(PACKAGE_ROOT, 'docs'),
};
