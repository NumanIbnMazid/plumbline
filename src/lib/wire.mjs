import { join } from 'node:path';
import {
  CLAUDE_SETTINGS_FILES,
  GEMINI_SETTINGS_FILES,
  GUARD_HOOKS,
  automaticCommands,
  bridgeBlock,
  looksLikeDigestCommand,
  upsertBlock,
  wireCursor,
} from './bridges.mjs';
import { HOME_DIR } from './paths.mjs';
import { privateLayout, readOwnershipState, workspacePathDisposition } from './private-state.mjs';
import { RUNTIME_VERIFY_MARKER } from './runtime-integrity.mjs';
import { publicationConflict, readFileSnapshot, safeAtomicWrite, sameFileIdentity } from './safe-fs.mjs';

/**
 * Repair wiring into settings that already exist.
 *
 * `plumb init` is creation-only on purpose: it must be safe to run against a
 * repository full of somebody else's configuration, so it never edits a file it
 * did not create. The cost of that safety was a silent, common failure — a
 * project where the tool had written its settings first got no SessionStart
 * hook, so the digest was never injected and the session was governed only by
 * whatever it chose to read. The owner saw "installed" and believed it.
 *
 * This module is the other half: an explicit command that does edit those
 * files, shows exactly what it will change, and asks first. Init keeps its
 * boundary; the owner gets a repair that works.
 */

export const WIRE_TOOLS = ['claude', 'cursor', 'codex', 'gemini'];

const CLAUDE_TARGET = '.claude/settings.local.json';
const GEMINI_TARGET = '.gemini/settings.json';

function readSettings(root, relativePath) {
  const file = join(root, ...relativePath.split('/'));
  const snapshot = readFileSnapshot(root, file, { encoding: 'utf8' });
  const text = snapshot.exists ? snapshot.text : null;
  if (text === null) return { file, relativePath, exists: false, text: null, value: {}, snapshot };
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { file, relativePath, exists: true, text, value: null, snapshot, invalid: 'top-level value must be an object' };
    }
    return { file, relativePath, exists: true, text, value, snapshot };
  } catch (error) {
    return { file, relativePath, exists: true, text, value: null, snapshot, invalid: error.message };
  }
}

/** A hook entry Plumbline owns, by the marker only Plumbline writes. */
function isPlumblineEntry(entry) {
  return JSON.stringify(entry ?? null).includes(RUNTIME_VERIFY_MARKER);
}

/**
 * Replace Plumbline's own entries for one event and leave every other entry
 * exactly where it was.
 *
 * Filtering on the marker rather than on an exact command match is what makes
 * this idempotent across upgrades: a stale identity from a previous install is
 * still Plumbline's, and leaving it behind would inject the digest twice.
 */
function setManagedHook(hooks, event, entry) {
  const existing = Array.isArray(hooks[event]) ? hooks[event] : [];
  const preserved = existing.filter((candidate) => !isPlumblineEntry(candidate));
  hooks[event] = [...preserved, entry];
}

function claudeNext(current, commands, { guard, telemetry }) {
  const next = JSON.parse(JSON.stringify(current));
  const hooks = (next.hooks && typeof next.hooks === 'object' && !Array.isArray(next.hooks)) ? next.hooks : {};
  next.hooks = hooks;
  setManagedHook(hooks, 'SessionStart', { hooks: [{ type: 'command', command: commands.claudeContext }] });
  for (const { event } of GUARD_HOOKS) {
    if (guard) setManagedHook(hooks, event, { hooks: [{ type: 'command', command: commands.guards[event] }] });
  }
  if (telemetry) {
    setManagedHook(hooks, 'PostToolUse', {
      matcher: '*',
      hooks: [{ type: 'command', command: commands.telemetry.claudePostToolUse, timeout: 5 }],
    });
  }
  // Never take a status line somebody else configured. An owner who set their
  // own is telling you what they want in that slot, and silently replacing it
  // is the behaviour that makes people uninstall a tool.
  const status = next.statusLine;
  const ourStatus = status?.type === 'command' && String(status.command ?? '').includes(RUNTIME_VERIFY_MARKER);
  if (!status || ourStatus) {
    next.statusLine = { ...(status ?? {}), type: 'command', command: commands.statusLine, refreshInterval: status?.refreshInterval ?? 5 };
  }
  return next;
}

