import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { templatePaths } from './paths.mjs';
import { listMarkdown, readTemplate } from './rules.mjs';
import { safeAtomicWrite, safeEnsureDirectory, safeReadFile } from './safe-fs.mjs';
import { appendLocalExcludes, gitTrackingState, planLocalExcludes, privateLayout } from './private-state.mjs';

/**
 * A specialist that exists for one assignment and dies with it.
 *
 * D13 gives the orchestrator four catalog classes. Three of them are static —
 * what the host exposes, what Plumbline ships, what the owner wrote. The
 * fourth is the interesting one: when nothing in the catalog fits, the
 * orchestrator may write a role for this run only.
 *
 * That power needs two constraints or it becomes a way for an agent to grant
 * itself permanent authority.
 *
 * **It has to justify itself first.** A run-scoped specialist is only
 * legitimate when the existing roles genuinely lack something, so the evidence
 * for that gap is required *before* the definition is written, and it is stored
 * beside the definition as part of the run's record. An orchestrator that
 * cannot say what was missing does not get a new agent.
 *
 * **It cannot outlive the run.** The canonical definition stays in the run
 * directory as evidence. The copy the host reads is a generated view, and when
 * the run closes that view is removed — but only if it is still byte-for-byte
 * what Plumbline wrote. Anything else is somebody's edit, and deleting it would
 * destroy work Plumbline did not create.
 */

const NAME = /^[a-z][a-z0-9-]{1,39}$/;

export function runAgentDir(runDir) {
  return join(runDir, 'agents');
}

/** Every role name already claimed by a class that outranks a run specialist. */
export function catalogNames(root) {
  const names = new Set(listMarkdown(templatePaths.agents).map((file) => file.replace(/\.md$/, '')));
  const ownerDir = join(root, '.plumbline', 'agents');
  if (existsSync(ownerDir)) {
    for (const file of listMarkdown(ownerDir)) names.add(file.replace(/\.md$/, ''));
  }
  return names;
}

/**
 * The provenance line every generated view carries.
 *
 * It is what makes safe retirement possible: at close, a view whose marker and
 * digest still match what was written is Plumbline's to remove, and anything
 * else is preserved and reported. The digest covers the body rather than the
 * whole file so the marker itself does not have to be excluded from its own
 * hash.
 */
export const VIEW_MARKER = '<!-- plumbline:run-agent';

function viewText(runId, name, body) {
  const digest = createHash('sha256').update(body).digest('hex').slice(0, 16);
  return `${VIEW_MARKER} ${runId} ${name} ${digest} -->\n${body}`;
}

function readView(root, file) {
  const text = safeReadFile(root, file, { encoding: 'utf8', missingValue: null });
  if (text === null) return null;
  const match = /^<!-- plumbline:run-agent (\S+) (\S+) ([0-9a-f]{16}) -->\n([\s\S]*)$/.exec(text);
  if (!match) return { foreign: true };
  const [, runId, name, digest, body] = match;
  const actual = createHash('sha256').update(body).digest('hex').slice(0, 16);
  return { runId, name, digest, body, intact: actual === digest };
}

/**
 * Write a run-scoped specialist: canonical definition in the run, generated
 * views wherever the host will read them.
 *
 * `why` is not documentation. It is the evidence that the catalog was
 * insufficient, and refusing to proceed without it is what stops "create a
 * specialist" from becoming the default answer to every unit.
 */
