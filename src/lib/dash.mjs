import { createServer } from 'node:http';
import { appendFileSync, existsSync, readdirSync, readFileSync, watch as fsWatch, writeFileSync as fsWriteFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join, relative, resolve } from 'node:path';
import { HOME_DIR, PACKAGE_ROOT, packageVersion, projectPaths, templatePaths } from './paths.mjs';
import { listProjects } from './registry.mjs';
import { normalizeConfig, readConfig, writeConfig } from './config.mjs';
import { findRun, listRuns, markLessonPromoted, readLessons, runStats } from './runs.mjs';
import { readInstalledManifest } from './install.mjs';
import { agentCatalog as projectAgentCatalog } from './agents.mjs';
import { agentCatalog, ruleSurface } from './rules.mjs';
import { runDiff, runPatch } from './run-diff.mjs';
import { buildRunProgress } from './run-progress.mjs';
import { inspectSafePath, readBoundFile, safeReadFile } from './safe-fs.mjs';
import { buildSessionSummary } from './session-summary.mjs';
import { dispatchDashboardControl, validateDashboardControl } from './dash-control.mjs';

/**
 * Every file the dashboard is allowed to serve, listed once at startup.
 *
 * The alternative — resolving a request path against a directory and checking
 * it did not escape — is a guard that has to be right every time. An allowlist
 * built from a directory listing cannot be walked out of at all, and the page
 * is a fixed set of assets, so nothing is lost by naming them.
 */
export function assetIndex(dir = join(PACKAGE_ROOT, 'dash')) {
  const types = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  const assets = new Map();
  const walk = (current, prefix) => {
    if (!existsSync(current)) return;
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const route = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(join(current, entry.name), route);
        continue;
      }
      const dot = entry.name.lastIndexOf('.');
      const type = types[entry.name.slice(dot)];
      if (type) assets.set(route, { file: join(current, entry.name), type });
    }
  };
  walk(join(dir, 'app'), '/app');
  walk(join(dir, 'vendor'), '/vendor');
  return assets;
}

/**
 * Local dashboard, bound to loopback only.
 *
 * It reads freely and writes narrowly: rule documents and the inert half of
 * the config. Gate commands are executed by `plumb check`, so they are never
 * writable over HTTP. Every request requires a loopback Host, and every write
 * also checks its origin — browser code on another origin can still reach a
 * loopback socket through DNS rebinding unless both boundaries hold.
 */
