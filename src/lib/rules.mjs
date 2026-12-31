import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HOME_DIR, templatePaths } from './paths.mjs';
import { guardedWrite } from './protected.mjs';
import { safeEnsureDirectory } from './safe-fs.mjs';
import { SHIPPED_COMMANDS, SHIPPED_ROLES } from './shipped-history.mjs';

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
  const line = match[1]
    .split('\n')
    .map((entry) => entry.replace(/^>\s?/, '').trim())
    .join(' ')
    .trim();
  // This text is injected into every session preamble, in the block the model
  // is told is governing. A hand-edited rule file must not be able to smuggle
  // instructions, terminal escapes, or a wall of text through it: bound the
  // length and strip anything that can reposition or hide rendered output.
  // `plumb check` still reports the drift; this keeps the automatic path safe
  // whether or not anyone runs it.
  return line.replace(OBLIGATION_INERT, '').slice(0, OBLIGATION_MAX).trim();
}

/** Control and bidirectional characters, as in agent-stream's inertText. */
const OBLIGATION_INERT = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu;
const OBLIGATION_MAX = 200;

/**
 * The obligation a managed core file is *supposed* to state, read from the
 * shipped template rather than from the installed copy. This is what the
 * digest carries, so an edit to `core/` cannot rewrite the sentence every
 * session is handed — the edit shows up as drift in `plumb check` instead.
 */
export function shippedObligation(name) {
  return ruleObligation(templatePaths.core, name);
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
 * The workflow, as skills.
 *
 * Every supported tool now loads `<skills dir>/<name>/SKILL.md`, and gives it
 * a slash command or a mention of the same name. `.agents/skills/` is the
 * shared directory: Codex, Cursor, Gemini, and Antigravity read it, and any
 * other agent can be pointed at it. Claude Code reads its own, so it gets a
 * copy. That replaces one command directory per tool, one of which (Codex's)
 * was never read at all.
 *
 * These are managed files: `upgrade` replaces them.
 */
const SHARED_SKILLS = '.agents/skills';
const CLAUDE_SKILLS = '.claude/skills';

/** A tool's skills directory that is a link belongs to the owner's layout. */
function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

export function skillDirectories(root, config) {
  const real = (directory) => !isLink(join(root, dirname(directory))) && !isLink(join(root, directory));
  return [SHARED_SKILLS, ...(config.tools.claude ? [CLAUDE_SKILLS] : [])].filter(real);
}

/**
 * Which files outside `.plumbline/` Plumbline wrote, and what it wrote there.
 *
 * A skill or role folder is shared with the owner and with other tools, so a
 * file there may be theirs, even one inside a skill Plumbline copied. A file is
 * replaced only while it still holds exactly what is recorded here. The list is
 * tracked with the project, so a clone knows it too.
 */
const COPIES_FILE = '.plumbline/copies.json';

/** Line endings aside, because git may change those on checkout. */
function fingerprint(content) {
  const text = Buffer.from(content).toString('latin1').replace(/\r\n/g, '\n');
  return createHash('sha256').update(text, 'latin1').digest('hex');
}

function readCopies(root) {
  const file = join(root, ...COPIES_FILE.split('/'));
  if (isLink(file) || !existsSync(file)) return new Map();
  try {
    const { files, copies } = JSON.parse(readTemplate(file));
    if (files && typeof files === 'object') return new Map(Object.entries(files).filter(([, hash]) => typeof hash === 'string'));
    // The first form of this list had names only, and whole folders for skills.
    // That vouches for the one file every skill has, not for its neighbours.
    return new Map((Array.isArray(copies) ? copies : [])
      .filter((path) => typeof path === 'string')
      .map((path) => [path.includes('/skills/') ? `${path}/SKILL.md` : path, null]));
  } catch {
    return new Map();
  }
}

function saveCopies(root, copies) {
  const file = join(root, ...COPIES_FILE.split('/'));
  const files = Object.fromEntries([...copies].filter(([, hash]) => hash).sort(([a], [b]) => (a < b ? -1 : 1)));
  const content = `${JSON.stringify({ note: 'Files Plumbline wrote, with their sha256. It replaces one only while it is unchanged. Anything else is yours.', files }, null, 2)}\n`;
  if (existsSync(file) && readTemplate(file) === content) return;
  guardedWrite(root, file, content);
}

/** Is the file at this path still the one Plumbline wrote? */
function isOurCopy(copies, path, current) {
  if (!copies.has(path)) return false;
  const recorded = copies.get(path);
  return recorded === null || recorded === fingerprint(current);
}

const KEPT = 'kept (yours, or changed by you; delete it and run "plumb upgrade" for the Plumbline copy)';

function workflowSkills() {
  return listMarkdown(templatePaths.commands).map((file) => {
    const name = file.replace(/\.md$/, '');
    const body = readTemplate(join(templatePaths.commands, file))
      .replace(/^---\n/, `---\nname: ${name}\n`)
      // Argument syntax differs per tool. Naming the request works in all of
      // them, and Claude appends the typed arguments when nothing asks for them.
      .replaceAll(/^\$ARGUMENTS$/gm, '(what the owner wrote along with this skill)')
      .replaceAll('$ARGUMENTS', '');
    return { name, body };
  });
}

/** Where earlier versions put the workflow, one copy per tool. */
const RETIRED_COMMAND_DIRS = ['.plumbline/commands', '.claude/commands', '.cursor/commands', '.codex/prompts', '.gemini/commands'];

/**
 * The copies earlier versions made, so the same command is not offered twice.
 * Only a file Plumbline shipped under that name, unchanged, is removed. One the
 * owner edited is reported, and a file under another name is not ours at all.
 *
 * Reads only: the preview and the upgrade both work from this.
 */
export function planRetiredCommands(root) {
  const plan = [];
  for (const directory of RETIRED_COMMAND_DIRS) {
    const dir = join(root, ...directory.split('/'));
    if (!existsSync(dir) || isLink(dir) || isLink(dirname(dir))) continue;
    const remove = [];
    const kept = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile() || !Object.hasOwn(SHIPPED_COMMANDS, entry.name)) continue;
      (SHIPPED_COMMANDS[entry.name].includes(sha256(readTemplate(join(dir, entry.name)))) ? remove : kept).push(entry.name);
    }
    if (remove.length + kept.length > 0) plan.push({ directory, dir, remove, kept });
  }
  return plan;
}

