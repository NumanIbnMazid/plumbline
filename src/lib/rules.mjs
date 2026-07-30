import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { templatePaths } from './paths.mjs';

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function listMarkdown(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith('.md'))
    .sort();
}

export function readTemplateSet(kind) {
  const dir = templatePaths[kind];
  const files = new Map();
  for (const name of listMarkdown(dir)) {
    files.set(name, readFileSync(join(dir, name), 'utf8'));
  }
  return files;
}

/**
 * Two-layer rule surface.
 *
 * `core/` is managed: `plumb upgrade` replaces it wholesale, so it must never
 * be hand-edited. `project/` belongs to the project forever and upgrade never
 * touches it. Keeping them in separate directories is what makes an upgrade
 * safe to run without reading a diff first.
 */
export function installCore(paths) {
  mkdirSync(paths.core, { recursive: true });
  const written = [];
  for (const [name, body] of readTemplateSet('core')) {
    const target = join(paths.core, name);
    const next = body;
    const previous = existsSync(target) ? readFileSync(target, 'utf8') : null;
    if (previous !== next) {
      writeFileSync(target, next);
      written.push({ name, action: previous === null ? 'added' : 'updated' });
    }
  }
  // Remove managed files this version no longer ships, so a stale rule cannot
  // outlive the release that retired it.
  const shipped = new Set(readTemplateSet('core').keys());
  const removed = [];
  for (const name of listMarkdown(paths.core)) {
    if (!shipped.has(name)) removed.push(name);
  }
  writeFileSync(paths.workflow, readFileSync(templatePaths.workflow, 'utf8'));
  return { written, removed };
}

export function installProject(paths) {
  mkdirSync(paths.project, { recursive: true });
  const created = [];
  for (const [name, body] of readTemplateSet('project')) {
    const target = join(paths.project, name);
    if (existsSync(target)) continue;
    writeFileSync(target, body);
    created.push(name);
  }
  return created;
}

export function ruleSurface(paths) {
  const core = listMarkdown(paths.core);
  const project = listMarkdown(paths.project);
  return {
    core,
    project,
    coreCount: core.length,
    projectCount: project.length,
  };
}

/** Detect hand-edits to managed core rules — the most common silent drift. */
export function coreDrift(paths) {
  const shipped = readTemplateSet('core');
  const drift = [];
  for (const [name, body] of shipped) {
    const target = join(paths.core, name);
    if (!existsSync(target)) {
      drift.push({ name, kind: 'missing' });
      continue;
    }
    if (sha256(readFileSync(target, 'utf8')) !== sha256(body)) {
      drift.push({ name, kind: 'modified' });
    }
  }
  for (const name of listMarkdown(paths.core)) {
    if (!shipped.has(name)) drift.push({ name, kind: 'retired' });
  }
  return drift;
}
