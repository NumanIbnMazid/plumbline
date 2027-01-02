import { join } from 'node:path';
import { readOwnershipState, workspacePathDisposition } from './private-state.mjs';
import {
  LEGACY_BOOTSTRAP_MARKER,
  isLeftoverCommand,
  manualCliCommand,
  missingCommandFile,
  plainCommandSet,
  sourceIdentity,
} from './commands.mjs';
import { readFileSnapshot, safeAtomicWrite, safeReadFile } from './safe-fs.mjs';

export const BEGIN = '<!-- plumbline:begin — managed block, edits here are overwritten -->';
export const END = '<!-- plumbline:end -->';
export { LEGACY_BOOTSTRAP_MARKER } from './commands.mjs';
export const GUARD_MARKER = 'guard';
export const STATUS_LINE_REFRESH_SECONDS = 5;

export function upsertBlock(file, block, { root } = {}) {
  const anchor = root ?? join(file, '..');
  const managed = `${BEGIN}\n${block.trimEnd()}\n${END}\n`;
  const current = safeReadFile(anchor, file, { encoding: 'utf8', missingValue: null });
  if (current === null) {
    safeAtomicWrite(anchor, file, managed);
    return 'created';
  }
  const start = current.indexOf(BEGIN);
  const end = current.indexOf(END);
  let next;
  let action;
  if (start !== -1 && end !== -1 && end > start) {
    next = `${current.slice(0, start)}${managed}${current.slice(end + END.length).replace(/^\n/, '')}`;
    action = 'updated';
  } else {
    next = `${current}${current.endsWith('\n') ? '\n' : '\n\n'}${managed}`;
    action = 'appended';
  }
  if (next === current) return 'unchanged';
  safeAtomicWrite(anchor, file, next);
  return action;
}

export function bridgeBlock({ home, tool }) {
  // Claude Code reads CLAUDE.md and then skips AGENTS.md, so anything the owner
  // wrote there never reached it. Importing the file fixes that, and the block
  // is stated once instead of twice.
  if (tool === 'claude') {
    return [
      '## Governance (Plumbline)', '',
      "Claude Code entry point. The rules, and this project's own guide, are in",
      'AGENTS.md, imported here:', '', '@AGENTS.md',
    ].join('\n');
  }
  const readingChain = [
    `1. \`${home}/core/00-golden-rules.md\` — one page; binds every turn. Read it now.`,
    `2. \`${home}/project/\` — this project's own rules. Read every file now.`,
    `3. \`${home}/WORKFLOW.md\` — the index. It maps every other core file to the`,
    '   moment you must open it (read-on-touch); each file opens with a one-line',
    '   obligation header, and the injected digest carries those lines.',
    '4. `plumbline.config.json` — current mode, watchdog state, budgets, gates. Read it; never edit it.',
  ];
  const preamble = tool === 'cursor'
    ? 'Cursor rule bridge.'
    : 'Entry point for AI coding agents (Codex CLI, Cursor, Kimi, Gemini CLI, and any tool that reads AGENTS.md).';
  return [
    '## Governance (Plumbline)', '',
    `${preamble} This block is a bridge: the rules live in the files below.`,
    'Read them from disk at the start of every session and after every resume or',
    'compaction. Never act on a remembered version of a rule.', '', ...readingChain, '',
    'Print the current session digest at any time:', '', '```bash', 'plumb context', '```', '',
    'The workflow lives in `.agents/skills/plumb-*/SKILL.md`. If this tool has',
    'skills they are already installed for it; if not, read the matching file',
    'and follow it. `plumb-run` starts governed work, `plumb-resume` continues an',
    'unfinished run, `plumb-check` verifies, `plumb-attention` escalates,',
    '`plumb-done` closes a run out, `plumb-status` reports.', '',
    `Specialised roles live in \`${home}/agents/\`. If this tool supports`,
    'subagents they are already installed for it; if not, read the role file and',
    'adopt it. `orchestrator` is the role *this* session holds — it is the',
    'accountable parent of a run and is never spawned as a worker. The rest are',
    'workers: explorer, planner, implementer, reviewer, security-reviewer,',
    'verifier, debugger. The reviewer must never review its own work.', '',
    'Non-negotiable regardless of task: no unauthorized bypassing of hooks,',
    'branch protection, or permission checks; no secrets or private data in',
    'git; report a check as passing only when its command ran here and',
    'succeeded; escalate owner-gated decisions instead of guessing.',
  ].join('\n');
}

/** Automatic consumers only; the manual CLI remains bound to the source install. */
export function automaticCommands(root, options = {}) {
  const identity = options.identity ?? sourceIdentity(options);
  return { identity, ...plainCommandSet(identity, { win: options.win }) };
}

export function cliCommand(root, options = {}) {
  const identity = options.identity ?? sourceIdentity(options);
  return manualCliCommand(identity, { win: options.win });
}

export function contextCommand(root, options) {
  return automaticCommands(root, options).claudeContext;
}

export function geminiContextCommand(root, options) {
  return automaticCommands(root, options).geminiContext;
}

function claudeHookCommand(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (Object.keys(entry).length !== 1 || !Array.isArray(entry.hooks) || entry.hooks.length !== 1) return null;
  const hook = entry.hooks[0];
  if (!hook || typeof hook !== 'object' || Array.isArray(hook)) return null;
  return Object.keys(hook).sort().join(',') === 'command,type' && hook.type === 'command' && typeof hook.command === 'string'
    ? hook.command
    : null;
}

function claudeTelemetryCommand(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (Object.keys(entry).sort().join(',') !== 'hooks,matcher' || entry.matcher !== '*') return null;
  if (!Array.isArray(entry.hooks) || entry.hooks.length !== 1) return null;
  const hook = entry.hooks[0];
  if (!hook || typeof hook !== 'object' || Array.isArray(hook)) return null;
  if (
    Object.keys(hook).sort().join(',') !== 'command,timeout,type'
    || hook.type !== 'command'
    || hook.timeout !== 5
  ) return null;
  return typeof hook.command === 'string' ? hook.command : null;
}