export function createRunAgent(root, runDir, runId, { name, why, description, tools, model, config }) {
  if (!NAME.test(String(name ?? ''))) {
    throw new Error('agent name must be lowercase kebab-case, 2-40 characters, e.g. schema-migrator');
  }
  if (!String(why ?? '').trim()) {
    throw new Error(
      'a run-scoped specialist needs --why: the evidence that no host, built-in, or owner agent fits. '
      + 'Without it the catalog was never actually consulted.',
    );
  }
  if (catalogNames(root).has(name)) {
    throw new Error(
      `${name} already exists as a built-in or owner role; use it, or pick another name. `
      + 'A run specialist never shadows a role that outlives the run.',
    );
  }
  const dir = runAgentDir(runDir);
  safeEnsureDirectory(runDir, dir);
  const file = join(dir, `${name}.md`);
  if (existsSync(file)) throw new Error(`${name} already exists in this run`);

  const body = [
    '---',
    `name: ${name}`,
    `description: ${String(description ?? why).trim().replace(/\s+/g, ' ')}`,
    ...(tools ? [`tools: ${tools}`] : []),
    ...(model ? [`model: ${model}`] : []),
    '---',
    '',
    `# ${name}`,
    '',
    '> Run-scoped specialist. Created for one assignment and retired with it.',
    `> Run: ${runId}. This definition is evidence, not policy: it cannot change`,
    '> the rule surface, grant authority, or persist itself into the project.',
    '',
    '## Why this role exists',
    '',
    String(why).trim(),
    '',
    '## Boundaries',
    '',
    '- Reports to the orchestrator that created it, and to nothing else.',
    '- Writes its findings to the run before it returns.',
    '- Cannot spawn another agent, widen its own authority, or edit governance.',
    '- Retires when the run closes. Promotion into `.plumbline/agents/` is the',
    "  owner's explicit action, never this agent's.",
    '',
  ].join('\n');
  safeAtomicWrite(runDir, file, body);

  const actions = [{ item: `${runId}/agents/${name}.md`, action: 'created (canonical, evidence)' }];
  // Every host path is built from the canonical project root. `root` may be a
  // symlinked ancestor — /var against /private/var on macOS is the everyday
  // case — and git tracking answers "unknown" for a path it cannot place
  // inside the worktree, which would silently skip the refusal below.
  const projectRoot = privateLayout(root).projectRoot;
  for (const target of viewTargets(root, config)) {
    const relative = `${target}/${name}.md`;
    const viewFile = join(projectRoot, ...target.split('/'), `${name}.md`);
    if (existsSync(viewFile)) {
      // Never overwrite something already sitting at that path — it is either
      // the owner's or another tool's, and either way it is not ours to take.
      actions.push({ item: relative, action: 'refused (a file is already there — kept yours)' });
      continue;
    }
    // These directories are legitimately tracked — the built-in roles live
    // there as project configuration. A run specialist is the opposite: it
    // exists for one assignment and is deleted at close, so committing one
    // would put a dead role in everyone's checkout and make its retirement
    // show up as an unexplained deletion in somebody's diff. The exclude is
    // established BEFORE the file exists, because the next `git add -A` is
    // all it takes.
    if (gitTrackingState(projectRoot, viewFile).state === 'tracked') {
      actions.push({ item: relative, action: 'refused (that path is tracked in git; a run view must stay local)' });
      continue;
    }
    const excludes = planLocalExcludes(projectRoot, [relative]);
    if (excludes.layout.excludePath && excludes.changed) {
      appendLocalExcludes(excludes);
      if (planLocalExcludes(projectRoot, [relative]).changed) {
        actions.push({ item: relative, action: 'refused (could not establish the local git exclude)' });
        continue;
      }
    }
    safeEnsureDirectory(projectRoot, join(projectRoot, ...target.split('/')));
    safeAtomicWrite(projectRoot, viewFile, viewText(runId, name, body));
    actions.push({ item: relative, action: 'created (generated view, local only, retires with the run)' });
  }
  return { name, file, body, actions };
}

function viewTargets(root, config) {
  const targets = [];
  if (config?.tools?.claude) targets.push('.claude/agents');
  if (config?.tools?.cursor) targets.push('.cursor/agents');
  return targets;
}

export function listRunAgents(runDir) {
  const dir = runAgentDir(runDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => entry.name.replace(/\.md$/, ''))
    .sort();
}

/**
 * Retire the generated views for a run.
 *
 * The whole safety of this sits in one rule: remove only what is provably
 * still ours. A view someone edited, or a file that was never ours in the
 * first place, is left exactly where it is and reported — because the
 * alternative is an automated process deleting an owner's work on the strength
 * of a filename.
 */
export function retireRunAgents(root, runDir, runId, config) {
  const results = [];
  for (const name of listRunAgents(runDir)) {
    const canonical = safeReadFile(runDir, join(runAgentDir(runDir), `${name}.md`), { encoding: 'utf8', missingValue: '' });
    for (const target of viewTargets(root, config)) {
      const file = join(root, ...target.split('/'), `${name}.md`);
      const view = readView(root, file);
      if (view === null) {
        results.push({ name, path: `${target}/${name}.md`, outcome: 'already gone' });
        continue;
      }
      if (view.foreign || !view.intact || view.runId !== runId || view.body !== canonical) {
        results.push({
          name,
          path: `${target}/${name}.md`,
          outcome: 'kept',
          why: view.foreign
            ? 'no Plumbline provenance — this file is not ours'
            : view.runId !== runId
              ? `belongs to run ${view.runId}`
              : 'changed since Plumbline wrote it',
        });
        continue;
      }
      rmSync(file);
      results.push({ name, path: `${target}/${name}.md`, outcome: 'retired' });
    }
  }
  return results;
}

/**
 * Where each tool keeps agent definitions, and who owns the ones found there.
 *
 * D13 insists that definition origin and execution host are separate facts. A
 * personal agent Codex exposes is user-owned and Codex-executed; a project file
 * Cursor reads is project-owned and Cursor-executed. Collapsing the two into
 * "a Cursor agent" loses exactly the fact an owner needs when deciding whether
 * something is theirs.
 */
