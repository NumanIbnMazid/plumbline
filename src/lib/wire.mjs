import { dirname, join } from 'node:path';
import {
  BEGIN,
  END,
  CLAUDE_SETTINGS_FILES,
  CODEX_HOOKS_FILE,
  CODEX_SESSION_MATCHER,
  CODEX_SETTINGS_FILES,
  CURSOR_HOOKS_FILE,
  CURSOR_SETTINGS_FILES,
  GEMINI_SETTINGS_FILES,
  GUARD_HOOKS,
  LEGACY_BOOTSTRAP_MARKER,
  automaticCommands,
  bridgeBlock,
  looksLikeDigestCommand,
  upsertBlock,
  wireCursor,
} from './bridges.mjs';
import { isLeftoverCommand } from './commands.mjs';
import { HOME_DIR } from './paths.mjs';
import {
  appendLocalExcludes,
  planLocalExcludes,
  privateLayout,
  readOwnershipState,
  workspacePathDisposition,
} from './private-state.mjs';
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

/** Every `command` string anywhere in a settings object. */
function commandStrings(value) {
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => (
    key === 'command' && typeof child === 'string' ? [child] : commandStrings(child)
  ));
}

/**
 * A command Plumbline owns: byte-equal to one this installation wrote (current
 * or previously recorded), or a leftover from the retired eval-bootstrap era,
 * which only Plumbline ever wrote. The marker is never sufficient to *trust* a
 * command — it only licenses replacing one of our own leftovers so the digest
 * is not injected twice.
 */
function isPlumblineCommand(command, managed) {
  return managed.has(command) || String(command ?? '').includes(LEGACY_BOOTSTRAP_MARKER);
}

/**
 * An entry that is nothing but ours. Replacing a mixed one would drop the
 * owner's command along with it, so each command is judged by itself.
 */
function isPlumblineEntry(entry, managed) {
  // Cursor's entries carry the command directly; every other tool nests it.
  if (isPlumblineCommand(entry?.command, managed)) return true;
  const hooks = Array.isArray(entry?.hooks) ? entry.hooks : [];
  return hooks.length > 0 && hooks.every((hook) => isPlumblineCommand(hook?.command, managed));
}

/**
 * Replace Plumbline's own entries for one event and leave every other entry
 * exactly where it was — idempotent across upgrades because a previously
 * recorded command is still recognised as ours.
 */
function setManagedHook(hooks, event, entry, managed) {
  hooks[event] = [...ownerEntries(hooks[event], managed), entry];
}

/**
 * Take our hooks out of every event this project no longer wires. A guard or
 * telemetry hook used to stay after the setting was turned off, and once its
 * Node was gone it failed on every tool call with nothing left to fix it.
 */
function dropOtherHooks(hooks, wired, managed) {
  for (const event of Object.keys(hooks)) {
    if (wired.includes(event) || managedCount(hooks[event], managed) === 0) continue;
    const kept = ownerEntries(hooks[event], managed);
    if (kept.length > 0) hooks[event] = kept;
    else delete hooks[event];
  }
}

/** How many of our commands run for one event, whoever else shares the entry. */
function managedCount(entries, managed) {
  return (Array.isArray(entries) ? entries : [])
    .flatMap((entry) => [entry?.command, ...(Array.isArray(entry?.hooks) ? entry.hooks.map((hook) => hook?.command) : [])])
    .filter((command) => isPlumblineCommand(command, managed)).length;
}

function ownerEntries(entries, managed) {
  return (Array.isArray(entries) ? entries : [])
    .filter((candidate) => !isPlumblineEntry(candidate, managed))
    // An owner can put their command in the same entry as ours. Take only ours
    // out of it; the rest of the entry is theirs.
    .map((candidate) => (
      Array.isArray(candidate?.hooks) && candidate.hooks.some((hook) => isPlumblineCommand(hook?.command, managed))
        ? { ...candidate, hooks: candidate.hooks.filter((hook) => !isPlumblineCommand(hook?.command, managed)) }
        : candidate
    ));
}