export function startDashboard(paths, config, { port = config.dashboard.port, host = '127.0.0.1', scope = 'all' } = {}) {
  const html = readFileSync(templatePaths.dash, 'utf8');
  const assets = assetIndex();
  const clients = new Set();

  const server = createServer((req, res) => {
    if (!loopbackHost(req, port)) return send(res, 403, { error: 'untrusted host' });
    const url = new URL(req.url, `http://${host}:${port}`);
    if (req.method === 'POST' && url.pathname === '/api/config') {
      return saveConfig(req, res, paths, scope);
    }
    if (req.method === 'POST' && url.pathname === '/api/doc') {
      return saveDoc(req, res, paths, scope);
    }
    if (req.method === 'POST' && url.pathname === '/api/lesson') {
      return promoteLesson(req, res, paths, scope);
    }
    if (req.method === 'POST' && url.pathname === '/api/control') {
      return controlRun(req, res, paths, scope);
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'not supported' });

    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        // `script-src 'self'` rather than `'unsafe-inline'`: the page carries no
        // inline script at all now, and the vendored view layer contains no
        // `eval` or `new Function`, so the stricter policy actually holds.
        // Styles keep `'unsafe-inline'` because the view layer sets style
        // attributes for things like a progress width, which CSP counts as
        // inline even though no author string is ever parsed as script.
        'content-security-policy':
          "default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'",
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      });
      return res.end(html);
    }
    const asset = assets.get(url.pathname);
    if (asset) {
      res.writeHead(200, {
        'content-type': asset.type,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      return res.end(readFileSync(asset.file));
    }
    if (url.pathname === '/api/state') return send(res, 200, buildState(paths, config, { scope }));
    if (url.pathname === '/api/doc')
      return sendDoc(res, paths, url.searchParams.get('path'), url.searchParams.get('project'), scope);
    if (url.pathname === '/api/diff') {
      return sendDiff(res, paths, url.searchParams.get('project'), url.searchParams.get('runId'), url.searchParams.get('file'), scope);
    }
    if (url.pathname === '/api/summary') {
      return sendSummary(
        res,
        paths,
        url.searchParams.get('project'),
        url.searchParams.get('runId'),
        url.searchParams.get('since'),
        scope,
      );
    }
    if (url.pathname === '/api/finding') {
      return sendFinding(
        res,
        paths,
        url.searchParams.get('project'),
        url.searchParams.get('runId'),
        url.searchParams.get('name'),
        scope,
      );
    }
    if (url.pathname === '/api/stream') return openStream(res, clients);
    return send(res, 404, { error: 'not found' });
  });

  // The frame carries the state rather than announcing that one exists.
  //
  // A bare ping made every change cost two trips: the push, then the page
  // fetching the whole of `/api/state` back. The server had to build that state
  // anyway to answer the fetch, so it now builds it once and sends it. One
  // round-trip instead of two, and the same bytes either way.
  //
  // Built once for every client, not once per client — a run writing events
  // with three browser tabs open should not cost three full state builds.
  //
  // A failure here must not take the server down: a state that cannot be built
  // is reported to the page as a ping, which makes it refetch and surface the
  // real error through the path that already handles one.
  const notify = debounce(() => {
    if (clients.size === 0) return;
    let frame = 'data: {"type":"state"}\n\n';
    try {
      frame = `data: ${JSON.stringify({ type: 'state', state: buildState(paths, config, { scope }) })}\n\n`;
    } catch {
      // Keep the ping. The page refetches and learns what went wrong there.
    }
    for (const client of clients) {
      try {
        client.write(frame);
      } catch {
        clients.delete(client);
      }
    }
  }, 250);

  const watchers = [];
  // Windows is deliberately excluded. libuv's recursive watcher aborts the
  // whole process with a native assertion (`src\win\fs-event.c`) when a
  // watched directory is deleted underneath it — which happens routinely here,
  // since runs are created and removed while the dashboard is open. A crash is
  // a far worse outcome than losing live push, and the page already falls back
  // to polling every few seconds, so the feature is simply not worth the risk
  // there.
  if (process.platform !== 'win32') {
    for (const target of [paths.runs, paths.home]) {
      if (!existsSync(target)) continue;
      try {
        const watcher = fsWatch(target, { recursive: true }, notify);
        // A watcher that errors is closed rather than left half-alive.
        watcher.on('error', () => {
          try {
            watcher.close();
          } catch {
            /* already gone */
          }
        });
        watchers.push(watcher);
      } catch {
        // Recursive watch is unavailable on some platforms; SSE stays quiet
        // and the page falls back to polling.
      }
    }
  }

  // Bind both loopback stacks. Someone who types `localhost` may resolve to
  // ::1, and a page served from one origin cannot fetch the other under the
  // page's own `connect-src 'self'` policy — the dashboard would load and then
  // report that it cannot reach its own server. Both are loopback, so this
  // widens reachability by name, never beyond this machine.
  const secondary = createServer(server.listeners('request')[0]);
  const closeAll = () => {
    for (const watcher of watchers) watcher.close();
    for (const client of clients) client.end();
    server.close();
    secondary.close();
  };

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      // A missing IPv6 loopback is not an error worth failing the command over.
      secondary.on('error', () => {});
      secondary.listen(port, '::1', () => {});
      resolvePromise({ url: `http://${host}:${port}`, close: closeAll });
    });
  });
}