function geminiHookCommand(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (Object.keys(entry).length !== 1 || !Array.isArray(entry.hooks) || entry.hooks.length !== 1) return null;
  const hook = entry.hooks[0];
  if (!hook || typeof hook !== 'object' || Array.isArray(hook)) return null;
  if (
    Object.keys(hook).sort().join(',') !== 'command,name,timeout,type'
    || hook.name !== 'plumbline-governance'
    || hook.type !== 'command'
    || hook.timeout !== 10000
  ) return null;
  return typeof hook.command === 'string' ? hook.command : null;
}

export const GUARD_HOOKS = [
  { event: 'Stop', which: 'stop' },
  { event: 'TaskCompleted', which: 'task-completed' },
  { event: 'TeammateIdle', which: 'teammate-idle' },
];

export function guardCommand(root, which = 'stop', options) {
  const event = GUARD_HOOKS.find((entry) => entry.which === which)?.event;
  if (!event) throw new Error(`Unknown guard command: ${which}`);
  return automaticCommands(root, options).guards[event];
}

export function statusLineCommand(root, options) {
  return automaticCommands(root, options).statusLine;
}

function trustedCommands(ownership) {
  if (ownership?.status === 'valid') return ownership.commands;
  return ownership?.authenticatedCommands ?? null;
}

function previousCommand(ownership, kind, event) {
  const previous = trustedCommands(ownership);
  if (!previous) return null;
  if (kind === 'guard') return typeof previous.guards?.[event] === 'string' ? previous.guards[event] : null;
  if (kind === 'telemetry') return typeof previous.telemetry?.[event] === 'string' ? previous.telemetry[event] : null;
  return typeof previous[kind] === 'string' ? previous[kind] : null;
}

function configuredStatusLine(current, command) {
  return {
    ...(current && typeof current === 'object' ? current : {}),
    type: 'command', command,
    refreshInterval: current?.refreshInterval ?? STATUS_LINE_REFRESH_SECONDS,
  };
}

function readJson(root, relativePath) {
  const file = join(root, ...relativePath.split('/'));
  const snapshot = readFileSnapshot(root, file, { encoding: 'utf8' });
  const text = snapshot.exists ? snapshot.text : null;
  if (text === null) return { file, value: {}, exists: false, text: null, snapshot };
  try {
    const value = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('top-level value must be an object');
    return { file, value, exists: true, text, snapshot };
  } catch (error) {
    return { file, value: null, exists: true, text, snapshot, invalid: true, reason: error.message };
  }
}

const EXISTING_SETTINGS_ACTION = 'degraded (existing settings preserved; manual refresh required)';

function preservedAction(staleCount, noun) {
  if (staleCount === 0) return EXISTING_SETTINGS_ACTION;
  const label = staleCount === 1 ? noun : `${noun}s`;
  return `degraded (existing settings preserved; ${staleCount} authenticated stale ${label}; manual refresh required)`;
}

function eventEntries(settings, event) {
  return Array.isArray(settings?.hooks?.[event]) ? settings.hooks[event] : [];
}

/**
 * Every command string under an event, whatever shape the entry has.
 *
 * `claudeHookCommand` is deliberately strict because it decides whether a hook
 * is one Plumbline may overwrite. Detection has the opposite requirement: an
 * owner who hand-wrote a hook, added a matcher, or listed two hooks in one
 * entry still has an injected digest, and reporting that as "not wired" is the
 * lie this function exists to stop.
 */
function everyHookCommand(settings, event) {
  const commands = [];
  for (const entry of eventEntries(settings, event)) {
    // Cursor puts the command on the entry itself; Claude, Gemini, and Codex
    // nest it under `hooks`. Reading both shapes here keeps every caller from
    // having to know which tool it is looking at.
    if (typeof entry?.command === 'string' && entry.command.trim()) commands.push(entry.command);
    const hooks = Array.isArray(entry?.hooks) ? entry.hooks : [];
    for (const hook of hooks) {
      if (typeof hook?.command === 'string' && hook.command.trim()) commands.push(hook.command);
    }
  }
  return commands;
}

/**
 * Does this command invoke Plumbline's own session digest?
 *
 * Matched on intent, not on an exact string, because the point is to recognise
 * a hook Plumbline did **not** write. It is never used to authorise
 * overwriting one — `claudeHookCommand` and the ownership manifest do that.
 */
