import { createHash } from 'node:crypto';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { templatePaths } from './paths.mjs';
import { listMarkdown, readTemplate } from './rules.mjs';
import { safeAtomicWrite, safeEnsureDirectory, safeReadFile } from './safe-fs.mjs';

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
  for (const target of viewTargets(root, config)) {
    safeEnsureDirectory(root, join(root, ...target.split('/')));
    const viewFile = join(root, ...target.split('/'), `${name}.md`);
    if (existsSync(viewFile)) {
      // Never overwrite something already sitting at that path — it is either
      // the owner's or another tool's, and either way it is not ours to take.
      actions.push({ item: `${target}/${name}.md`, action: 'refused (a file is already there — kept yours)' });
      continue;
    }
    safeAtomicWrite(root, viewFile, viewText(runId, name, body));
    actions.push({ item: `${target}/${name}.md`, action: 'created (generated view, retires with the run)' });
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