export function buildState(paths, config, { scope = 'all' } = {}) {
  const runs = listRuns(paths);
  const surface = ruleSurface(paths);
  const installed = readInstalledManifest(paths);
  return {
    version: {
      current: installed?.plumbline ?? packageVersion(),
      latest: packageVersion(),
      upgradeAvailable: Boolean(installed?.plumbline && installed.plumbline !== packageVersion()),
    },
    config: {
      mode: config.mode,
      watchdog: config.watchdog,
      guard: config.guard,
      projectName: config.projectName,
      budgets: config.budgets,
      gates: config.gates,
      tools: config.tools,
      rules: { core: surface.coreCount, project: surface.projectCount },
      problems: config.problems ?? [],
    },
    runs: runs.map(publicRun),
    stats: runStats(runs),
    docs: docIndex(paths),
    agents: agentCatalog(),
    scope,
    projects: scope === 'project' ? allProjects(paths.root).filter((p) => p.current) : allProjects(paths.root),
  };
}

/**
 * Summarise every other registered project.
 *
 * The dashboard exists to surface what needs the owner, and a project-scoped
 * view fails at exactly that: a run stopped on an A2 in another repository is
 * invisible, which is the worst possible thing for it to hide. Reading a few
 * small files per project is cheap, and a project that cannot be read is
 * reported rather than skipped silently.
 */
export function allProjects(currentRoot) {
  const { projects } = listProjects();
  const seen = new Set();
  const summaries = [];

  const describe = (root, fallbackName, current) => {
    const key = resolve(root);
    if (seen.has(key)) return;
    seen.add(key);
    try {
      const otherPaths = projectPaths(root);
      const otherConfig = readConfig(otherPaths.config);
      const otherRuns = listRuns(otherPaths);
      const surface = ruleSurface(otherPaths);
      const installed = readInstalledManifest(otherPaths);
      summaries.push({
        path: root,
        name: otherConfig.projectName ?? fallbackName ?? null,
        current,
        version: {
          current: installed?.plumbline ?? null,
          latest: packageVersion(),
          upgradeAvailable: Boolean(installed?.plumbline && installed.plumbline !== packageVersion()),
        },
        config: {
          mode: otherConfig.mode,
          watchdog: otherConfig.watchdog,
          guard: otherConfig.guard,
          questions: otherConfig.questions,
          notify: otherConfig.notify,
          budgets: otherConfig.budgets,
          gates: otherConfig.gates,
          tools: otherConfig.tools,
          rules: { core: surface.coreCount, project: surface.projectCount },
          problems: otherConfig.problems ?? [],
        },
        agents: projectAgents(root, otherConfig),
        // Full run objects, so a project section renders with the same detail
        // as the one the dashboard was started in. Absolute paths are stripped.
        runs: otherRuns.map(publicRun),
        stats: runStats(otherRuns),
        docs: docIndex(otherPaths),
      });
    } catch (error) {
      summaries.push({ path: root, name: fallbackName ?? null, current, unreadable: error.message });
    }
  };

  // The current project first, even when the registry has not recorded it.
  describe(currentRoot, null, true);

  for (const entry of projects) {
    const current = resolve(entry.path) === resolve(currentRoot);
    if (entry.missing || !entry.installed) {
      if (!seen.has(resolve(entry.path))) {
        seen.add(resolve(entry.path));
        summaries.push({
          path: entry.path,
          name: entry.name ?? null,
          current,
          unreadable: entry.missing ? 'directory is gone' : 'no longer installed',
        });
      }
      continue;
    }
    describe(entry.path, entry.name, current);
  }
  return summaries;
}

function parseAgentFrontmatter(root, relPath) {
  try {
    const raw = safeReadFile(root, join(root, ...relPath.split('/')), { encoding: 'utf8', missingValue: null });
    if (!raw) return null;
    const body = raw.replace(/\r\n/g, '\n');
    const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(body)?.[1] ?? '';
    const field = (key) => (new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(front)?.[1] ?? '').trim();
    const toolsRaw = field('tools');
    const tools = toolsRaw ? toolsRaw.split(',').map((tool) => tool.trim()).filter(Boolean) : [];
    return {
      description: field('description'),
      tools,
      writes: tools.length ? /\b(Edit|Write)\b/.test(toolsRaw) : null,
      spawnable: !/^surface:\s*neutral\s*$/m.test(front),
      tier: field('tier') || null,
    };
  } catch {
    return null;
  }
}

