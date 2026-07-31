import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PACKAGE_ROOT } from './paths.mjs';

export const BEGIN = '<!-- plumbline:begin — managed block, edits here are overwritten -->';
export const END = '<!-- plumbline:end -->';

/**
 * Insert or replace the managed block inside a file we do not own.
 *
 * Integrating into an existing project means every root file may already carry
 * the owner's words. We only ever touch the region between our markers; if the
 * file exists and has no markers, the block is appended and the existing text
 * is left exactly as it was.
 */
export function upsertBlock(file, block) {
  const managed = `${BEGIN}\n${block.trimEnd()}\n${END}\n`;
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, managed);
    return 'created';
  }
  const current = readFileSync(file, 'utf8');
  const start = current.indexOf(BEGIN);
  const end = current.indexOf(END);
  if (start !== -1 && end !== -1 && end > start) {
    const next = `${current.slice(0, start)}${managed}${current.slice(end + END.length).replace(/^\n/, '')}`;
    if (next === current) return 'unchanged';
    writeFileSync(file, next);
    return 'updated';
  }
  const separator = current.endsWith('\n') ? '\n' : '\n\n';
  writeFileSync(file, `${current}${separator}${managed}`);
  return 'appended';
}

export function bridgeBlock({ home, tool }) {
  const readingChain = [
    `1. \`${home}/core/\` — the managed rule surface. Read every file; they apply together.`,
    `2. \`${home}/project/\` — this project's own rules (stack, domain, conventions).`,
    `3. \`${home}/WORKFLOW.md\` — how autonomous and long-running work is governed.`,
    `4. \`plumbline.config.json\` — current mode, watchdog state, budgets, gates. Read it; never edit it.`,
  ];
  const preamble =
    tool === 'claude'
      ? 'Claude Code entry point.'
      : tool === 'cursor'
        ? 'Cursor rule bridge.'
        : 'Entry point for AI coding agents (Codex CLI, Cursor, Kimi, Gemini CLI, and any tool that reads AGENTS.md).';

  return [
    '## Governance (Plumbline)',
    '',
    `${preamble} This block is a bridge: the rules live in the files below.`,
    'Read them from disk at the start of every session and after every resume or',
    'compaction. Never act on a remembered version of a rule.',
    '',
    ...readingChain,
    '',
    'Print the current session digest at any time:',
    '',
    '```bash',
    'plumb context',
    '```',
    '',
    `Workflow prompts live in \`${home}/commands/\`. If this tool has slash`,
    'commands they are already installed for it; if not, read the matching file',
    'and follow it. `plumb-run` starts governed work, `plumb-resume` continues an',
    'unfinished run, `plumb-check` verifies, `plumb-attention` escalates,',
    '`plumb-done` closes a run out, `plumb-status` reports.',
    '',
    `Specialised roles live in \`${home}/agents/\`. If this tool supports`,
    'subagents they are already installed for it; if not, read the role file and',
    'adopt it. `orchestrator` is the role *this* session holds — it is the',
    'accountable parent of a run and is never spawned as a worker. The rest are',
    'workers: explorer, planner, implementer, reviewer, security-reviewer,',
    'verifier, debugger. The reviewer must never review its own work.',
    '',
    'Non-negotiable regardless of task: no unauthorized bypassing of hooks,',
    'branch protection, or permission checks; no secrets or private data in',
    'git; report a check as passing only when its command ran here and',
    'succeeded; escalate owner-gated decisions instead of guessing.',
  ].join('\n');
}

/**
 * The hook command, deliberately resolved locally rather than through the
 * registry.
 *
 * A `SessionStart` hook runs constantly, so it must not need the network, and it
 * must not resolve a bare package name — both `plumbline` and `plumb` are taken
 * on npm by unrelated projects, and a governance hook that could execute a
 * stranger's package is worse than no hook. Prefer the installed path, fall back
 * to whatever `plumb` is on PATH for global installs.
 */
export const HOOK_MARKER = 'plumb.mjs context';
export const GUARD_MARKER = 'plumb.mjs guard stop';

/**
 * Build a session-hook command that will actually run in *this* project.
 *
 * Plumbline is installed one of three ways, and a hook that assumes the wrong
 * one fails silently — the digest never fires and the project is ungoverned
 * while looking governed, which is the exact failure this tool exists to
 * prevent. So the command is computed at install time from what is really
 * reachable, and always keeps a PATH fallback for a global install.
 *
 * A bare package name is never used: both `plumbline` and `plumb` on npm
 * belong to unrelated projects, and a governance hook must not be able to
 * execute a stranger's package.
 */
/**
 * How an agent should invoke this CLI from inside *this* project.
 *
 * The owner should be able to type an ordinary prompt into any tool and have
 * governed work start — no CLI syntax required of them. That only holds if the
 * agent knows a command that actually resolves here, so the digest prints this
 * rather than assuming `plumb` is on PATH.
 */