function cursorNext(current, commands, { guard, managed }) {
  const next = JSON.parse(JSON.stringify(current));
  // Cursor rejects a hooks file without it, so an omitted version would make
  // the whole write a silent no-op.
  next.version = 1;
  const hooks = (next.hooks && typeof next.hooks === 'object' && !Array.isArray(next.hooks)) ? next.hooks : {};
  next.hooks = hooks;
  setManagedHook(hooks, 'sessionStart', { command: commands.cursorContext }, managed);
  if (guard) setManagedHook(hooks, 'stop', { command: commands.cursorStop }, managed);
  dropOtherHooks(hooks, ['sessionStart', ...(guard ? ['stop'] : [])], managed);
  return next;
}

function codexNext(current, commands, { guard, managed }) {
  const next = JSON.parse(JSON.stringify(current));
  const hooks = (next.hooks && typeof next.hooks === 'object' && !Array.isArray(next.hooks)) ? next.hooks : {};
  next.hooks = hooks;
  setManagedHook(hooks, 'SessionStart', {
    matcher: CODEX_SESSION_MATCHER,
    hooks: [{ type: 'command', command: commands.codexContext }],
  }, managed);
  if (guard) {
    setManagedHook(hooks, 'Stop', { hooks: [{ type: 'command', command: commands.guards.Stop }] }, managed);
  }
  dropOtherHooks(hooks, ['SessionStart', ...(guard ? ['Stop'] : [])], managed);
  return next;
}

function claudeNext(current, commands, { guard, telemetry, managed }) {
  const next = JSON.parse(JSON.stringify(current));
  const hooks = (next.hooks && typeof next.hooks === 'object' && !Array.isArray(next.hooks)) ? next.hooks : {};
  next.hooks = hooks;
  setManagedHook(hooks, 'SessionStart', { hooks: [{ type: 'command', command: commands.claudeContext }] }, managed);
  for (const { event } of GUARD_HOOKS) {
    if (guard) setManagedHook(hooks, event, { hooks: [{ type: 'command', command: commands.guards[event] }] }, managed);
  }
  if (telemetry) {
    setManagedHook(hooks, 'PostToolUse', {
      matcher: '*',
      hooks: [{ type: 'command', command: commands.telemetry.claudePostToolUse, timeout: 5 }],
    }, managed);
  }
  dropOtherHooks(hooks, [
    'SessionStart',
    ...(guard ? GUARD_HOOKS.map(({ event }) => event) : []),
    ...(telemetry ? ['PostToolUse'] : []),
  ], managed);
  // Never take a status line somebody else configured. An owner who set their
  // own is telling you what they want in that slot, and silently replacing it
  // is the behaviour that makes people uninstall a tool.
  const status = next.statusLine;
  const ourStatus = status?.type === 'command'
    && isPlumblineCommand(String(status.command ?? ''), managed);
  if (!status || ourStatus) {
    next.statusLine = { ...(status ?? {}), type: 'command', command: commands.statusLine, refreshInterval: status?.refreshInterval ?? 5 };
  }
  return next;
}