function projectAgents(root, config) {
  const shipped = new Map(agentCatalog().map((agent) => [agent.name, agent]));
  const catalog = projectAgentCatalog(root, config);
  const items = [];
  for (const entry of catalog.selected) {
    const base = shipped.get(entry.name);
    if (entry.class === 'host-available' && entry.generated) continue;
    const localMeta = entry.class === 'owner-authored'
      ? parseAgentFrontmatter(root, entry.path)
      : null;
    items.push({
      name: entry.name,
      class: entry.class,
      origin: entry.origin,
      host: entry.host ?? null,
      path: entry.path,
      shadows: entry.shadows ?? null,
      description: localMeta?.description || base?.description || (entry.class === 'owner-authored' ? 'Owner-authored project role' : `Host-available role (${entry.host})`),
      tools: localMeta?.tools ?? base?.tools ?? [],
      writes: localMeta ? localMeta.writes : base ? base.writes : null,
      spawnable: localMeta ? localMeta.spawnable : base ? base.spawnable : true,
      tier: localMeta?.tier ?? base?.tier ?? null,
    });
  }
  return items;
}

function publicRun(run) {
  const { dir, ...rest } = run;
  const progress = buildRunProgress(dir, { run });
  return {
    ...rest,
    unitProgress: progress.units,
    progressSources: progress.sources,
    agents: progress.agents,
    ledger: progress.ledger,
  };
}

function docIndex(paths) {
  const docs = [];
  if (existsSync(paths.workflow)) docs.push({ path: `${HOME_DIR}/WORKFLOW.md`, title: 'Workflow manual' });
  for (const name of ruleSurface(paths).core) {
    docs.push({ path: `${HOME_DIR}/core/${name}`, title: titleFor(name) });
  }
  for (const name of ruleSurface(paths).project) {
    docs.push({ path: `${HOME_DIR}/project/${name}`, title: `Project — ${titleFor(name)}` });
  }
  return docs;
}