export function cliCommand(root) {
  const quote = (p) => (/[\s"']/.test(p) ? `"${p}"` : p);
  const local = join(root, 'node_modules', '@numanibnmazid', 'plumbline', 'bin', 'plumb.mjs');
  if (existsSync(local)) return 'node node_modules/@numanibnmazid/plumbline/bin/plumb.mjs';
  const own = join(PACKAGE_ROOT, 'bin', 'plumb.mjs');
  if (existsSync(own)) return `node ${quote(own)}`;
  return 'plumb';
}

export function contextCommand(root, { win = process.platform === 'win32' } = {}) {
  const quote = (p) => (/[\s"']/.test(p) ? `"${p}"` : p);
  // `2>/dev/null` is meaningless on Windows and would be passed to node as a
  // literal argument. `||` is valid in both cmd and POSIX shells, so only the
  // redirect is platform-specific.
  const quiet = win ? '' : ' 2>/dev/null';

  // 1. A dependency of the project: relative, so it works for every teammate.
  const local = join(root, 'node_modules', '@numanibnmazid', 'plumbline', 'bin', 'plumb.mjs');
  if (existsSync(local)) {
    return `node node_modules/@numanibnmazid/plumbline/bin/${HOOK_MARKER}${quiet} || plumb context`;
  }

  // 2. Running from a clone: point at that clone by absolute path. Machine
  //    specific by nature, which is why the PATH fallback stays.
  const own = join(PACKAGE_ROOT, 'bin', 'plumb.mjs');
  if (existsSync(own)) {
    return `node ${quote(own)} context${quiet} || plumb context`;
  }

  // 3. Nothing resolvable here; rely on PATH.
  return 'plumb context';
}

/**
 * Recognise a hook this tool wrote in any released form, so an upgrade replaces
 * its own stale entry instead of stacking a second one beside it. Matching on
 * "plumbline" plus "context" catches the older `npx plumbline context` shape
 * without touching hooks the owner wrote.
 */
function isOurHook(entry) {
  const text = JSON.stringify(entry ?? '');
  return text.includes('context') && (text.includes('plumbline') || text.includes('plumb context'));
}

/** The Stop-hook command, resolved the same way the session hook is. */
export function guardCommand(root, which = 'stop') {
  return contextCommand(root).split(' context')[0].concat(` guard ${which}`);
}

/**
 * Every hook the guard switch installs.
 *
 * Behind one switch on purpose: a hook that can refuse to finish is not
 * something to turn on in someone's project piecemeal, and switching the guard
 * off must remove all of them rather than leave some installed and inert.
 */
export const GUARD_HOOKS = [
  { event: 'Stop', which: 'stop' },
  { event: 'TaskCompleted', which: 'task-completed' },
  { event: 'TeammateIdle', which: 'teammate-idle' },
];

function isOurGuard(entry) {
  return /guard (stop|task-completed|teammate-idle)/.test(JSON.stringify(entry ?? ''));
}

export function wireClaude(root, { guard = false } = {}) {
  const file = join(root, '.claude', 'settings.json');
  const settings = readJson(file) ?? {};
  settings.hooks ??= {};

  // The guard can refuse to end a turn, so switching it off must actually
  // remove the hook rather than leave it installed and inert.
  for (const { event, which } of GUARD_HOOKS) {
    const existingHooks = Array.isArray(settings.hooks[event]) ? settings.hooks[event] : [];
    const foreign = existingHooks.filter((entry) => !isOurGuard(entry));
    if (guard) {
      settings.hooks[event] = [...foreign, { hooks: [{ type: 'command', command: guardCommand(root, which) }] }];
    } else if (foreign.length > 0) {
      settings.hooks[event] = foreign;
    } else {
      delete settings.hooks[event];
    }
  }
  const existing = Array.isArray(settings.hooks.SessionStart) ? settings.hooks.SessionStart : [];
  const foreign = existing.filter((entry) => !isOurHook(entry));
  const current = existing.filter(isOurHook);
  const command = contextCommand(root);
  const alreadyCurrent = current.length === 1 && JSON.stringify(current[0]).includes(command);

  settings.hooks.SessionStart = [...foreign, { hooks: [{ type: 'command', command }] }];
  writeJson(file, settings);
  return alreadyCurrent ? 'unchanged' : current.length > 0 ? 'updated' : 'wired';
}

export function wireGemini(root) {
  const file = join(root, '.gemini', 'settings.json');
  const settings = readJson(file) ?? {};
  const context = settings.context ?? {};
  const names = new Set(Array.isArray(context.fileName) ? context.fileName : []);
  names.add('AGENTS.md');
  settings.context = { ...context, fileName: [...names] };
  settings.hooks ??= {};
  const existing = Array.isArray(settings.hooks.SessionStart) ? settings.hooks.SessionStart : [];
  settings.hooks.SessionStart = [
    ...existing.filter((entry) => !isOurHook(entry)),
    {
      hooks: [
        { name: 'plumbline-governance', type: 'command', command: contextCommand(root), timeout: 10000 },
      ],
    },
  ];
  writeJson(file, settings);
  return 'wired';
}

export function wireCursor(root, home) {
  const file = join(root, '.cursor', 'rules', 'plumbline.mdc');
  mkdirSync(dirname(file), { recursive: true });
  const body = [
    '---',
    'description: Discover this project\'s canonical agent rules',
    'alwaysApply: true',
    '---',
    '',
    bridgeBlock({ home, tool: 'cursor' }),
    '',
  ].join('\n');
  writeFileSync(file, body);
  return 'wired';
}

function readJson(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(
      `${file} is not valid JSON, so it cannot be merged safely. Fix or move it, then rerun. (${error.message})`,
    );
  }
}

function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}
