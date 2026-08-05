import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { templatePaths } from './paths.mjs';
import { guardedWrite } from './protected.mjs';
import { safeEnsureDirectory } from './safe-fs.mjs';

/**
 * Read a template with normalised line endings.
 *
 * Git checks these files out with CRLF on Windows, which silently broke the
 * Gemini frontmatter stripper — its users would have got raw `---` markers
 * embedded in the prompt. Generated output should not depend on the checkout's
 * line-ending policy, so every template is read as LF.
 */
export function readTemplate(file) {
  return readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
}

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
    files.set(name, readTemplate(join(dir, name)));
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
  safeEnsureDirectory(paths.root, paths.core);
  const written = [];
  for (const [name, body] of readTemplateSet('core')) {
    const target = join(paths.core, name);
    const next = body;
    const previous = existsSync(target) ? readTemplate(target) : null;
    if (previous !== next) {
      guardedWrite(paths.root, target, next);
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
  guardedWrite(paths.root, paths.workflow, readTemplate(templatePaths.workflow));
  return { written, removed };
}

export function installProject(paths) {
  safeEnsureDirectory(paths.root, paths.project);
  const created = [];
  for (const [name, body] of readTemplateSet('project')) {
    const target = join(paths.project, name);
    if (existsSync(target)) continue;
    guardedWrite(paths.root, target, body);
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

/**
 * The one-line `> **Obligation:** …` header a rule file opens with. The digest
 * carries these lines so an agent can see what each file obliges before its
 * domain comes up — and so a file that was never opened is a visible omission.
 */
export function ruleObligation(dir, name) {
  let text;
  try {
    text = readFileSync(join(dir, name), 'utf8');
  } catch {
    return null;
  }
  const match = text.match(/^> \*\*Obligation:\*\*([^]*?)(?:\n\n|\n(?!>))/m);
  if (!match) return null;
  return match[1]
    .split('\n')
    .map((line) => line.replace(/^>\s?/, '').trim())
    .join(' ')
    .trim();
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
    if (sha256(readTemplate(target)) !== sha256(body)) {
      drift.push({ name, kind: 'modified' });
    }
  }
  for (const name of listMarkdown(paths.core)) {
    if (!shipped.has(name)) drift.push({ name, kind: 'retired' });
  }
  return drift;
}

/**
 * Slash commands, so the workflow is reachable from inside the agent tool.
 *
 * Governance that requires remembering CLI syntax gets used less than
 * governance that is one keystroke away. These are managed files: `upgrade`
 * replaces them, and they live in each tool's own command directory rather
 * than a shared one, because each tool only reads its own.
 */
export function installCommands(root, config) {
  const shipped = new Map();
  for (const name of listMarkdown(templatePaths.commands)) {
    shipped.set(name, readTemplate(join(templatePaths.commands, name)));
  }
  if (shipped.size === 0) return [];

  const actions = [];
  const writeSet = (dir, transform, label) => {
    safeEnsureDirectory(root, dir);
    let written = 0;
    for (const [name, body] of shipped) {
      const { filename, content } = transform(name, body);
      const file = join(dir, filename);
      const current = existsSync(file) ? readTemplate(file) : null;
      if (current !== content) {
        guardedWrite(root, file, content);
        written += 1;
      }
    }
    actions.push({
      item: `${label} (${shipped.size} commands)`,
      action: written === 0 ? 'unchanged' : 'wired',
    });
  };

  const asIs = (name, body) => ({ filename: name, content: body });

  // Tool-neutral copy. Anything that has no command system — Kimi, Codex in
  // some versions, whatever ships next — can still be pointed at these files,
  // and AGENTS.md names them. This is the fallback that makes the feature
  // portable rather than Claude-specific.
  writeSet(join(root, '.plumbline', 'commands'), asIs, '.plumbline/commands/');

  if (config.tools.claude) {
    writeSet(join(root, '.claude', 'commands'), asIs, '.claude/commands/');
  }
  if (config.tools.cursor) {
    // Cursor reads .cursor/commands in recent versions; older ones ignore the
    // directory, which costs nothing.
    writeSet(join(root, '.cursor', 'commands'), asIs, '.cursor/commands/');
  }
  if (config.tools.codex) {
    // Codex reads prompt files as custom slash commands. Project-level support
    // varies by version, so this is written hopefully and documented as such.
    writeSet(join(root, '.codex', 'prompts'), asIs, '.codex/prompts/');
  }
  if (config.tools.gemini) {
    // Gemini CLI custom commands are TOML with a `prompt` field, so the
    // markdown body is carried across rather than the file copied.
    writeSet(
      join(root, '.gemini', 'commands'),
      (name, body) => {
        const slug = name.replace(/\.md$/, '');
        const description = (/^description:\s*(.*)$/m.exec(body)?.[1] ?? `Plumbline ${slug}`).trim();
        const prompt = body.replace(/^---\n[\s\S]*?\n---\n/, '').trim();
        return {
          filename: `${slug}.toml`,
          content: `description = ${JSON.stringify(description)}\nprompt = """\n${prompt}\n"""\n`,
        };
      },
      '.gemini/commands/',
    );
  }
  return actions;
}

export function commandNames() {
  return listMarkdown(templatePaths.commands).map((name) => `/${name.replace(/\.md$/, '')}`);
}

/**
 * Built-in subagents, written where each tool actually looks.
 *
 * Every shipped role is a check or a piece of research — reviewer, security
 * reviewer, verifier, explorer, planner, debugger — and none of them is an
 * author. That is what makes them safe to enable by default: the one property
 * justifying an independent reviewer is that it did not write the code, so
 * handing it write tools would erase the reason it exists.
 *
 * Only project-level directories are written. A tool's user-level agents belong
 * to the owner and an upgrade must never reach them.
 */
export function installAgents(root, config) {
  const shipped = new Map();
  const spawnable = new Map();
  for (const name of listMarkdown(templatePaths.agents)) {
    const body = readTemplate(join(templatePaths.agents, name));
    shipped.set(name, body);
    // `surface: neutral` means "a role to adopt, never a worker to spawn".
    // The orchestrator is the only one so far, and the distinction is
    // structural rather than stylistic: it is the accountable parent of a run,
    // so spawning one *underneath* the accountable parent creates a second
    // orchestrator at depth three — the exact shape 30-orchestration.md
    // forbids. Keeping it out of the subagent directories means a tool cannot
    // offer it as a delegation target in the first place.
    if (!/^surface:\s*neutral\s*$/m.test(body)) spawnable.set(name, body);
  }
  if (shipped.size === 0) return [];

  const actions = [];
  const writeSet = (dir, set, transform, label) => {
    safeEnsureDirectory(root, dir);
    let written = 0;
    for (const [name, body] of set) {
      const { filename, content } = transform(name, body);
      const file = join(dir, filename);
      const current = existsSync(file) ? readTemplate(file) : null;
      if (current !== content) {
        guardedWrite(root, file, content);
        written += 1;
      }
    }
    actions.push({ item: `${label} (${set.size} agents)`, action: written === 0 ? 'unchanged' : 'wired' });
  };

  // A role declares a tier — "this is a file sweep", "this is a design
  // decision" — never a model name, because model identifiers churn and a stale
  // one does not degrade: the agent fails to start. The owner maps tiers to
  // real identifiers in `models`, and a tier left blank stays blank, which
  // every tool reads as "inherit the session's model".
  const modelFor = (body) => {
    const tier = /^tier:\s*(\S+)\s*$/m.exec(body)?.[1];
    return tier ? String(config.models?.[tier] ?? '').trim() : '';
  };
  // `tier:` is Plumbline's own field; no tool understands it, so it is replaced
  // by that tool's own `model:` rather than shipped beside it.
  const withModel = (body) => {
    const model = modelFor(body);
    return body.replace(/^tier:.*\n/m, model ? `model: ${model}\n` : '');
  };

  const asIs = (name, body) => ({ filename: name, content: withModel(body) });

  // Tool-neutral copy, named in AGENTS.md, so a tool with no subagent concept
  // (Kimi today) can still be told to read the file and adopt the role inline.
  // This one gets every role, including the neutral ones, and keeps `tier:` —
  // an agent adopting the role inline can read the mapping itself.
  writeSet(join(root, '.plumbline', 'agents'), shipped, (name, body) => ({ filename: name, content: body }), '.plumbline/agents/');

  // Claude and Gemini read markdown with YAML frontmatter and honour a `tools`
  // allowlist, so the canonical file is written verbatim. Fields beyond
  // name/description/tools are deliberately omitted: they are not
  // interchangeable between these tools.
  if (config.tools.claude) writeSet(join(root, '.claude', 'agents'), spawnable, asIs, '.claude/agents/');
  if (config.tools.gemini) writeSet(join(root, '.gemini', 'agents'), spawnable, asIs, '.gemini/agents/');

  // Cursor takes the same markdown but a different schema: there is no `tools`
  // field at all — a subagent inherits every tool the parent has — and writes
  // are restricted by `readonly: true` instead. Shipping the canonical file
  // verbatim was a real safety hole rather than a cosmetic mismatch: Cursor
  // ignored the allowlist, so every role documented as read-only could in fact
  // edit the repository. The allowlist is translated to the field Cursor
  // actually enforces.
  if (config.tools.cursor) {
    writeSet(
      join(root, '.cursor', 'agents'),
      spawnable,
      (name, body) => ({
        filename: name,
        content: withModel(body).replace(/^tools:.*$/m, (line) =>
          `${line}\nreadonly: ${/\b(Edit|Write)\b/.test(line) ? 'false' : 'true'}`,
        ),
      }),
      '.cursor/agents/',
    );
  }

  // Codex uses TOML with the prompt in developer_instructions rather than a
  // markdown body, so this one is transformed.
  if (config.tools.codex) {
    writeSet(
      join(root, '.codex', 'agents'),
      spawnable,
      (name, body) => {
        const slug = name.replace(/\.md$/, '');
        const description = (/^description:\s*(.*)$/m.exec(body)?.[1] ?? `Plumbline ${slug}`).trim();
        const instructions = body.replace(/^---\n[\s\S]*?\n---\n/, '').trim();
        const model = modelFor(body);
        return {
          filename: `${slug}.toml`,
          content:
            `name = ${JSON.stringify(slug)}\n` +
            `description = ${JSON.stringify(description)}\n` +
            (model ? `model = ${JSON.stringify(model)}\n` : '') +
            `developer_instructions = """\n${instructions}\n"""\n`,
        };
      },
      '.codex/agents/',
    );
  }
  return actions;
}

/**
 * The shipped agent roles, parsed from their own definitions.
 *
 * Reading the frontmatter rather than keeping a second list means the catalog
 * cannot drift from the files that are actually installed.
 */
export function agentCatalog() {
  return listMarkdown(templatePaths.agents).map((name) => {
    const body = readTemplate(join(templatePaths.agents, name));
    const field = (key) => (new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(body)?.[1] ?? '').trim();
    const tools = field('tools');
    return {
      name: name.replace(/\.md$/, ''),
      description: field('description'),
      tools: tools ? tools.split(',').map((tool) => tool.trim()).filter(Boolean) : [],
      writes: /\b(Edit|Write)\b/.test(tools),
      // A neutral role is adopted by the session that is already running it;
      // it is never installed as something a tool can spawn.
      spawnable: !/^surface:\s*neutral\s*$/m.test(body),
      tier: field('tier') || null,
    };
  });
}

export function agentNames() {
  return listMarkdown(templatePaths.agents).map((name) => name.replace(/\.md$/, ''));
}

/** Every template destination selected by config, for install preflight. */
export function installOutputPaths(root, config) {
  const files = [
    ...listMarkdown(templatePaths.core).map((name) => join(root, '.plumbline', 'core', name)),
    ...listMarkdown(templatePaths.project).map((name) => join(root, '.plumbline', 'project', name)),
    join(root, '.plumbline', 'WORKFLOW.md'),
  ];
  const commands = listMarkdown(templatePaths.commands);
  const commandTargets = [
    ['.plumbline/commands', true, (name) => name],
    ['.claude/commands', config.tools.claude, (name) => name],
    ['.cursor/commands', config.tools.cursor, (name) => name],
    ['.codex/prompts', config.tools.codex, (name) => name],
    ['.gemini/commands', config.tools.gemini, (name) => name.replace(/\.md$/, '.toml')],
  ];
  for (const [directory, enabled, nameOf] of commandTargets) {
    if (enabled) for (const name of commands) files.push(join(root, directory, nameOf(name)));
  }
  const agents = listMarkdown(templatePaths.agents);
  const spawnable = agents.filter((name) => !/^surface:\s*neutral\s*$/m.test(readTemplate(join(templatePaths.agents, name))));
  for (const name of agents) files.push(join(root, '.plumbline', 'agents', name));
  for (const [directory, enabled, extension] of [
    ['.claude/agents', config.tools.claude, '.md'],
    ['.gemini/agents', config.tools.gemini, '.md'],
    ['.cursor/agents', config.tools.cursor, '.md'],
    ['.codex/agents', config.tools.codex, '.toml'],
  ]) {
    if (!enabled) continue;
    for (const name of spawnable) files.push(join(root, directory, name.replace(/\.md$/, extension)));
  }
  return files;
}