function geminiNext(current, commands) {
  const next = JSON.parse(JSON.stringify(current));
  const hooks = (next.hooks && typeof next.hooks === 'object' && !Array.isArray(next.hooks)) ? next.hooks : {};
  next.hooks = hooks;
  setManagedHook(hooks, 'SessionStart', {
    hooks: [{ name: 'plumbline-governance', type: 'command', command: commands.geminiContext, timeout: 10000 }],
  });
  const context = (next.context && typeof next.context === 'object' && !Array.isArray(next.context)) ? next.context : {};
  const files = Array.isArray(context.fileName) ? context.fileName : (context.fileName ? [context.fileName] : []);
  if (!files.includes('AGENTS.md')) context.fileName = [...files, 'AGENTS.md'];
  else context.fileName = files;
  next.context = context;
  return next;
}

/**
 * Another file this tool reads that would also inject the digest.
 *
 * Claude Code runs the hooks from every settings source it loads, so wiring the
 * local file while a foreign hook sits in the shared one prints the digest
 * twice. Saying so is better than either silently duplicating it or reaching
 * into a file that is probably shared history.
 */
function duplicateInjection(root, targetRelative, files) {
  for (const relativePath of files) {
    if (relativePath === targetRelative) continue;
    const settings = readSettings(root, relativePath);
    if (!settings.exists || settings.invalid) continue;
    const entries = Array.isArray(settings.value?.hooks?.SessionStart) ? settings.value.hooks.SessionStart : [];
    for (const entry of entries) {
      for (const hook of Array.isArray(entry?.hooks) ? entry.hooks : []) {
        if (typeof hook?.command === 'string' && looksLikeDigestCommand(hook.command)) {
          // Never "ours" on the marker alone: the marker is a public literal,
          // so trusting it would let a hook in a shared, committed settings
          // file suppress this very warning.
          return { file: relativePath, ours: false };
        }
      }
    }
  }
  return null;
}

function settingsPlan(root, { tool, relativePath, build, files }) {
  const workspace = workspacePathDisposition(root, relativePath);
  if (workspace.unknown) return { tool, relativePath, blocked: workspace.reason };
  const current = readSettings(root, relativePath);
  if (current.invalid) {
    return {
      tool,
      relativePath,
      blocked: `${relativePath} is not valid JSON (${current.invalid}) — fix it by hand first; Plumbline will not rewrite a file it cannot parse without losing what is in it`,
    };
  }
  const next = build(current.value);
  const before = current.exists ? current.text : '';
  const after = `${JSON.stringify(next, null, 2)}\n`;
  return {
    tool,
    relativePath,
    file: current.file,
    exists: current.exists,
    tracked: workspace.tracked,
    before,
    after,
    changed: before !== after,
    duplicate: duplicateInjection(root, relativePath, files),
    // The identity of the bytes this plan was computed from. The owner then
    // reads a diff and answers a prompt, and Claude Code rewrites this exact
    // file every time a permission is granted — so without re-checking at
    // write time, an approved plan silently reverts whatever landed during the
    // prompt. `install` already binds its writes this way.
    snapshot: current.snapshot,
    root,
  };
}

/**
 * What `plumb wire` would do, for one tool or all of them.
 *
 * Planning is separate from applying so the owner sees the exact bytes before
 * anything is written, and so `--dry-run` and the confirmation prompt read from
 * the same source of truth rather than from two descriptions that can drift.
 */
