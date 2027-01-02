import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * A registry of the projects Plumbline has been installed into.
 *
 * Without it, updating the tool leaves every other project silently running
 * last month's rules — the drift this whole project exists to prevent, one
 * level up. Deliberately a list of paths the owner can read, edit, or delete:
 * nothing here scans the filesystem looking for installs, because a tool that
 * goes hunting through someone's disk has overstepped.
 */
export function registryPath() {
  // PLUMBLINE_HOME redirects the registry, which keeps tests and any
  // programmatic use from writing into the real home directory. Library code
  // that scribbles on someone's home because it was imported is a bug.
  const base = process.env.PLUMBLINE_HOME?.trim();
  return base ? join(base, 'projects.json') : join(homedir(), '.plumbline', 'projects.json');
}

export function readRegistry() {
  const file = registryPath();
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return { projects: [] };
    return { projects: [], unreadable: error?.code || error?.message || 'unreadable' };
  }
  try {
    const parsed = JSON.parse(raw);
    const entries = Array.isArray(parsed?.projects) ? parsed.projects : [];
    // The owner may edit this file by hand. One bad line must not stop every session.
    return { projects: entries.filter((entry) => typeof entry?.path === 'string') };
  } catch {
    // A corrupt registry is an inconvenience, never a reason to fail a command.
    return { projects: [], corrupt: true };
  }
}

function writeRegistry(projects) {
  const file = registryPath();
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ projects }, null, 2)}\n`);
}

export function recordProject(root, { name, version, now = new Date() } = {}) {
  const path = resolve(root);
  const { projects } = readRegistry();
  const existing = projects.find((entry) => entry.path === path);
  const stamp = now.toISOString();
  if (existing) {
    existing.name = name ?? existing.name;
    existing.version = version ?? existing.version;
    existing.lastInstalled = stamp;
  } else {
    projects.push({ path, name, version, firstInstalled: stamp, lastInstalled: stamp });
  }
  projects.sort((a, b) => a.path.localeCompare(b.path));
  writeRegistry(projects);
  return projects;
}

export function forgetProject(root) {
  const path = resolve(root);
  const { projects } = readRegistry();
  const next = projects.filter((entry) => entry.path !== path);
  writeRegistry(next);
  return projects.length !== next.length;
}

/** Annotate each entry with whether it still exists and is still installed. */
export function listProjects() {
  const { projects, corrupt, unreadable } = readRegistry();
  return {
    corrupt: Boolean(corrupt),
    unreadable: unreadable ?? null,
    projects: projects.map((entry) => ({
      ...entry,
      missing: !existsSync(entry.path),
      installed: existsSync(join(entry.path, 'plumbline.config.json')),
    })),
  };
}

/** Drop entries whose directory is gone or which no longer have an install. */
export function pruneProjects() {
  const { projects } = listProjects();
  const keep = projects.filter((entry) => !entry.missing && entry.installed);
  const dropped = projects.filter((entry) => entry.missing || !entry.installed);
  writeRegistry(keep.map(({ missing, installed, ...entry }) => entry));
  return dropped;
}