function titleFor(name) {
  return name
    .replace(/\.md$/, '')
    .replace(/^\d+-/, '')
    .replace(/-/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * Will `plumb upgrade` overwrite this file?
 *
 * Everything directly under `core/` is replaced, and so is `WORKFLOW.md` —
 * `installCore` rewrites it unconditionally. Leaving the manual out of this
 * check made the editor save it without a word of warning, and the next
 * upgrade would have thrown the edit away silently.
 */
function isManaged(root, target) {
  const paths = projectPaths(root);
  if (resolve(target) === resolve(paths.workflow)) return true;
  return relative(paths.core, target) === basename(target);
}

/**
 * Serve a document only if it resolves inside the governance home. Any path
 * escaping it — absolute, traversal, or symlink-shaped — is refused.
 */
function sendDoc(res, paths, requested, project, scope = 'all') {
  if (!requested) return send(res, 400, { error: 'path is required' });

  // A consolidated dashboard has to read documents from projects it was not
  // started in, which is exactly where a path guard earns its keep. The project
  // must be one the registry knows and still has an install, or the project the
  // dashboard was started in — never an arbitrary directory from a query
  // string. Only then is the per-project traversal guard applied.
  const root = resolveProject(project, paths, scope);
  if (!root) {
    return send(res, 403, {
      error: scope === 'project' ? 'this dashboard is scoped to a single project' : 'unknown project',
    });
  }
  const target = resolveDoc(root, requested);
  if (!target) {
    return send(res, 403, { error: 'only markdown inside the governance directory can be read' });
  }
  if (!existsSync(target)) return send(res, 404, { error: 'no such document' });
  const text = readFileSync(target, 'utf8');
  const managed = isManaged(root, target);
  return send(res, 200, { project: root, path: requested, markdown: text, hash: docHash(text), managed });
}

/**
 * Fields the owner may change from the dashboard.
 *
 * `gates` is deliberately absent. Gate commands are *executed* by
 * `plumb check --gates`, so a browser-reachable way to define one is a
 * code-execution path — it stays file-only. Everything here is inert data.
 */
const EDITABLE = ['mode', 'watchdog', 'guard', 'budgets', 'tracker', 'dashboard'];

function loopbackHost(req, port) {
  const header = String(req.headers.host ?? '').toLowerCase();
  return [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`].includes(header);
}

function sameOrigin(req, port) {
  // A page on any other origin in the same browser can reach loopback, so the
  // write path checks who is asking. Absent headers are refused rather than
  // assumed friendly.
  let origin = req.headers.origin ?? null;
  if (!origin && req.headers.referer) {
    try {
      origin = new URL(req.headers.referer).origin;
    } catch {
      return false;
    }
  }
  if (!origin) return false;
  return [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`].includes(origin);
}

function saveConfig(req, res, paths, scope) {
  const port = Number(req.headers.host?.split(':').pop());
  if (!sameOrigin(req, port)) {
    return send(res, 403, { error: 'cross-origin writes are refused' });
  }

  let body = '';
  let tooBig = false;
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 64 * 1024) {
      tooBig = true;
      req.destroy();
    }
  });
  req.on('end', () => {
    if (tooBig) return send(res, 413, { error: 'payload too large' });
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return send(res, 400, { error: 'body must be JSON' });
    }

    let root = paths.root;
    if (payload.project && resolve(payload.project) !== resolve(paths.root)) {
      if (scope === 'project') return send(res, 403, { error: 'this dashboard is scoped to a single project' });
      const known = listProjects().projects.find(
        (entry) => resolve(entry.path) === resolve(payload.project) && !entry.missing && entry.installed,
      );
      if (!known) return send(res, 403, { error: 'unknown project' });
      root = known.path;
    }

    const patch = payload.config ?? {};
    const rejected = Object.keys(patch).filter((key) => !EDITABLE.includes(key));
    if (rejected.length > 0) {
      return send(res, 403, {
        error: `these fields are file-only: ${rejected.join(', ')}`,
        hint: 'gate commands are executed, so they are never editable over HTTP',
      });
    }

    const target = projectPaths(root);
    let onDisk;
    try {
      onDisk = JSON.parse(readFileSync(target.config, 'utf8'));
    } catch (error) {
      return send(res, 409, { error: `could not read that project's config: ${error.message}` });
    }

    const merged = { ...onDisk, ...patch };
    if (patch.budgets) merged.budgets = { ...onDisk.budgets, ...patch.budgets };
    if (patch.dashboard) merged.dashboard = { ...onDisk.dashboard, ...patch.dashboard };

    const normalized = normalizeConfig(merged);
    if (normalized.problems.length > 0) {
      return send(res, 400, { error: 'rejected', problems: normalized.problems });
    }

    // Persist the merged document, not the normalised one, so fields Plumbline
    // does not manage survive untouched.
    writeConfig(target.config, { ...merged, gates: onDisk.gates ?? [] });
    return send(res, 200, { saved: true, project: root, config: readConfig(target.config) });
  });
}

function readBody(req, res, then, limit = 512 * 1024) {
  let body = '';
  let bytes = 0;
  let tooBig = false;
  req.on('data', (chunk) => {
    bytes += chunk.length;
    if (bytes > limit) {
      tooBig = true;
      body = '';
      return;
    }
    if (!tooBig) body += chunk;
  });
  req.on('end', () => {
    if (tooBig) return send(res, 413, { error: 'payload too large' });
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return send(res, 400, { error: 'body must be JSON' });
    }
    try {
      return then(payload);
    } catch (error) {
      return send(res, Number(error.status) || 400, { error: error.message });
    }
  });
}

function controlRun(req, res, paths, scope) {
  const port = Number(req.headers.host?.split(':').pop());
  if (!sameOrigin(req, port)) return send(res, 403, { error: 'cross-origin writes are refused' });

  return readBody(req, res, (payload) => {
    try {
      validateDashboardControl(payload);
      const root = resolveProject(payload.project, paths, scope);
      if (!root) return send(res, 403, { error: 'unknown project' });
      const target = projectPaths(root);
      let run;
      try {
        run = findRun(target, payload.runId);
      } catch {
        return send(res, 404, { error: 'no such run' });
      }
      return send(res, 200, dispatchDashboardControl(run.dir, payload));
    } catch (error) {
      const status = error.code === 'PLUMBLINE_PUBLICATION_CONFLICT'
        ? 409
        : Number(error.status) || 400;
      return send(res, status, { error: error.message });
    }
  }, 16 * 1024);
}