function retireCommands(root) {
  const actions = [];
  for (const { directory, dir, remove, kept } of planRetiredCommands(root)) {
    for (const name of kept) actions.push({ item: `${directory}/${name}`, action: 'kept (you changed it; now a skill)' });
    if (remove.length === 0) continue;
    for (const name of remove) rmSync(join(dir, name));
    if (readdirSync(dir).length === 0) rmdirSync(dir);
    actions.push({ item: `${directory}/ (${remove.length} files, now in ${SHARED_SKILLS}/)`, action: 'removed' });
  }
  return actions;
}

export function installCommands(root, config) {
  const skills = workflowSkills();
  const directories = skillDirectories(root, config);
  if (skills.length === 0 || directories.length === 0) return [];
  const actions = [];
  const copies = readCopies(root);
  for (const directory of directories) {
    let written = 0;
    for (const { name, body } of skills) {
      const dir = join(root, ...directory.split('/'), name);
      const file = join(dir, 'SKILL.md');
      const path = `${directory}/${name}/SKILL.md`;
      const current = existsSync(file) ? readTemplate(file) : null;
      const same = current === body;
      // These six are managed, like the core rules: a copy Plumbline made is
      // restored even when it was edited. Only a stranger's file is left alone.
      if (current !== null && !same && !copies.has(path)) {
        actions.push({ item: `${directory}/${name}/`, action: KEPT });
        continue;
      }
      copies.set(path, fingerprint(body));
      if (same) continue;
      safeEnsureDirectory(root, dir);
      guardedWrite(root, file, body);
      written += 1;
    }
    actions.push({ item: `${directory}/ (${skills.length} workflow skills)`, action: written === 0 ? 'unchanged' : 'wired' });
  }
  saveCopies(root, copies);
  return [...actions, ...retireCommands(root)];
}

export function commandNames() {
  return listMarkdown(templatePaths.commands).map((name) => `/${name.replace(/\.md$/, '')}`);
}

const GEMINI_TOOLS = {
  Read: 'read_file',
  Grep: 'grep_search',
  Glob: 'glob',
  Bash: 'run_shell_command',
  Edit: 'replace',
  Write: 'write_file',
  WebFetch: 'web_fetch',
  WebSearch: 'google_web_search',
};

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
/**
 * An untouched role from an earlier version is not the owner's work, so an
 * upgrade replaces it. Treating it as theirs kept old roles, with the
 * file-editing tools a reviewer must not have.
 */
const ownerWrote = (name, body, shipped) => body !== shipped && !SHIPPED_ROLES['.plumbline/agents/'][name]?.includes(sha256(body));

const MODEL_LINE = /^model(?::| =)[ \t]*"?([^"\n]*)"?[ \t]*\n/m;