function geminiNext(current, commands, { managed }) {
  const next = JSON.parse(JSON.stringify(current));
  const hooks = (next.hooks && typeof next.hooks === 'object' && !Array.isArray(next.hooks)) ? next.hooks : {};
  next.hooks = hooks;
  setManagedHook(hooks, 'SessionStart', {
    hooks: [{ name: 'plumbline-governance', type: 'command', command: commands.geminiContext, timeout: 10000 }],
  }, managed);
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


/**
 * Would refreshing the managed block in this text file change anything?
 *
 * Computed rather than assumed, so a fully-current project can say "Nothing to
 * wire." instead of asking the owner to approve two no-ops.
 */
function blockChanged(root, tool, relativePath) {
  const file = join(root, ...relativePath.split('/'));
  const snapshot = readFileSnapshot(root, file, { encoding: 'utf8' });
  if (!snapshot.exists) return true;
  const block = bridgeBlock({ home: HOME_DIR, tool: tool === 'cursor' ? 'cursor' : 'agents' });
  const managed = `${BEGIN}\n${block.trimEnd()}\n${END}\n`;
  if (tool === 'cursor') {
    const body = ['---', "description: Discover this project's canonical agent rules", 'alwaysApply: true', '---', '', block, ''].join('\n');
    return snapshot.text !== body;
  }
  return !snapshot.text.includes(managed);
}

function settingsPlan(root, { tool, relativePath, build, files, managed }) {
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
    managed: managed ? [...managed] : [],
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
  // The commands the installation actually recorded, not a freshly derived set:
  // wire's job is to install the command that health authenticates, so it reads
  // from the same place health does. Only a project with no valid manifest gets
  // a freshly derived set — which init/upgrade then records.
  //
  // But a recorded command is a path that gets executed on every session, so it
  // is never written blindly. If the manifest names a different package than
  // the one running now, the two disagree about who owns this project's hooks,
  // and writing either one silently is wrong: the recorded one points somewhere
  // this checkout cannot vouch for, and the derived one would leave health
  // reporting the project unwired. Say so and stop.
  const derived = automaticCommands(root, commandOptions);
  const recorded = trusted?.status === 'valid' && trusted.commands ? trusted.commands : null;
  if (recorded && recorded.claudeContext !== derived.claudeContext) {
    throw new Error(
      'this installation records a different Plumbline package or Node than the one running now, '
      + 'so wiring would write a command this checkout cannot vouch for. '
      + 'Run "plumb init" (or "plumb upgrade") from the package that should own this project\'s hooks, then wire.',
    );
  }
  const commands = recorded ?? derived;
  // Every command string this installation may replace: the set being written
  // plus anything the manifest recorded earlier.
  const managed = new Set();
  // Every string in the set, so a tool added to it later cannot be forgotten
  // here: Codex and Cursor were, and each wire gave them a second hook.
  const collect = (value) => {
    if (typeof value === 'string') managed.add(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  collect(commands);
  collect(trusted?.status === 'valid' ? trusted.commands : trusted?.authenticatedCommands);
  for (const file of [...CLAUDE_SETTINGS_FILES, ...CODEX_SETTINGS_FILES, ...CURSOR_SETTINGS_FILES, ...GEMINI_SETTINGS_FILES]) {
    for (const command of commandStrings(readSettings(root, file).value)) {
      if (isLeftoverCommand(command, derived.identity)) managed.add(command);
    }
  }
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
          managed,
        }),
        managed,
      }));
    } else if (name === 'gemini') {
      plans.push(settingsPlan(root, {
        tool: name,
        relativePath: GEMINI_TARGET,
        files: GEMINI_SETTINGS_FILES,
        build: (value) => geminiNext(value, commands, { managed }),
        managed,
      }));
    } else if (name === 'codex') {
      // Two surfaces, both real. AGENTS.md is what Codex reads natively and is
      // what governs a session before the owner has trusted anything; the hook
      // is the mechanism that stops governance depending on the model choosing
      // to read it. Wiring one and calling Codex done would leave whichever
      // half is missing invisible.
      plans.push({
        tool: name,
        relativePath: 'AGENTS.md',
        block: true,
        changed: blockChanged(root, name, 'AGENTS.md'),
      });
      plans.push(settingsPlan(root, {
        tool: name,
        relativePath: CODEX_HOOKS_FILE,
        files: CODEX_SETTINGS_FILES,
        build: (value) => codexNext(value, commands, { guard: config.guard === 'on', managed }),
        managed,
      }));
    } else if (name === 'cursor') {
      // Both Cursor surfaces, for the same reason Codex wires both: the
      // alwaysApply rule is what governs a session today (and the only thing
      // that governs a cloud agent, which does not run sessionStart at all),
      // while the hook is the mechanism.
      plans.push({
        tool: name,
        relativePath: '.cursor/rules/plumbline.mdc',
        block: true,
        changed: blockChanged(root, name, '.cursor/rules/plumbline.mdc'),
      });
      plans.push(settingsPlan(root, {
        tool: name,
        relativePath: CURSOR_HOOKS_FILE,
        files: CURSOR_SETTINGS_FILES,
        build: (value) => cursorNext(value, commands, { guard: config.guard === 'on', managed }),
        managed,
      }));
    } else {
      // Anything left is governed through a managed block in a text file,
      // and `upsertBlock` already merges without disturbing the owner's own
      // content. There is nothing here that init refuses to do, so wiring them
      // is a refresh rather than a repair.
      // Whether the managed block actually differs, rather than assuming it
      // does: claiming a change for a current file made "Nothing to wire."
      // unreachable and asked the owner to approve no-ops.
      const relativePath = '.cursor/rules/plumbline.mdc';
      plans.push({
        tool: name,
        relativePath,
        block: true,
        changed: blockChanged(root, name, relativePath),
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
  // These files carry machine-local absolute paths and possibly private
  // values, so they must be excluded from tracking BEFORE they exist — the
  // next `git add -A` would otherwise commit them. Same discipline install
  // uses; wire previously skipped it (PR #109 review finding M4). Refuse to
  // write when the exclude cannot be established.
  if (!plan.tracked) {
    const excludes = planLocalExcludes(root, [plan.relativePath]);
    if (excludes.layout.excludePath && excludes.changed) {
      appendLocalExcludes(excludes);
      const written = planLocalExcludes(root, [plan.relativePath]);
      if (written.changed) {
        throw new Error(`could not establish the local git exclude for ${plan.relativePath}; refusing to write machine-local settings`);
      }
    }
  }
  // Refuse rather than clobber. The caller re-plans and asks again: the owner
  // must approve the change that will actually be written, not one that was
  // true when the prompt appeared.
  const now = readFileSnapshot(root, plan.file, { encoding: 'utf8' });
  if (!sameFileIdentity(now, plan.snapshot)) {
    throw publicationConflict(plan.file, `${plan.relativePath} changed while you were deciding`);
  }
  safeAtomicWrite(root, plan.file, plan.after, { mode: 0o600 });
  return { tool: plan.tool, action: plan.exists ? 'merged' : 'created' };
}

/**
 * Describe a wiring command in terms an owner can actually check: which node
 * binary, which script, which arguments. Commands are plain now, so this is a
 * direct read of the quoted argv rather than bootstrap archaeology.
 */
export function describeCommand(command) {
  const text = String(command ?? '');
  const posix = [...text.matchAll(/'((?:[^']|'"'"')*)'/g)].map((match) => match[1].replace(/'"'"'/g, "'"));
  // Windows commands are double-quoted, so falling through to a whitespace
  // split mis-parsed any path containing a space and showed the owner the
  // wrong node binary in the confirmation prompt.
  const windows = posix.length > 0 ? [] : [...text.matchAll(/"([^"]*)"/g)].map((match) => match[1]);
  const quoted = posix.length > 0 ? posix : windows;
  const parts = quoted.length > 0 ? quoted : text.split(/\s+/).filter(Boolean);
  const node = parts[0] ?? '(unknown)';
  const script = parts[1] ?? null;
  const argv = parts.slice(2);
  return {
    node,
    source: script ? dirname(dirname(script)) : null,
    script,
    argv: argv.length > 0 ? argv.join(' ') : '(none)',
    legacyBootstrap: text.includes(LEGACY_BOOTSTRAP_MARKER),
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
  const managedSet = new Set(plan.managed ?? []);
  const before = safeParse(plan.before);
  const after = safeParse(plan.after);
  const lines = [];
  const beforeHooks = before?.hooks ?? {};
  const afterHooks = after?.hooks ?? {};
  for (const event of Object.keys(afterHooks)) {
    const had = managedCount(beforeHooks[event], managedSet);
    const has = countManaged(afterHooks[event], managedSet);
    if (had === 0 && has === 0) continue;
    const managed = (Array.isArray(afterHooks[event]) ? afterHooks[event] : [])
      .filter((entry) => isPlumblineEntry(entry, managedSet));
    for (const entry of managed) {
      for (const hook of Array.isArray(entry.hooks) ? entry.hooks : [entry]) {
        const described = describeCommand(hook.command);
        lines.push(`${had > 0 ? 'replace' : 'add'} hook ${event}`);
        lines.push(`  runs: ${described.node}`);
        if (described.script) lines.push(`  script: ${described.script}`);
        lines.push(`  arguments: ${described.argv}`);
      }
    }
  }
  for (const event of switchedOffHooks(plan)) lines.push(`remove hook ${event} (switched off in plumbline.config.json)`);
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

/** Events whose Plumbline hook this plan takes away. */
export function switchedOffHooks(plan) {
  const managed = new Set(plan.managed ?? []);
  const before = safeParse(plan.before).hooks ?? {};
  const after = safeParse(plan.after).hooks ?? {};
  return Object.keys(before).filter((event) => managedCount(before[event], managed) > 0 && managedCount(after[event], managed) === 0);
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

function countManaged(entries, managed) {
  return (Array.isArray(entries) ? entries : []).filter((entry) => isPlumblineEntry(entry, managed)).length;
}