export function looksLikeDigestCommand(command, { format = null } = {}) {
  const text = String(command ?? '').trim();
  // A shell comment executes nothing.
  if (text.startsWith('#')) return false;
  if (!/\bplumb(?:\.mjs)?\b/.test(text)) return false;
  if (format) {
    // Tools whose SessionStart hook parses stdout as JSON (Gemini, Codex,
    // Cursor) require their matching `--format <tool>-hook` flag. A plain-text
    // `plumb context` command breaks JSON parsing instead of injecting rules.
    const escaped = format.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[\\s'"])context['"]?\\s+['"]?--format['"]?\\s+['"]?${escaped}['"]?\\s*$`).test(text);
  }
  // A quoted or bare `context` argument. Requiring it to be the last argument
  // keeps `echo "run plumb context"` and `# plumb context` out: a command that
  // mentions the digest is not a command that prints it, and telling an owner
  // their echo statement is governing the session is the same falsehood in a
  // smaller costume.
  return /(?:^|[\s'"])context['"]?\s*$/.test(text);
}

/** A leftover from the retired eval-bootstrap era; only Plumbline ever wrote these. */
export function carriesLegacyBootstrap(command) {
  return String(command ?? '').includes(LEGACY_BOOTSTRAP_MARKER);
}

/**
 * Which SessionStart command, if any, actually delivers the digest.
 *
 * Three outcomes, and the distinction between the last two is the whole point.
 * `ours` means byte-equal to the command this installation recorded, and
 * nothing weaker: a marker-bearing leftover from the retired eval-bootstrap
 * era is Plumbline's past, not its wiring, and is reported as needing
 * replacement rather than as a working hook.
 */
function digestInjection(root, files, currentCommand, { event = 'SessionStart', format = null } = {}) {
  let settingsExist = false;
  let hit = null;
  // Every settings file this tool loads runs its hooks, so a second
  // SessionStart command elsewhere also executes on every session. Reporting
  // only the first one found meant a foreign hook in committed settings was
  // invisible whenever the local wiring was healthy — the same blindness in
  // the opposite direction from the one this function was written to fix.
  const foreignElsewhere = [];
  const own = sourceIdentity();
  let copies = 0;
  for (const relativePath of files) {
    const settings = readJson(root, relativePath);
    if (!settings.exists) continue;
    settingsExist = true;
    if (settings.invalid) continue;
    for (const command of everyHookCommand(settings.value, event)) {
      if (command !== currentCommand) {
        foreignElsewhere.push({
          file: relativePath, command, leftover: isLeftoverCommand(command, own), missing: missingCommandFile(command),
        });
      }
    }
    copies += everyHookCommand(settings.value, event).filter((command) => command === currentCommand).length;
    if (hit) continue;
    const commands = everyHookCommand(settings.value, event);
    const authenticated = currentCommand ? commands.filter((command) => command === currentCommand) : [];
    // A leftover eval-bootstrap command is Plumbline's past, not the owner's
    // wiring — classify it before the digest heuristic so it is reported as
    // needing replacement, never as "your own hook".
    const legacy = commands.filter((command) => command !== currentCommand && carriesLegacyBootstrap(command));
    const foreign = commands.filter(
      (command) =>
        command !== currentCommand
        && !legacy.includes(command)
        && !isLeftoverCommand(command, own)
        && looksLikeDigestCommand(command, { format }),
    );
    if (authenticated.length > 0) hit = { file: relativePath, ours: true, delivers: true, unverified: false };
    else if (foreign.length > 0) hit = { file: relativePath, ours: false, delivers: true, unverified: false };
    else if (legacy.length > 0) hit = { file: relativePath, ours: false, delivers: false, unverified: true };
  }
  return {
    // "The digest reaches this tool." Never true for a command that will
    // refuse to run.
    injected: Boolean(hit?.delivers),
    // A Plumbline command that is no longer the recorded one. Present, broken,
    // and worth naming precisely, because "not wired" would send the owner
    // looking for a hook that is sitting right there.
    stale: Boolean(hit?.unverified),
    file: hit?.file ?? null,
    ours: Boolean(hit?.ours),
    settingsExist,
    // Commands that are not the current one but still run every session.
    foreignElsewhere,
    // How often the current command is wired. More than once prints the digest
    // that many times, and costs its tokens each time.
    copies,
  };
}

export const CLAUDE_SETTINGS_FILES = ['.claude/settings.local.json', '.claude/settings.json'];
export const GEMINI_SETTINGS_FILES = ['.gemini/settings.json'];
export const CODEX_HOOKS_FILE = '.codex/hooks.json';
// Codex merges hooks from several places; this is the one Plumbline writes and
// the only one it reads to decide whether the digest reaches a repository
// session. A hook in `~/.codex/` is the owner's machine, not this project.
export const CODEX_SETTINGS_FILES = [CODEX_HOOKS_FILE];

/**
 * The repair that actually fixes an unwired tool.
 *
 * One helper so no caller can drift into recommending an action that cannot
 * work. `plumb init` is creation-only by design, so it is never the answer for
 * a settings file that already exists — offering it was a dead end an owner
 * could follow forever without becoming governed.
 */
export function wiringRepairHint(tool, { exists = true } = {}) {
  if (!exists) return 'run "plumb init"';
  return `run "plumb wire --tool ${tool}" to merge the managed hook into the settings that already exist (it shows the change and asks first)`;
}

/**
 * Counted per role, not summed.
 *
 * `sessionStart` is the digest; `guards` are the completion hooks, which exist
 * only when the owner turned the guard on. Collapsing them into one `current`
 * meant a correctly wired project with `guard: "on"` had `current === 4`,
 * failed the `current === 1` health test, and was reported as "SessionStart
 * hook not wired locally" — false, permanent, and pointing at a repair that
 * could not change it.
 */
function countClaudeHooks(settings, commands, ownership) {
  const sessionStart = { authenticated: 0, current: 0 };
  const guards = { authenticated: 0, current: 0 };
  for (const entry of eventEntries(settings, 'SessionStart')) {
    const command = claudeHookCommand(entry);
    if (command === commands.claudeContext) {
      sessionStart.current += 1;
      sessionStart.authenticated += 1;
    } else if (command !== null && command === previousCommand(ownership, 'claudeContext')) sessionStart.authenticated += 1;
  }
  for (const { event } of GUARD_HOOKS) {
    for (const entry of eventEntries(settings, event)) {
      const command = claudeHookCommand(entry);
      if (command === commands.guards[event]) {
        guards.current += 1;
        guards.authenticated += 1;
      } else if (command !== null && command === previousCommand(ownership, 'guard', event)) guards.authenticated += 1;
    }
  }
  const authenticated = sessionStart.authenticated + guards.authenticated;
  const current = sessionStart.current + guards.current;
  return {
    authenticated,
    current,
    sessionStart,
    guards,
    stale: authenticated - current,
  };
}

function countClaudeTelemetry(settings, commands, ownership) {
  let authenticated = 0;
  let current = 0;
  for (const entry of eventEntries(settings, 'PostToolUse')) {
    const command = claudeTelemetryCommand(entry);
    if (command === commands.telemetry?.claudePostToolUse) {
      current += 1;
      authenticated += 1;
    } else if (
      command !== null
      && command === previousCommand(ownership, 'telemetry', 'claudePostToolUse')
    ) authenticated += 1;
  }
  return { authenticated, current, stale: authenticated - current, removed: 0 };
}

function countStatusLine(settings, commands, ownership) {
  const entry = settings?.statusLine;
  const current = entry?.type === 'command' && entry.command === commands.statusLine ? 1 : 0;
  const authenticated = current || (
    entry?.type === 'command' && entry.command === previousCommand(ownership, 'statusLine')
  ) ? 1 : 0;
  return { authenticated, current, stale: authenticated - current, removed: 0 };
}

function countGeminiHooks(settings, commands, ownership) {
  let authenticated = 0;
  let current = 0;
  for (const entry of eventEntries(settings, 'SessionStart')) {
    const command = geminiHookCommand(entry);
    if (command === commands.geminiContext) {
      current += 1;
      authenticated += 1;
    } else if (command !== null && command === previousCommand(ownership, 'geminiContext')) authenticated += 1;
  }
  return { authenticated, current, stale: authenticated - current, removed: 0 };
}

/**
 * A Codex hook entry, in exactly the shape Plumbline writes.
 *
 * Codex nests the same way Claude does — event → matcher group → handlers —
 * and adds `statusMessage` and `additionalContextLimit`. Recognising only the
 * exact shape keeps "ours" from creeping to cover a hook somebody else wrote
 * that happens to run the same binary.
 */
function codexHookCommand(entry, { event }) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const keys = Object.keys(entry).sort().join(',');
  const expectedKeys = event === 'SessionStart' ? 'hooks,matcher' : 'hooks';
  if (keys !== expectedKeys) return null;
  if (event === 'SessionStart' && entry.matcher !== CODEX_SESSION_MATCHER) return null;
  if (!Array.isArray(entry.hooks) || entry.hooks.length !== 1) return null;
  const hook = entry.hooks[0];
  if (!hook || typeof hook !== 'object' || Array.isArray(hook)) return null;
  if (Object.keys(hook).sort().join(',') !== 'command,type' || hook.type !== 'command') return null;
  return typeof hook.command === 'string' ? hook.command : null;
}

/**
 * `startup|resume|clear|compact|fork` — every way a session can begin.
 *
 * The digest has to arrive after a compaction and after a resume, not only on
 * a cold start; that is the whole point of reading rules from disk rather than
 * from memory. Claude's matcher-less hook covers the same ground implicitly.
 */
export const CODEX_SESSION_MATCHER = 'startup|resume|clear|compact|fork';


function countCodexHooks(settings, commands, ownership) {
  let authenticated = 0;
  let current = 0;
  const wanted = { SessionStart: commands.codexContext, Stop: commands.guards.Stop };
  for (const [event, expected] of Object.entries(wanted)) {
    for (const entry of eventEntries(settings, event)) {
      const command = codexHookCommand(entry, { event });
      if (command === expected) {
        current += 1;
        authenticated += 1;
      } else if (
        command !== null
        && command === previousCommand(ownership, event === 'Stop' ? 'guard' : 'codexContext', event)
      ) authenticated += 1;
    }
  }
  return { authenticated, current, stale: authenticated - current, removed: 0 };
}

function newCodexSettings(commands, guard) {
  const hooks = {
    SessionStart: [{
      matcher: CODEX_SESSION_MATCHER,
      hooks: [{ type: 'command', command: commands.codexContext }],
    }],
  };
  if (guard) hooks.Stop = [{ hooks: [{ type: 'command', command: commands.guards.Stop }] }];
  return { hooks };
}

/**
 * A Cursor hook entry, in exactly the shape Plumbline writes.
 *
 * Flat, unlike Codex: one object per hook, no matcher group, no nested array.
 */
function cursorHookCommand(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  if (Object.keys(entry).sort().join(',') !== 'command') return null;
  return typeof entry.command === 'string' ? entry.command : null;
}

export const CURSOR_HOOKS_FILE = '.cursor/hooks.json';
export const CURSOR_SETTINGS_FILES = [CURSOR_HOOKS_FILE];

function cursorEntries(settings, event) {
  return Array.isArray(settings?.hooks?.[event]) ? settings.hooks[event] : [];
}

function countCursorHooks(settings, commands, ownership) {
  let authenticated = 0;
  let current = 0;
  const wanted = { sessionStart: commands.cursorContext, stop: commands.cursorStop };
  for (const [event, expected] of Object.entries(wanted)) {
    for (const entry of cursorEntries(settings, event)) {
      const command = cursorHookCommand(entry);
      if (command === expected) {
        current += 1;
        authenticated += 1;
      } else if (
        command !== null
        && command === previousCommand(ownership, event === 'stop' ? 'cursorStop' : 'cursorContext')
      ) authenticated += 1;
    }
  }
  return { authenticated, current, stale: authenticated - current, removed: 0 };
}

function newCursorSettings(commands, guard) {
  // `version: 1` is required by Cursor and is not decoration: a file without it
  // is rejected outright, so writing one would be a silent no-op.
  const hooks = { sessionStart: [{ command: commands.cursorContext }] };
  if (guard) hooks.stop = [{ command: commands.cursorStop }];
  return { version: 1, hooks };
}

/**
 * Cursor's hook wiring — and the one place Plumbline's guard is weaker than
 * its own contract.
 *
 * Cursor's `stop` hook cannot block. Exit 2 stops `beforeShellExecution` and
 * the other pre-execution events; at `stop` it does nothing, and the only
 * lever is `followup_message`, which auto-submits text as the next turn. So on
 * Cursor the completion guard asks an agent to keep going where on Claude and
 * Codex it refuses to let it stop. That is a real tier lower, and it is
 * reported as one rather than counted as parity.
 *
 * Cloud agents are a second gap: they run repository command hooks, but not
 * `sessionStart`. A Cursor cloud session gets no digest by mechanism at all —
 * only the alwaysApply rule.
 */
export function cursorWiringDisposition(root, { guard = false, commandOptions = {}, ownership } = {}) {
  const workspace = workspacePathDisposition(root, CURSOR_HOOKS_FILE);
  const current = readJson(root, CURSOR_HOOKS_FILE);
  const commands = automaticCommands(root, commandOptions);
  if (!current.exists && workspace.unknown) throw new Error(workspace.reason);
  const publish = !current.exists && !workspace.tracked;
  const counts = countCursorHooks(current.value, commands, ownership);
  const expected = guard ? 2 : 1;
  const alreadyCurrent = current.exists && !current.invalid && !workspace.tracked
    && current.value?.version === 1 && counts.stale === 0 && counts.current === expected;
  return {
    workspace,
    file: current.file,
    snapshot: current.snapshot,
    next: publish ? newCursorSettings(commands, guard) : current.value,
    publish,
    changed: publish,
    counts,
    guardEnforces: false,
    action: publish
      ? guard
        ? 'create (sessionStart enforces; stop can only nudge — Cursor stop hooks cannot block)'
        : 'create'
      : alreadyCurrent
        ? 'unchanged'
      : !current.exists && workspace.tracked
        ? 'degraded (tracked path; automatic creation refused; manual refresh required)'
        : preservedAction(counts.stale, 'hook command'),
  };
}

/**
 * Codex's hook wiring, on the same terms as every other settings file: created
 * when absent, never rewritten when present, refused on a tracked path.
 *
 * One thing is different and has to be said out loud rather than assumed.
 * Codex does not run a repository hook it has not been told to trust: it lists
 * configured hooks at startup, skips the non-managed ones, and records trust
 * against the hook's hash when the owner approves it through `/hooks`. So
 * writing this file does not make the digest arrive. Reporting it as wired
 * would be exactly the class of claim this project exists to refuse.
 */
export function codexWiringDisposition(root, { guard = false, commandOptions = {}, ownership } = {}) {
  const workspace = workspacePathDisposition(root, CODEX_HOOKS_FILE);
  const current = readJson(root, CODEX_HOOKS_FILE);
  const commands = automaticCommands(root, commandOptions);
  if (!current.exists && workspace.unknown) throw new Error(workspace.reason);
  const publish = !current.exists && !workspace.tracked;
  const counts = countCodexHooks(current.value, commands, ownership);
  const expected = guard ? 2 : 1;
  const alreadyCurrent = current.exists && !current.invalid && !workspace.tracked
    && counts.stale === 0 && counts.current === expected;
  return {
    workspace,
    file: current.file,
    snapshot: current.snapshot,
    next: publish ? newCodexSettings(commands, guard) : current.value,
    publish,
    changed: publish,
    counts,
    // Written is not live. Codex requires explicit trust for a repository hook,
    // so the action says what actually happened and what the owner must still do.
    trustRequired: publish,
    action: publish
      ? 'create (not live until you trust it in Codex: /hooks)'
      : alreadyCurrent
        ? 'unchanged'
      : !current.exists && workspace.tracked
        ? 'degraded (tracked path; automatic creation refused; manual refresh required)'
        : preservedAction(counts.stale, 'hook command'),
  };
}

function newClaudeSettings(commands, guard, telemetry) {
  const hooks = {
    SessionStart: [{ hooks: [{ type: 'command', command: commands.claudeContext }] }],
  };
  if (guard) {
    for (const { event } of GUARD_HOOKS) {
      hooks[event] = [{ hooks: [{ type: 'command', command: commands.guards[event] }] }];
    }
  }
  if (telemetry) {
    hooks.PostToolUse = [{
      matcher: '*',
      hooks: [{ type: 'command', command: commands.telemetry.claudePostToolUse, timeout: 5 }],
    }];
  }
  return { hooks, statusLine: configuredStatusLine(null, commands.statusLine) };
}

function wiringOptions(options = {}) {
  if ('commandOptions' in options || 'previousCommands' in options || 'ownership' in options) return options;
  return { commandOptions: options };
}

export function planStatusLine(root, options = {}) {
  const { commandOptions = {}, previousCommands, ownership = previousCommands } = wiringOptions(options);
  const local = readJson(root, '.claude/settings.local.json');
  const commands = automaticCommands(root, commandOptions);
  if (local.exists) {
    const counts = countStatusLine(local.value, commands, ownership);
    if (!local.invalid && counts.current === 1 && counts.stale === 0 && local.value?.statusLine?.refreshInterval !== undefined) {
      return 'unchanged';
    }
    return preservedAction(counts.stale, 'status command');
  }
  return 'create';
}

/** Creation-only Claude disposition consumed by plan and apply. */
export function claudeWiringDisposition(
  root,
  { guard = false, telemetry = false, commandOptions = {}, ownership } = {},
) {
  const workspace = workspacePathDisposition(root, '.claude/settings.local.json');
  const local = readJson(root, '.claude/settings.local.json');
  const shared = readJson(root, '.claude/settings.json');
  const commands = automaticCommands(root, commandOptions);
  if (!local.exists && workspace.unknown) throw new Error(workspace.reason);
  const publish = !local.exists && !workspace.tracked;
  const next = publish ? newClaudeSettings(commands, guard, telemetry) : local.value;
  const localHooks = countClaudeHooks(local.value, commands, ownership);
  const localTelemetry = countClaudeTelemetry(local.value, commands, ownership);
  const localStatus = countStatusLine(local.value, commands, ownership);
  const sharedHooks = countClaudeHooks(shared.value, commands, ownership);
  const sharedTelemetry = countClaudeTelemetry(shared.value, commands, ownership);
  const sharedStatus = countStatusLine(shared.value, commands, ownership);
  const missingTracked = !local.exists && workspace.tracked;
  const expectedGuards = guard ? GUARD_HOOKS.length : 0;
  const hooksCurrent = local.exists && !local.invalid && !workspace.tracked
    && localHooks.stale === 0
    && localHooks.sessionStart.current === 1
    && localHooks.guards.current === expectedGuards;
  const statusCurrent = local.exists && !local.invalid && !workspace.tracked
    && localStatus.stale === 0
    && localStatus.current === 1
    && local.value?.statusLine?.refreshInterval !== undefined;
  const hookAction = publish
    ? 'create'
    : hooksCurrent
      ? 'unchanged'
    : missingTracked
      ? 'degraded (tracked path; automatic creation refused; manual refresh required)'
      : preservedAction(localHooks.stale, 'hook command');
  const statusAction = publish
    ? 'create'
    : statusCurrent
      ? 'unchanged'
    : missingTracked
      ? 'degraded (tracked path; automatic creation refused; manual refresh required)'
      : preservedAction(localStatus.stale, 'status command');
  const telemetryCurrent = local.exists && !local.invalid && !workspace.tracked
    && localTelemetry.current === 1 && localTelemetry.stale === 0;
  const telemetryAction = publish
    ? telemetry ? 'create' : 'disabled (config off)'
    : missingTracked
      ? telemetry
        ? 'degraded (tracked path; automatic creation refused; manual refresh required)'
        : 'disabled (config off)'
      : telemetry
        ? telemetryCurrent
          ? 'unchanged'
          : preservedAction(localTelemetry.stale, 'tool telemetry hook')
        : localTelemetry.authenticated > 0
          ? 'degraded (switch off; existing settings preserved; manual removal required)'
          : 'disabled (config off)';
  const sharedStale = sharedHooks.stale + sharedStatus.stale + sharedTelemetry.authenticated;
  return {
    workspace,
    local: {
      ...local,
      next,
      publish,
      changed: publish,
      counts: { hooks: localHooks, status: localStatus, telemetry: localTelemetry },
    },
    shared: {
      ...shared,
      next: shared.value,
      publish: false,
      changed: false,
      counts: { hooks: sharedHooks, status: sharedStatus, telemetry: sharedTelemetry },
      action: shared.exists ? preservedAction(sharedStale, 'command') : 'unchanged',
    },
    actions: [
      { item: '.claude/settings.local.json', action: hookAction },
      { item: '.claude/settings.local.json (status line)', action: statusAction },
      { item: '.claude/settings.local.json (tool telemetry)', action: telemetryAction },
      { item: '.claude/settings.json', action: shared.exists ? preservedAction(sharedStale, 'command') : 'unchanged' },
    ],
  };
}

/** Creation-only Gemini disposition consumed by plan and apply. */
export function geminiWiringDisposition(root, { commandOptions = {}, ownership } = {}) {
  const workspace = workspacePathDisposition(root, '.gemini/settings.json');
  const current = readJson(root, '.gemini/settings.json');
  const commands = automaticCommands(root, commandOptions);
  if (!current.exists && workspace.unknown) throw new Error(workspace.reason);
  const publish = !current.exists && !workspace.tracked;
  const settings = publish ? {
    context: { fileName: ['AGENTS.md'] },
    hooks: { SessionStart: [{
      hooks: [{ name: 'plumbline-governance', type: 'command', command: commands.geminiContext, timeout: 10000 }],
    }] },
  } : current.value;
  const counts = countGeminiHooks(current.value, commands, ownership);
  const alreadyCurrent = current.exists && !current.invalid && !workspace.tracked
    && counts.stale === 0 && counts.current === 1;
  return {
    workspace,
    file: current.file,
    snapshot: current.snapshot,
    next: settings,
    publish,
    changed: publish,
    counts,
    action: publish
      ? 'create'
      : alreadyCurrent
        ? 'unchanged'
      : !current.exists && workspace.tracked
        ? 'degraded (tracked path; automatic creation refused; manual refresh required)'
        : preservedAction(counts.stale, 'hook command'),
  };
}

export function wireCursor(root, home) {
  const file = join(root, '.cursor', 'rules', 'plumbline.mdc');
  const body = ['---', 'description: Discover this project\'s canonical agent rules', 'alwaysApply: true', '---', '', bridgeBlock({ home, tool: 'cursor' }), ''].join('\n');
  const action = safeAtomicWrite(root, file, body);
  return action === 'unchanged' ? 'unchanged' : 'wired';
}

/**
 * Exact parsed health shared by check, doctor, and hook reporting.
 *
 * Two independent facts, deliberately not collapsed into one boolean:
 * `healthy` is Plumbline's own authenticated wiring, decided by the strict
 * ownership logic below and never softened by what it finds in a file it does
 * not own; `injected` is whether the digest reaches the tool at all, from any
 * settings file that tool reads. A project can be injected without being
 * healthy — that is an owner-managed hook, and it is governance — or healthy
 * without being injected, which is a defect worth naming.
 */
export function automaticWiringHealth(root, options = {}) {
  const managed = managedWiringHealth(root, options);
  const ownership = managed.ownership;
  // The current recorded command only. A previously recorded one is not a
  // second right answer: it fails the runtime integrity check exactly like any
  // other stale identity.
  const trusted = (kind) => (ownership?.status === 'valid' ? ownership.commands?.[kind] ?? null : null);
  return {
    ...managed,
    claude: decorate(
      managed.claude,
      digestInjection(root, CLAUDE_SETTINGS_FILES, trusted('claudeContext')),
      'claude',
      ownership,
    ),
    gemini: decorate(
      managed.gemini,
      digestInjection(root, GEMINI_SETTINGS_FILES, trusted('geminiContext'), { format: 'gemini-hook' }),
      'gemini',
      ownership,
    ),
    codex: decorate(
      managed.codex,
      digestInjection(root, CODEX_SETTINGS_FILES, trusted('codexContext'), { format: 'codex-hook' }),
      'codex',
      ownership,
    ),
    cursor: decorate(
      managed.cursor,
      // Cursor's event name is camelCase, and it is the only tool here that
      // spells it differently.
      digestInjection(root, CURSOR_SETTINGS_FILES, trusted('cursorContext'), { event: 'sessionStart', format: 'cursor-hook' }),
      'cursor',
      ownership,
    ),
  };
}

function decorate(tool, injection, name, ownership) {
  // "Not ours" has two very different causes, and reporting them the same way
  // was a regression: an unauthenticatable installation (corrupt manifest,
  // upgraded Node, moved checkout) means Plumbline wrote the hook and can no
  // longer prove it — not that the owner wrote it. Only `plumb init` clears
  // that state; `plumb wire` structurally cannot, because it never writes the
  // manifest. Sending the owner to `wire` looped forever.
  const unauthenticated = ownership?.status !== 'valid';
  const reason = ownership?.reason ? ` (${ownership.reason})` : '';
  return {
    ...tool,
    unauthenticated,
    injected: injection.injected,
    injectedFile: injection.file,
    ours: injection.ours,
    // An owner-managed hook is governance, so it must not be reported as a
    // silent failure — but Plumbline cannot verify a command it did not write,
    // and saying otherwise would make the integrity check decorative.
    authenticated: Boolean(tool.healthy),
    repair: unauthenticated
      ? 'run "plumb init" to re-record this installation (only init writes the ownership manifest), then "plumb wire" to replace the old hooks'
      : wiringRepairHint(name, { exists: injection.settingsExist }),
    // One sentence an owner can act on, covering both facts at once. `state`
    // stays exactly what the strict wiring logic said, so nothing downstream
    // that reasons about Plumbline's own wiring changes meaning.
    stale: injection.stale,
    foreignElsewhere: injection.foreignElsewhere,
    copies: injection.copies,
    summary: tool.healthy
      ? `wired by Plumbline (${tool.state})`
      : unauthenticated
        ? `this installation cannot be authenticated${reason}, so Plumbline cannot verify or refresh the hook in ${injection.file ?? 'your settings'}`
      : injection.stale
        ? `SessionStart hook in ${injection.file} is left over from the retired eval-bootstrap era — replace it with the plain command — ${tool.state}`
        : !injection.injected
          ? `SessionStart hook is not wired — nothing injects the digest — ${tool.state}`
          : injection.ours
            ? `SessionStart hook in ${injection.file} still injects the digest, but the wiring is degraded: ${tool.state}`
            : `digest injected by your own SessionStart hook in ${injection.file}; Plumbline did not write it, so it cannot verify or refresh it`,
  };
}

function managedWiringHealth(root, { ownershipState } = {}) {
  let ownership;
  try {
    ownership = ownershipState ?? readOwnershipState(root);
  } catch (error) {
    return {
      manifest: 'unknown',
      claude: { healthy: false, degraded: true, state: error.message },
      gemini: { healthy: false, degraded: true, state: error.message },
      codex: { healthy: false, degraded: true, state: error.message },
      cursor: { healthy: false, degraded: true, state: error.message },
      ownership: { status: 'unknown', reason: error.message },
    };
  }
  if (ownership.status !== 'valid' || ownership.source !== 'private') {
    return {
      manifest: ownership.status,
      claude: { healthy: false, state: `invalid private installation state (${ownership.status})` },
      gemini: { healthy: false, state: `invalid private installation state (${ownership.status})` },
      codex: { healthy: false, state: `invalid private installation state (${ownership.status})` },
      cursor: { healthy: false, state: `invalid private installation state (${ownership.status})` },
      ownership,
    };
  }
  const commands = ownership.commands;
  const claudeWorkspace = workspacePathDisposition(root, '.claude/settings.local.json');
  if (claudeWorkspace.unknown) {
    return {
      manifest: 'valid', ownership,
      claude: { healthy: false, degraded: true, state: claudeWorkspace.reason },
      gemini: geminiHealth(root, commands, ownership),
      codex: codexHealth(root, commands, ownership),
      cursor: cursorHealth(root, commands, ownership),
    };
  }
  if (claudeWorkspace.tracked) {
    return {
      manifest: 'valid', ownership,
      claude: { healthy: false, degraded: true, state: 'not wired because local settings are tracked' },
      gemini: geminiHealth(root, commands, ownership),
      codex: codexHealth(root, commands, ownership),
      cursor: cursorHealth(root, commands, ownership),
    };
  }
  const localClaude = readJson(root, '.claude/settings.local.json');
  const sharedClaude = readJson(root, '.claude/settings.json');
  if (!localClaude.exists || localClaude.invalid) {
    const state = localClaude.invalid
      ? `existing settings preserved; manual refresh required (invalid JSON: ${localClaude.reason})`
      : 'local settings are missing';
    return {
      manifest: 'valid', ownership,
      claude: { healthy: false, degraded: localClaude.invalid, state },
      gemini: geminiHealth(root, commands, ownership),
      codex: codexHealth(root, commands, ownership),
      cursor: cursorHealth(root, commands, ownership),
    };
  }
  if (sharedClaude.invalid) {
    return {
      manifest: 'valid', ownership,
      claude: {
        healthy: false,
        degraded: true,
        state: `existing shared settings preserved; manual refresh required (invalid JSON: ${sharedClaude.reason})`,
      },
      gemini: geminiHealth(root, commands, ownership),
      codex: codexHealth(root, commands, ownership),
      cursor: cursorHealth(root, commands, ownership),
    };
  }
  const localCounts = countClaudeHooks(localClaude.value, commands, ownership);
  const sharedCounts = countClaudeHooks(sharedClaude.value, commands, ownership);
  const staleAuthenticated = localCounts.stale + sharedCounts.authenticated;
  // Exactly one current SessionStart hook. Guard hooks are counted separately
  // because their number depends on a switch the owner controls.
  const healthy = localCounts.sessionStart.current === 1 && staleAuthenticated === 0;
  return {
    manifest: 'valid', ownership,
    claude: {
      healthy,
      degraded: !healthy,
      state: healthy
        ? 'wired locally'
        : staleAuthenticated > 0
          ? `${staleAuthenticated} authenticated stale project hook command(s); existing settings preserved; manual refresh required`
          : 'SessionStart hook not wired locally; existing settings preserved; manual refresh required',
    },
    gemini: geminiHealth(root, commands, ownership),
    codex: codexHealth(root, commands, ownership),
    cursor: cursorHealth(root, commands, ownership),
  };
}

/** PostToolUse availability is separate from governance-hook health and is opt-in. */
export function claudeTelemetryHealth(root, { ownershipState, enabled = false } = {}) {
  let ownership;
  try {
    ownership = ownershipState ?? readOwnershipState(root);
  } catch (error) {
    return { available: false, degraded: enabled, state: enabled ? error.message : 'off in config' };
  }
  if (ownership.status !== 'valid' || ownership.source !== 'private') {
    return {
      available: false,
      degraded: enabled,
      state: enabled ? `invalid private installation state (${ownership.status})` : 'off in config',
    };
  }
  const local = readJson(root, '.claude/settings.local.json');
  const shared = readJson(root, '.claude/settings.json');
  const localCounts = countClaudeTelemetry(local.value, ownership.commands, ownership);
  const sharedCounts = countClaudeTelemetry(shared.value, ownership.commands, ownership);
  const current = localCounts.current === 1 && localCounts.stale === 0 && sharedCounts.authenticated === 0;
  if (!enabled) {
    return current || localCounts.authenticated > 0 || sharedCounts.authenticated > 0
      ? {
          available: false,
          degraded: true,
          state: 'off in config; preserved hook is inert and needs manual removal from existing settings',
        }
      : { available: false, degraded: false, state: 'off in config' };
  }
  const workspace = workspacePathDisposition(root, '.claude/settings.local.json');
  if (workspace.unknown) return { available: false, degraded: true, state: workspace.reason };
  if (workspace.tracked) {
    return { available: false, degraded: true, state: 'not wired because local settings are tracked' };
  }
  if (!local.exists) return { available: false, degraded: false, state: 'local settings are missing; run "plumb init"' };
  if (local.invalid) {
    return {
      available: false,
      degraded: true,
      state: `existing settings preserved; manual refresh required (invalid JSON: ${local.reason})`,
    };
  }
  if (shared.invalid) {
    return {
      available: false,
      degraded: true,
      state: `existing shared settings preserved; manual refresh required (invalid JSON: ${shared.reason})`,
    };
  }
  return current
    ? { available: true, degraded: false, state: 'Claude PostToolUse capture wired locally' }
    : {
        available: false,
        degraded: true,
        state: 'PostToolUse hook not wired locally; existing settings preserved; manual refresh required',
      };
}

/**
 * Codex's hook health, with one honest asymmetry.
 *
 * Every other tool runs what it finds in its settings. Codex will not run a
 * repository hook until the owner trusts it by hash through `/hooks`, and
 * nothing on disk records that they did — the trust store is Codex's, not
 * ours. So the best this can ever report is "written and correct", never
 * "running". Saying "wired" would be the claim this project exists to refuse.
 */
function codexHealth(root, commands, ownership) {
  const workspace = workspacePathDisposition(root, CODEX_HOOKS_FILE);
  if (workspace.unknown) return { healthy: false, degraded: true, state: workspace.reason };
  const settings = readJson(root, CODEX_HOOKS_FILE);
  if (!settings.exists) {
    return workspace.tracked
      ? { healthy: false, degraded: true, state: 'not wired because the hooks file path is tracked but missing' }
      : { healthy: false, state: 'hooks file is missing' };
  }
  if (settings.invalid) {
    return {
      healthy: false,
      degraded: true,
      state: `existing hooks preserved; manual refresh required (invalid JSON: ${settings.reason})`,
    };
  }
  const counts = countCodexHooks(settings.value, commands, ownership);
  const healthy = counts.current >= 1 && counts.stale === 0;
  return {
    healthy,
    degraded: !healthy,
    trustPending: healthy,
    state: healthy
      ? 'hooks file written and current (Codex runs it only once you trust it: /hooks)'
      : counts.stale > 0
        ? `${counts.stale} authenticated stale hook command(s); existing hooks preserved; manual refresh required`
        : 'SessionStart hook not written; existing hooks preserved; manual refresh required',
  };
}

function cursorHealth(root, commands, ownership) {
  const workspace = workspacePathDisposition(root, CURSOR_HOOKS_FILE);
  if (workspace.unknown) return { healthy: false, degraded: true, state: workspace.reason };
  const settings = readJson(root, CURSOR_HOOKS_FILE);
  if (!settings.exists) {
    return workspace.tracked
      ? { healthy: false, degraded: true, state: 'not wired because the hooks file path is tracked but missing' }
      : { healthy: false, state: 'hooks file is missing' };
  }
  if (settings.invalid) {
    return {
      healthy: false,
      degraded: true,
      state: `existing hooks preserved; manual refresh required (invalid JSON: ${settings.reason})`,
    };
  }
  const counts = countCursorHooks(settings.value, commands, ownership);
  const healthy = counts.current >= 1 && counts.stale === 0 && settings.value?.version === 1;
  return {
    healthy,
    degraded: !healthy,
    // True even when everything is wired correctly, so it is not phrased as a
    // fault: local sessions are governed by mechanism, cloud ones are not.
    cloudGap: healthy,
    state: healthy
      ? 'wired locally (Cursor cloud agents do not run sessionStart, so a cloud session is governed only by the alwaysApply rule)'
      : settings.value?.version !== 1
        ? 'existing hooks preserved; manual refresh required (Cursor requires "version": 1)'
        : counts.stale > 0
          ? `${counts.stale} authenticated stale hook command(s); existing hooks preserved; manual refresh required`
          : 'sessionStart hook not wired locally; existing hooks preserved; manual refresh required',
  };
}

function geminiHealth(root, commands, ownership) {
  const workspace = workspacePathDisposition(root, '.gemini/settings.json');
  if (workspace.unknown) return { healthy: false, degraded: true, state: workspace.reason };
  if (workspace.tracked) return { healthy: false, degraded: true, state: 'not wired because workspace settings are tracked' };
  const settings = readJson(root, '.gemini/settings.json');
  if (!settings.exists) return { healthy: false, state: 'workspace settings are missing' };
  if (settings.invalid) {
    return {
      healthy: false,
      degraded: true,
      state: `existing settings preserved; manual refresh required (invalid JSON: ${settings.reason})`,
    };
  }
  const counts = countGeminiHooks(settings.value, commands, ownership);
  const healthy = counts.current === 1 && counts.stale === 0;
  return {
    healthy,
    degraded: !healthy,
    state: healthy
      ? 'wired locally'
      : counts.stale > 0
        ? `${counts.stale} authenticated stale hook command(s); existing settings preserved; manual refresh required`
        : 'SessionStart hook not wired locally; existing settings preserved; manual refresh required',
  };
}