/**
 * Did a version without a copies list write this tool copy?
 *
 * The model line came from the owner's config, so it is compared apart: any
 * model Plumbline could have put there is fine, another one is the owner's.
 */
function isShippedCopy(label, filename, current, config) {
  const model = MODEL_LINE.exec(current)?.[1];
  if (model !== undefined && ![...Object.values(DEFAULT_CLAUDE_TIER_MODELS), ...Object.values(config.models ?? {})].includes(model)) return false;
  return Boolean(SHIPPED_ROLES[label]?.[filename]?.includes(sha256(current.replace(MODEL_LINE, ''))));
}

/**
 * Claude Code accepts these aliases natively, so tiers route to real models by
 * default there. Other tools keep the owner's explicit `models` mapping only:
 * a Claude alias written into a Gemini or Cursor agent would not resolve, and
 * a role whose model does not resolve fails to start instead of degrading.
 */
export const DEFAULT_CLAUDE_TIER_MODELS = { cheap: 'haiku', standard: 'sonnet', strong: 'opus' };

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

  // D13: anything the owner dropped into `.plumbline/agents/` joins the
  // workflow — validated only for having frontmatter, fanned out to every
  // enabled tool exactly like a shipped role. Shipped names stay managed;
  // owner files never shadow them here (an upgrade must stay deterministic),
  // and `plumb check` reports a name collision instead of guessing.
  const ownerDir = join(root, '.plumbline', 'agents');
  const ownerDirIsReal = existsSync(ownerDir) && !lstatSync(ownerDir).isSymbolicLink();
  const collisions = [];
  for (const name of ownerDirIsReal ? listMarkdown(ownerDir) : []) {
    const body = readTemplate(join(ownerDir, name));
    if (shipped.has(name)) {
      // An owner file named after a shipped role. Rewriting it would delete
      // their work silently, so the shipped copy is withheld and `plumb check`
      // reports the collision. Their file wins; nothing is destroyed.
      if (ownerWrote(name, body, shipped.get(name))) {
        collisions.push(name);
        shipped.delete(name);
        if (!/^surface:\s*neutral\s*$/m.test(body)) spawnable.set(name, body);
        else spawnable.delete(name);
      }
      continue;
    }
    if (!/^---\n[\s\S]*?\n---\n/.test(body)) continue;
    if (!/^surface:\s*neutral\s*$/m.test(body)) spawnable.set(name, body);
  }

  const actions = [];
  const copies = readCopies(root);
  const writeSet = (dir, set, transform, label) => {
    safeEnsureDirectory(root, dir);
    let written = 0;
    for (const [name, body] of set) {
      const { filename, content } = transform(name, body);
      const file = join(dir, filename);
      const current = existsSync(file) ? readTemplate(file) : null;
      const path = `${label}${filename}`;
      if (label !== '.plumbline/agents/') {
        if (current !== null && current !== content
          && !isOurCopy(copies, path, current) && !isShippedCopy(label, filename, current, config)) {
          actions.push({ item: path, action: KEPT });
          continue;
        }
        copies.set(path, fingerprint(content));
      }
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
  const modelFor = (body, defaults = null) => {
    const tier = /^tier:\s*(\S+)\s*$/m.exec(body)?.[1];
    if (!tier) return '';
    const mapped = String(config.models?.[tier] ?? '').trim();
    if (mapped) return mapped;
    return defaults ? String(defaults[tier] ?? '').trim() : '';
  };
  // `tier:` is Plumbline's own field; no tool understands it, so it is replaced
  // by that tool's own `model:` rather than shipped beside it. An owner's role
  // may use Claude's `memory:`, so it is stripped for the tools without it.
  const withModel = (body, defaults = null) => {
    const model = modelFor(body, defaults);
    return body.replace(/^tier:.*\n/m, model ? `model: ${model}\n` : '');
  };
  const withoutMemory = (body) => body.replace(/^memory:.*\n/m, '');

  // Gemini validates `tools` strictly: a list, of its own tool names. One name
  // it does not know rejects the whole role.
  const forGemini = (name, body) => ({
    filename: name,
    content: withoutMemory(withModel(body)).replace(/^tools:\s*(.*)$/m, (line, list) => {
      const names = list.split(',').map((tool) => GEMINI_TOOLS[tool.trim()]).filter(Boolean);
      return names.length > 0 ? `tools:\n${names.map((tool) => `  - ${tool}`).join('\n')}` : line;
    }),
  });

  // Tool-neutral copy, named in AGENTS.md, so a tool with no subagent concept
  // (Kimi today) can still be told to read the file and adopt the role inline.
  // This one gets every role, including the neutral ones, and keeps `tier:` —
  // an agent adopting the role inline can read the mapping itself.
  writeSet(join(root, '.plumbline', 'agents'), shipped, (name, body) => ({ filename: name, content: body }), '.plumbline/agents/');

  // Claude reads markdown with YAML frontmatter and honours `tools`, `model`
  // (including the native cheap/standard/strong → haiku/sonnet/opus default
  // mapping).
  if (config.tools.claude) {
    writeSet(
      join(root, '.claude', 'agents'),
      spawnable,
      (name, body) => ({ filename: name, content: withModel(body, DEFAULT_CLAUDE_TIER_MODELS) }),
      '.claude/agents/',
    );
  }
  if (config.tools.gemini) writeSet(join(root, '.gemini', 'agents'), spawnable, forGemini, '.gemini/agents/');

  // Cursor takes the same markdown but a different schema: there is no `tools`
  // field at all — a subagent inherits every tool the parent has — and writes
  // are restricted by `readonly: true` instead. Shipping the canonical file
  // verbatim was a real safety hole rather than a cosmetic mismatch: Cursor
  // ignored the allowlist, so every role documented as read-only could in fact
  // edit the repository. The allowlist is translated to the field Cursor
  // actually enforces. `readonly` also refuses shell commands that change
  // files, so the verifier goes without it: its job is running builds.
  if (config.tools.cursor) {
    writeSet(
      join(root, '.cursor', 'agents'),
      spawnable,
      (name, body) => ({
        filename: name,
        content: withoutMemory(withModel(body)).replace(/^tools:.*$/m, (line) =>
          `${line}\nreadonly: ${/\b(Edit|Write)\b/.test(line) || name === 'verifier.md' ? 'false' : 'true'}`,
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
  saveCopies(root, copies);
  for (const name of collisions) {
    actions.push({ item: `.plumbline/agents/${name}`, action: 'kept (yours — shadows a shipped role)' });
  }
  return actions;
}

/**
 * Owner files in `.plumbline/agents/` that shadow a shipped role name.
 *
 * The owner's file wins and is never overwritten, but a silent win is its own
 * trap: an upgrade that ships a better `reviewer` would appear to do nothing.
 * `plumb check` names the collision so the choice stays deliberate.
 */
export function agentCollisions(root) {
  const dir = join(root, '.plumbline', 'agents');
  if (!existsSync(dir) || lstatSync(dir).isSymbolicLink()) return [];
  const shipped = new Map();
  for (const name of listMarkdown(templatePaths.agents)) {
    shipped.set(name, readTemplate(join(templatePaths.agents, name)));
  }
  return listMarkdown(dir).filter(
    (name) => shipped.has(name) && ownerWrote(name, readTemplate(join(dir, name)), shipped.get(name)),
  );
}

/**
 * D13/D14: the owner's skill tier. A directory dropped into
 * `.plumbline/skills/<name>/` containing `SKILL.md` is fanned out to every
 * enabled tool that reads a skills directory — no registration step, no config
 * edit. Only regular files are copied, symlinks are skipped, and Plumbline
 * ships no skills of its own here: this layer is the owner's.
 */
export function installSkills(root, config) {
  const source = join(root, '.plumbline', 'skills');
  // A committed symlink here would redirect the fan-out at whatever it points
  // at, so the directory itself must be a real directory, not a link.
  if (!existsSync(source) || lstatSync(source).isSymbolicLink()) return [];
  const skills = readdirSync(source, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(source, name, 'SKILL.md')))
    .sort();
  if (skills.length === 0) return [];

  const actions = [];
  const copies = readCopies(root);

  const copyTree = (fromDir, toDir, label) => {
    let written = 0;
    safeEnsureDirectory(root, toDir);
    for (const entry of readdirSync(fromDir, { withFileTypes: true })) {
      const from = join(fromDir, entry.name);
      const path = `${label}/${entry.name}`;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        written += copyTree(from, join(toDir, entry.name), path);
        continue;
      }
      if (!entry.isFile()) continue;
      const content = readFileSync(from);
      const target = join(toDir, entry.name);
      const current = existsSync(target) ? readFileSync(target) : null;
      const same = current !== null && Buffer.compare(current, content) === 0;
      if (current !== null && !same && !isOurCopy(copies, path, current)) {
        actions.push({ item: path, action: KEPT });
        continue;
      }
      copies.set(path, fingerprint(content));
      if (same) continue;
      guardedWrite(root, target, content);
      written += 1;
    }
    return written;
  };

  for (const directory of skillDirectories(root, config)) {
    let written = 0;
    for (const name of skills) {
      const from = join(source, name);
      const to = join(root, ...directory.split('/'), name);
      // Another skill under the same name. Its folder is left alone entirely:
      // half of ours inside it would be worse than none.
      const path = `${directory}/${name}/SKILL.md`;
      const current = existsSync(join(to, 'SKILL.md')) ? readFileSync(join(to, 'SKILL.md')) : null;
      if (current !== null && Buffer.compare(current, readFileSync(join(from, 'SKILL.md'))) !== 0 && !isOurCopy(copies, path, current)) {
        actions.push({ item: `${directory}/${name}/`, action: KEPT });
        continue;
      }
      written += copyTree(from, to, `${directory}/${name}`);
    }
    actions.push({
      item: `${directory}/ (${skills.length} skills)`,
      action: written === 0 ? 'unchanged' : 'wired',
    });
  }
  saveCopies(root, copies);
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
    join(root, ...COPIES_FILE.split('/')),
  ];
  for (const directory of skillDirectories(root, config)) {
    for (const { name } of workflowSkills()) files.push(join(root, ...directory.split('/'), name, 'SKILL.md'));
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

/**
 * Every repository path the rule surface tells an agent to read.
 *
 * `.plumbline/project/00-README.md` states the rule this enforces: "A rule
 * pointing at a file that moved is worse than no rule: it teaches agents the
 * surface is stale." Nothing checked it, so the only way a dead pointer was
 * ever found was by a human following it.
 *
 * Deliberately narrow about what counts as a reference. Backtick-quoted paths
 * and markdown link targets are instructions to go and read something; a bare
 * word that happens to contain a dot is not, and treating it as one would make
 * the check noisy enough to switch off.
 */
export function ruleReferences(paths) {
  const sources = [
    ...listMarkdown(paths.core).map((name) => ({ file: `${HOME_DIR}/core/${name}`, path: join(paths.core, name) })),
    ...listMarkdown(paths.project).map((name) => ({ file: `${HOME_DIR}/project/${name}`, path: join(paths.project, name) })),
    { file: `${HOME_DIR}/WORKFLOW.md`, path: paths.workflow },
  ];
  const references = [];
  for (const source of sources) {
    let text;
    try {
      text = readFileSync(source.path, 'utf8');
    } catch {
      continue;
    }
    for (const target of referencedPaths(text)) {
      references.push({ ...source, target });
    }
  }
  return references;
}

// A path is repository-relative and looks like a file or directory this
// project owns. URLs, anchors, shell fragments, and anything absolute are
// somebody else's business.
const RULE_PATH = /^(?!https?:|mailto:|#|\/)[\w.@-]+(?:\/[\w.@-]+)*\/?$/;

function referencedPaths(text) {
  const targets = new Set();
  for (const [, value] of text.matchAll(/`([^`\n]+)`/g)) {
    const candidate = value.trim();
    if (RULE_PATH.test(candidate) && /[./]/.test(candidate)) targets.add(candidate);
  }
  for (const [, value] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    const candidate = value.split('#')[0].trim();
    if (candidate && RULE_PATH.test(candidate)) targets.add(candidate);
  }
  return [...targets];
}

/**
 * A referenced path that does not exist, and is not one the rule is telling the
 * agent to *create*.
 *
 * The rule surface legitimately names files that only appear once work starts —
 * `ATTENTION.md` exists when the owner is needed, `completion.json` when a run
 * is proven done — so a run-directory member is described, never demanded.
 */
const CREATED_ON_DEMAND = new Set([
  'ATTENTION.md', 'completion.json', 'checkpoint.md', 'journal.md', 'manifest.json',
  'budget.jsonl', 'verification.jsonl', 'events.jsonl', 'decisions.jsonl', 'lessons.jsonl',
  'findings/', 'agents/', 'plumbline.config.json', 'AGENTS.md', 'CLAUDE.md',
]);

export function danglingRuleReferences(paths) {
  const dangling = [];
  for (const reference of ruleReferences(paths)) {
    if (CREATED_ON_DEMAND.has(reference.target)) continue;
    // Only paths that name a directory this project actually governs. A rule
    // may mention `package.json` or `src/` in a project that has neither, and
    // inventing a finding out of that would be a lie about somebody's layout.
    if (!reference.target.startsWith(`${HOME_DIR}/`)) continue;
    if (existsSync(join(paths.root, ...reference.target.replace(/\/$/, '').split('/')))) continue;
    dangling.push(reference);
  }
  return dangling;
}