const HOST_SOURCES = [
  { host: 'claude', scope: 'project', dir: ['.claude', 'agents'], ext: '.md' },
  { host: 'cursor', scope: 'project', dir: ['.cursor', 'agents'], ext: '.md' },
  { host: 'codex', scope: 'project', dir: ['.codex', 'agents'], ext: '.toml' },
  { host: 'gemini', scope: 'project', dir: ['.gemini', 'agents'], ext: '.md' },
];

function trySafeRead(root, path) {
  try {
    return safeReadFile(root, path, { encoding: 'utf8', missingValue: null });
  } catch {
    return null;
  }
}

function isSafeRegularDir(root, segments) {
  let cursor = root;
  for (const segment of segments) {
    cursor = join(cursor, segment);
    try {
      const stat = lstatSync(cursor);
      if (stat.isSymbolicLink() || !stat.isDirectory()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function recordedCopies(root) {
  const file = join(root, '.plumbline', 'copies.json');
  const raw = trySafeRead(root, file);
  if (!raw) return new Map();
  try {
    const parsed = JSON.parse(raw);
    if (parsed?.files && typeof parsed.files === 'object') {
      return new Map(Object.entries(parsed.files).filter(([, hash]) => typeof hash === 'string'));
    }
  } catch {
    return new Map();
  }
  return new Map();
}

function bodyHash(text) {
  return createHash('sha256').update(String(text).replace(/\r\n/g, '\n')).digest('hex');
}

function listHostAgentFiles(dir, ext) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(ext))
    .map((entry) => entry.name)
    .sort();
}

/**
 * Read what the hosts already expose, without touching any of it.
 *
 * Discovery is strictly read-only. A definition somebody else owns is data:
 * Plumbline reports that it exists, says who owns it, and never normalises,
 * rewrites, or "fixes" it. The one thing it does interpret is its own
 * provenance marker and recorded copy manifest, so a view Plumbline generated
 * is reported as Plumbline's rather than counted twice as something the host
 * happened to have.
 */
export function discoverHostAgents(root, config, plumblineBodies = new Set()) {
  const found = [];
  const copies = recordedCopies(root);
  for (const source of HOST_SOURCES) {
    if (config?.tools && config.tools[source.host] === false) continue;
    if (!isSafeRegularDir(root, source.dir)) continue;
    const dir = join(root, ...source.dir);
    for (const file of listHostAgentFiles(dir, source.ext)) {
      const name = file.slice(0, -source.ext.length);
      const path = join(dir, file);
      const rel = `${source.dir.join('/')}/${file}`;
      const body = trySafeRead(root, path);
      if (body === null) continue;
      const view = source.ext === '.md' ? readView(root, path) : null;
      // Ways a file in a host directory is Plumbline's rather than the host's:
      // it carries a run-agent provenance marker, its sha256 matches
      // `.plumbline/copies.json`, or its body matches a shipped/neutral copy.
      const recordedHash = copies.get(rel);
      const ours = Boolean(
        (view && !view.foreign)
        || (recordedHash && recordedHash === bodyHash(body))
        || plumblineBodies.has(body.trim()),
      );
      found.push({
        name,
        host: source.host,
        scope: source.scope,
        path: rel,
        origin: ours ? 'plumbline' : source.scope,
        generated: ours,
        runId: view && !view.foreign ? view.runId : null,
      });
    }
  }
  return found;
}

/**
 * The whole catalog, in the four classes D13 names, with a per-name winner.
 *
 * Precedence is stated rather than emergent: an owner file beats a shipped
 * role of the same name, and a run specialist can never take a name either of
 * them holds — `createRunAgent` refuses that at the write. Reporting the losers
 * alongside the winner is the point, because a silently shadowed role is the
 * failure mode an owner cannot see.
 */
export function agentCatalog(root, config, runDir = null) {
  const entries = [];
  const plumblineBodies = new Set();
  const shippedBodies = new Map();
  for (const file of listMarkdown(templatePaths.agents)) {
    const shipped = readTemplate(join(templatePaths.agents, file));
    shippedBodies.set(file, shipped);
    plumblineBodies.add(shipped.trim());
    entries.push({ name: file.replace(/\.md$/, ''), class: 'built-in', origin: 'plumbline', path: `(shipped) ${file}` });
  }
  // `.plumbline/agents/` holds two different things: the local copies install
  // writes for every shipped role, and whatever the owner added. Only the
  // second is owner-authored, and telling them apart is byte comparison against
  // the template — calling an install artefact "yours" would report the entire
  // built-in bench as the owner's work and shadow itself.
  const ownerDir = join(root, '.plumbline', 'agents');
  if (isSafeRegularDir(root, ['.plumbline', 'agents'])) {
    for (const file of listHostAgentFiles(ownerDir, '.md')) {
      const name = file.replace(/\.md$/, '');
      const local = trySafeRead(root, join(ownerDir, file));
      if (local === null) continue;
      const shipped = shippedBodies.get(file);
      plumblineBodies.add(local.trim());
      if (shipped !== undefined && shipped === local) continue;
      entries.push({
        name,
        class: 'owner-authored',
        origin: 'owner',
        path: `.plumbline/agents/${file}`,
        shadows: shipped !== undefined ? name : null,
      });
    }
  }
  if (runDir) {
    for (const name of listRunAgents(runDir)) {
      plumblineBodies.add(
        safeReadFile(runDir, join(runAgentDir(runDir), `${name}.md`), { encoding: 'utf8', missingValue: '' }).trim(),
      );
      entries.push({ name, class: 'run-scoped', origin: 'orchestrator', path: `${runDir}/agents/${name}.md` });
    }
  }
  for (const hostAgent of discoverHostAgents(root, config, plumblineBodies)) {
    entries.push({
      name: hostAgent.name,
      class: 'host-available',
      origin: hostAgent.origin,
      host: hostAgent.host,
      path: hostAgent.path,
      generated: hostAgent.origin === 'plumbline',
      runId: hostAgent.runId,
    });
  }
  const RANK = { 'owner-authored': 0, 'run-scoped': 1, 'built-in': 2, 'host-available': 3 };
  const byName = new Map();
  for (const entry of entries) {
    const held = byName.get(entry.name);
    if (!held || RANK[entry.class] < RANK[held.class]) byName.set(entry.name, entry);
  }
  return {
    entries: entries.sort((a, b) => a.name.localeCompare(b.name) || RANK[a.class] - RANK[b.class]),
    selected: [...byName.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * What each host cannot honour from a canonical role definition.
 *
 * D13 is explicit that an unsupported field becomes "a visible capability gap,
 * not an optimistic compatibility claim". Plumbline already drops and
 * translates fields correctly when it renders a role — Cursor has no `tools`
 * at all, Codex's TOML carries neither `tools` nor `memory`, only Claude
 * honours persistent memory — but it did all of that silently. An owner
 * reading a role that says `tools: Read, Grep` had no way to learn that in
 * Cursor the agent inherits every tool the parent holds.
 *
 * Silent correctness is still a compatibility claim: it reads as "this role
 * works everywhere".
 */
const RENDER_GAPS = {
  claude: [],
  gemini: [
    { field: 'memory', effect: 'dropped', why: 'Gemini documents no persistent per-agent memory' },
  ],
  cursor: [
    { field: 'memory', effect: 'dropped', why: 'Cursor removed agent memories; nothing persists between sessions' },
    {
      field: 'tools',
      effect: 'translated',
      why: 'Cursor has no per-agent tool allowlist — a subagent inherits the parent\'s tools — so the allowlist becomes readonly: true/false, which is the boundary Cursor actually enforces',
    },
  ],
  codex: [
    { field: 'memory', effect: 'dropped', why: 'not part of the Codex agent schema' },
    {
      field: 'tools',
      effect: 'dropped',
      why: 'the Codex agent schema carries name, description, model, and instructions only — a tool allowlist in the prompt is guidance, never enforcement',
    },
  ],
};

/**
 * The gaps that actually matter here: a field this project's roles declare and
 * an enabled host cannot enforce.
 *
 * Reporting a gap for a field nobody uses would be noise, so the declared
 * fields are read from the roles as they exist rather than assumed.
 */
export function agentRenderGaps(root, config) {
  const declared = new Set();
  for (const file of listMarkdown(templatePaths.agents)) {
    const body = readTemplate(join(templatePaths.agents, file));
    const front = /^---\n([\s\S]*?)\n---/.exec(body)?.[1] ?? '';
    for (const [, key] of front.matchAll(/^([a-z_]+):/gm)) declared.add(key);
  }
  if (isSafeRegularDir(root, ['.plumbline', 'agents'])) {
    const ownerDir = join(root, '.plumbline', 'agents');
    for (const file of listHostAgentFiles(ownerDir, '.md')) {
      const body = trySafeRead(root, join(ownerDir, file)) ?? '';
      const front = /^---\n([\s\S]*?)\n---/.exec(body)?.[1] ?? '';
      for (const [, key] of front.matchAll(/^([a-z_]+):/gm)) declared.add(key);
    }
  }
  const gaps = [];
  for (const [host, entries] of Object.entries(RENDER_GAPS)) {
    if (!config?.tools?.[host]) continue;
    for (const entry of entries) {
      if (!declared.has(entry.field)) continue;
      gaps.push({ host, ...entry });
    }
  }
  return gaps;
}