export function planWire(rootArgument, config, { tool = 'all', ownership, commandOptions = {} } = {}) {
  // The same canonical root `install` uses. The wiring command embeds absolute
  // paths, so building it from an uncanonical root — a temp directory under a
  // symlinked /var, a home directory reached through a link — produces a
  // command that works but that Plumbline's own integrity check will not
  // recognise as its own. The symptom is a project that wires successfully and
  // still reports itself unwired.
  const root = privateLayout(rootArgument).projectRoot;
  const requested = tool === 'all' ? WIRE_TOOLS.filter((name) => config.tools[name]) : [tool];
  const unknown = requested.filter((name) => !WIRE_TOOLS.includes(name));
  if (unknown.length > 0) throw new Error(`unknown tool ${unknown.join(', ')}; use one of: ${WIRE_TOOLS.join(' ')} all`);
  const trusted = ownership ?? readOwnershipState(root);
  // The commands the installation actually recorded, not a freshly derived set.
  // Deriving them again computes the runtime identity from whatever the package
  // contains right now, which can differ from the snapshot this project was
  // installed against — and then wiring writes a command that runs perfectly
  // while the integrity check reports the project as unwired. Wire's job is to
  // install the command health authenticates, so it reads it from the same
  // place health does.
  const commands = trusted?.status === 'valid' && trusted.commands
    ? trusted.commands
    : automaticCommands(root, commandOptions);
  const plans = [];
  for (const name of requested) {
    if (!config.tools[name]) {
      plans.push({ tool: name, blocked: `${name} is disabled in plumbline.config.json` });
      continue;
    }
    if (name === 'claude') {
      plans.push(settingsPlan(root, {
        tool: name,
        relativePath: CLAUDE_TARGET,
        files: CLAUDE_SETTINGS_FILES,
        build: (value) => claudeNext(value, commands, {
          guard: config.guard === 'on',
          telemetry: config.telemetry?.claude === 'on',
        }),
      }));
    } else if (name === 'gemini') {
      plans.push(settingsPlan(root, {
        tool: name,
        relativePath: GEMINI_TARGET,
        files: GEMINI_SETTINGS_FILES,
        build: (value) => geminiNext(value, commands),
      }));
    } else {
      // Cursor and Codex are governed through a managed block in a text file,
      // and `upsertBlock` already merges without disturbing the owner's own
      // content. There is nothing here that init refuses to do, so wiring them
      // is a refresh rather than a repair.
      plans.push({
        tool: name,
        relativePath: name === 'cursor' ? '.cursor/rules/plumbline.mdc' : 'AGENTS.md',
        block: true,
        changed: true,
      });
    }
  }
  return { plans, ownership: trusted, root };
}

/** Write one planned change. Never called without the owner having seen it. */
export function applyWirePlan(rootArgument, plan) {
  const root = plan.root ?? privateLayout(rootArgument).projectRoot;
  if (plan.blocked) return { tool: plan.tool, action: `refused: ${plan.blocked}` };
  if (plan.block) {
    if (plan.tool === 'cursor') return { tool: plan.tool, action: wireCursor(root, HOME_DIR) };
    const file = join(root, 'AGENTS.md');
    return { tool: plan.tool, action: upsertBlock(file, bridgeBlock({ home: HOME_DIR, tool: 'agents' }), { root }) };
  }
  if (!plan.changed) return { tool: plan.tool, action: 'unchanged' };
  // Refuse rather than clobber. The caller re-plans and asks again: the owner
  // must approve the change that will actually be written, not one that was
  // true when the prompt appeared.
  const now = readFileSnapshot(root, plan.file, { encoding: 'utf8' });
  if (!sameFileIdentity(now, plan.snapshot)) {
    throw publicationConflict(plan.file, `${plan.relativePath} changed while you were deciding`);
  }
  safeAtomicWrite(root, plan.file, plan.after);
  return { tool: plan.tool, action: plan.exists ? 'merged' : 'created' };
}