/** Resolve a request's project, or null when it is not one we may touch. */
function resolveProject(requested, paths, scope) {
  if (!requested || resolve(requested) === resolve(paths.root)) return paths.root;
  if (scope === 'project') return null;
  const known = listProjects().projects.find(
    (entry) => resolve(entry.path) === resolve(requested) && !entry.missing && entry.installed,
  );
  return known ? known.path : null;
}

/** Resolve a document path inside a project's governance directory, or null. */
function resolveDoc(root, requested) {
  const home = projectPaths(root).home;
  const target = resolve(root, requested);
  const inside = relative(home, target);
  if (inside.startsWith('..') || inside === '' || !target.endsWith('.md')) return null;
  return target;
}

export function docHash(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

/**
 * Write a rule or document back to disk.
 *
 * Editing here is safe in a way editing `gates` was not: these files are read,
 * never executed. Two things still need care. A managed `core/` file will be
 * overwritten by the next upgrade, so the write requires an explicit
 * acknowledgement rather than silently creating drift. And the file may have
 * changed on disk since the browser loaded it — an agent writes to these
 * directories constantly — so the client sends the hash it started from and a
 * mismatch is a conflict, not a silent overwrite.
 */
function saveDoc(req, res, paths, scope) {
  const port = Number(req.headers.host?.split(':').pop());
  if (!sameOrigin(req, port)) return send(res, 403, { error: 'cross-origin writes are refused' });

  return readBody(req, res, (payload) => {
    const root = resolveProject(payload.project, paths, scope);
    if (!root) return send(res, 403, { error: 'unknown project' });
    if (typeof payload.path !== 'string' || typeof payload.markdown !== 'string') {
      return send(res, 400, { error: 'path and markdown are required' });
    }

    const target = resolveDoc(root, payload.path);
    if (!target) {
      return send(res, 403, { error: 'only markdown inside the governance directory can be written' });
    }
    if (!existsSync(target)) return send(res, 404, { error: 'no such document' });

    const current = readFileSync(target, 'utf8');
    if (payload.baseHash && payload.baseHash !== docHash(current)) {
      return send(res, 409, {
        error: 'this file changed on disk since you opened it',
        hint: 'reload the document, reapply your edit, and save again',
        currentHash: docHash(current),
      });
    }

    const managed = isManaged(root, target);
    if (managed && payload.acknowledgeManaged !== true) {
      return send(res, 409, {
        error: 'that file is managed by Plumbline',
        hint: 'plumb upgrade will overwrite it. Put lasting changes in .plumbline/project/ instead, or confirm to edit anyway.',
        managed: true,
      });
    }

    fsWriteFileSync(target, payload.markdown);
    return send(res, 200, {
      saved: true,
      project: root,
      path: payload.path,
      hash: docHash(payload.markdown),
      managed,
    });
  });
}

/** The file a promoted lesson lands in. Owned by the project, never by upgrade. */
const LESSONS_FILE = '50-lessons.md';

/**
 * Move one recorded lesson into the project's own rule layer.
 *
 * A run proposes; the owner promotes. That two-step is deliberate: an agent
 * that appends to its own rules accumulates noise, and one wrong lesson becomes
 * permanent policy every future session obeys. Nothing here can be triggered by
 * an agent — it is a same-origin POST from a page the owner is looking at.
 */
function promoteLesson(req, res, paths, scope) {
  const port = Number(req.headers.host?.split(':').pop());
  if (!sameOrigin(req, port)) return send(res, 403, { error: 'cross-origin writes are refused' });

  return readBody(req, res, (payload) => {
    const root = resolveProject(payload.project, paths, scope);
    if (!root) return send(res, 403, { error: 'unknown project' });
    const runId = String(payload.runId ?? '');
    // The run id indexes a directory, so it is checked rather than trusted.
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(runId)) return send(res, 400, { error: 'bad run id' });
    const index = Number(payload.index);
    if (!Number.isInteger(index) || index < 0) return send(res, 400, { error: 'bad lesson index' });

    const target = projectPaths(root);
    const dir = join(target.runs, runId);
    if (!existsSync(dir)) return send(res, 404, { error: 'no such run' });

    const lesson = readLessons(dir)[index];
    if (!lesson) return send(res, 404, { error: 'no such lesson' });
    if (lesson.promoted) return send(res, 409, { error: 'already promoted' });

    const file = join(target.project, LESSONS_FILE);
    if (!existsSync(file)) {
      fsWriteFileSync(
        file,
        [
          '# Lessons this project has learned',
          '',
          'Yours. Plumbline never edits this file — runs propose lessons and you',
          'promote them here from the dashboard. Edit or delete anything freely.',
          '',
        ].join('\n'),
      );
    }
    const entry = ['', `## ${lesson.text}`, ''];
    if (lesson.why) entry.push(`**Why:** ${lesson.why}`, '');
    entry.push(`*Learned in ${runId}, ${lesson.ts}.*`, '');
    appendFileSync(file, entry.join('\n'));
    markLessonPromoted(dir, index);
    return send(res, 200, { promoted: true, path: `${HOME_DIR}/project/${LESSONS_FILE}` });
  });
}

function sendDiff(res, paths, project, runId, file, scope) {
  const root = resolveProject(project, paths, scope);
  if (!root) return send(res, 403, { error: 'unknown project' });
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(runId ?? ''))) return send(res, 400, { error: 'bad run id' });
  let run;
  try {
    run = findRun(projectPaths(root), runId);
  } catch {
    return send(res, 404, { error: 'no such run' });
  }

  (async () => {
    if (!file) return send(res, 200, await runDiff(root, run));
    const patch = await runPatch(root, run, file);
    return patch
      ? send(res, 200, patch)
      : send(res, 404, { error: 'that file is not part of this run\'s diff' });
  })().catch((error) => send(res, 500, { error: `could not read run diff: ${error.message}` }));
}

function sendSummary(res, paths, project, runId, since, scope) {
  const root = resolveProject(project, paths, scope);
  if (!root) return send(res, 403, { error: 'unknown project' });
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(runId ?? ''))) return send(res, 400, { error: 'bad run id' });
  const target = projectPaths(root);
  try {
    findRun(target, runId);
  } catch {
    return send(res, 404, { error: 'no such run' });
  }
  buildSessionSummary(target, runId, { since: since ?? '' })
    .then((summary) => send(res, 200, summary))
    .catch((error) => {
      const status = /since must be a timestamp/.test(error.message) ? 400 : 500;
      send(res, status, { error: error.message });
    });
}

function sendFinding(res, paths, project, runId, name, scope) {
  const root = resolveProject(project, paths, scope);
  if (!root) return send(res, 403, { error: 'unknown project' });
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(String(runId ?? ''))) return send(res, 400, { error: 'bad run id' });
  let run;
  try {
    run = findRun(projectPaths(root), runId);
  } catch {
    return send(res, 404, { error: 'no such run' });
  }
  const finding = run.findings.find((entry) => entry.name === name);
  if (!finding) return send(res, 404, { error: 'no such finding in this run' });
  let markdown;
  try {
    const findingsDir = join(run.dir, 'findings');
    const inspected = inspectSafePath(run.dir, join(findingsDir, finding.name), { final: 'file' });
    markdown = readBoundFile(run.dir, inspected, { encoding: 'utf8' }).replace(
      /^<!-- plumbline:finding \{[^\r\n]*\} -->\r?\n/,
      '',
    );
  } catch {
    return send(res, 404, { error: 'finding is not a safe regular file' });
  }
  return send(res, 200, { name: finding.name, role: finding.role, unit: finding.unit, markdown });
}

function openStream(res, clients) {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  });
  res.write('retry: 3000\n\n');
  clients.add(res);
  const keepAlive = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(keepAlive);
    }
  }, 25_000);
  res.on('close', () => {
    clearInterval(keepAlive);
    clients.delete(res);
  });
}

function send(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(payload);
}

function debounce(fn, ms) {
  let timer = null;
  return (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