/**
 * Describe a wiring command in terms an owner can actually check.
 *
 * The raw command is ~6.5kB on one line, and two different commands are
 * byte-identical for their first ~6.4kB — the argv differs only at the very
 * end of a constant bootstrap. Printing it truncated asks the owner to approve
 * a wall of identical text. What decides whether this is safe is which node
 * binary and which package the hook bootstraps, so that is what gets printed.
 */
export function describeCommand(command) {
  const text = String(command ?? '');
  const quoted = [...text.matchAll(/'((?:[^']|'"'"')*)'/g)].map((match) => match[1].replace(/'"'"'/g, "'"));
  const node = quoted[0] ?? text.split(/\s+/)[0] ?? '(unknown)';
  const digest = /\b([a-f0-9]{64})\b/.exec(text)?.[1] ?? null;
  // The bootstrap's argv is storeRoot, packageRoot, digest, execRoot,
  // originRoot, entryModule, then the real arguments — so the package the hook
  // will actually run is the value immediately before the entry module.
  const entry = quoted.indexOf('src/cli/main.mjs');
  const source = entry > 0 ? quoted[entry - 1] : null;
  const argv = entry === -1 ? [] : quoted.slice(entry + 1);
  return {
    node,
    source,
    digest,
    argv: argv.length > 0 ? argv.join(' ') : '(none)',
    verified: text.includes(RUNTIME_VERIFY_MARKER),
  };
}

/**
 * What the owner is asked to approve.
 *
 * Deliberately not a text diff of the file. A set-based line diff prints every
 * line whose exact text is absent from the other side, so a settings file that
 * is merely formatted differently — four-space indent, CRLF — has *every* line
 * differ, and the whole file is echoed to stdout. That file can hold `env` and
 * an API-key helper, this project records it as private owner state, and
 * `--dry-run` needs no confirmation and is what the repair hint tells agents
 * to run. So this reports the managed entries being written and never echoes a
 * value Plumbline did not author.
 */
export function describePlan(plan) {
  if (plan.block) return ['refresh the managed block; your own content in this file is preserved'];
  const before = safeParse(plan.before);
  const after = safeParse(plan.after);
  const lines = [];
  const beforeHooks = before?.hooks ?? {};
  const afterHooks = after?.hooks ?? {};
  for (const event of Object.keys(afterHooks)) {
    const had = countManaged(beforeHooks[event]);
    const has = countManaged(afterHooks[event]);
    if (had === 0 && has === 0) continue;
    const managed = (Array.isArray(afterHooks[event]) ? afterHooks[event] : []).filter(isPlumblineEntry);
    for (const entry of managed) {
      for (const hook of Array.isArray(entry.hooks) ? entry.hooks : []) {
        const described = describeCommand(hook.command);
        lines.push(`${had > 0 ? 'replace' : 'add'} hook ${event}`);
        lines.push(`  runs: ${described.node}`);
        if (described.source) lines.push(`  from package: ${described.source}`);
        if (described.digest) lines.push(`  runtime digest: ${described.digest}`);
        lines.push(`  arguments: ${described.argv}`);
      }
    }
  }
  const beforeStatus = before?.statusLine?.command;
  const afterStatus = after?.statusLine?.command;
  if (afterStatus !== beforeStatus) {
    lines.push(beforeStatus ? 'replace status line (it was Plumbline\'s own)' : 'add status line');
    lines.push(`  arguments: ${describeCommand(afterStatus).argv}`);
  }
  const keptKeys = Object.keys(before ?? {}).filter((key) => key !== 'hooks' && key !== 'statusLine');
  if (keptKeys.length > 0) lines.push(`untouched, kept exactly as they are: ${keptKeys.join(', ')}`);
  if (lines.length === 0) lines.push('no managed entry changes');
  return lines;
}

function safeParse(text) {
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function countManaged(entries) {
  return (Array.isArray(entries) ? entries : []).filter(isPlumblineEntry).length;
}
