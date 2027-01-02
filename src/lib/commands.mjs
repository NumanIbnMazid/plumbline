import { realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, join, sep } from 'node:path';
import { PACKAGE_ROOT } from './paths.mjs';

/**
 * Plain, owner-reviewable commands.
 *
 * Every command Plumbline writes into a tool's settings is exactly this: the
 * node binary that installed it, the absolute path to `bin/plumb.mjs`, and the
 * subcommand — one readable line an owner can audit in a diff. The previous
 * design routed every hook through a base64 eval bootstrap that re-hashed the
 * whole package on each invocation; it defended against a tampered checkout at
 * the cost of being unreviewable, expensive (the status line ran it every five
 * seconds), and a source of its own defect class. A hostile edit to this
 * package is out of scope by the same argument the code already made:
 * whoever can write these files has already won.
 */

function posixQuote(value) {
  if (/[\0-\x1f]/.test(value)) throw new Error('Command arguments cannot contain control characters.');
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

function cmdQuote(value) {
  if (/[\0-\x1f"%!]/.test(value)) throw new Error('Command argument cannot be represented safely for cmd.exe.');
  return `"${value}"`;
}

export function quoteCommand(values, win = process.platform === 'win32') {
  const quote = win ? cmdQuote : posixQuote;
  return values.map((value) => quote(String(value))).join(' ');
}

/**
 * The path to this Node that survives a package upgrade.
 *
 * Homebrew runs Node from `Cellar/<formula>/<version>/bin/node` and deletes
 * that directory on the next upgrade, so a hook naming it dies silently a few
 * weeks after install and every governed project loses its digest at once.
 * Homebrew also keeps `opt/<formula>` pointing at the current version. Use it
 * when it is the same binary right now.
 *
 * Derived from the canonical path alone, never from PATH: the result has to be
 * the same bytes from every shell, editor, and hook, because command health is
 * byte equality.
 */
export function stableNodePath(canonicalNode) {
  const match = /^(.*)[\\/]Cellar[\\/]([^\\/]+)[\\/][^\\/]+[\\/](.+)$/.exec(canonicalNode);
  if (!match) return canonicalNode;
  const candidate = join(match[1], 'opt', match[2], ...match[3].split(/[\\/]/));
  try {
    return realpathSync(candidate) === canonicalNode ? candidate : canonicalNode;
  } catch {
    return canonicalNode;
  }
}

/**
 * The identity a command set is built from: which node, which checkout.
 * Canonicalised so the same installation always produces the same bytes —
 * command health is byte equality against the recorded manifest.
 */
export function sourceIdentity(options = {}) {
  const nodeCandidate = options.nodePath ?? process.execPath;
  if (typeof nodeCandidate !== 'string' || !isAbsolute(nodeCandidate)) {
    throw new Error('Node executable must be an absolute path.');
  }
  let nodePath;
  let sourceRoot;
  try {
    nodePath = stableNodePath(realpathSync(nodeCandidate));
    sourceRoot = realpathSync(options.sourceRoot ?? PACKAGE_ROOT);
  } catch {
    throw new Error('Trusted Plumbline executable is missing or is not a file; refusing executable commands.');
  }
  if (!statSync(nodePath).isFile()) throw new Error('Trusted Node executable is not a file.');
  const sourceScript = join(sourceRoot, 'bin', 'plumb.mjs');
  try {
    if (!statSync(sourceScript).isFile()) throw new Error('not regular');
  } catch {
    throw new Error('Trusted Plumbline executable is missing or is not a file; refusing executable commands.');
  }
  return { nodePath, sourceRoot, sourceScript };
}

export function manualCliCommand(identity, { win = process.platform === 'win32' } = {}) {
  for (const [label, value] of [['Node executable', identity?.nodePath], ['Plumbline script', identity?.sourceScript]]) {
    if (typeof value !== 'string' || !isAbsolute(value)) throw new Error(`${label} must be an absolute path.`);
  }
  return quoteCommand([identity.nodePath, identity.sourceScript], win);
}

/** The quoted words of a command Plumbline wrote, or null for any other shape. */
function commandWords(command) {
  const text = String(command ?? '');
  const posix = /^'(?:[^']|'"'"')*'(?: '(?:[^']|'"'"')*')+$/;
  if (posix.test(text)) {
    return [...text.matchAll(/'((?:[^']|'"'"')*)'(?= |$)/g)].map((match) => match[1].replaceAll(`'"'"'`, "'"));
  }
  if (/^"[^"]*"(?: "[^"]*")+$/.test(text)) return [...text.matchAll(/"([^"]*)"/g)].map((match) => match[1]);
  return null;
}

function exists(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** v0.1.0 shell-fallback shape: `node /path/bin/plumb.mjs context 2>/dev/null || plumb context`. */
const V01_FALLBACK = /^node\s+(?:"([^"]+)"|'([^']+)'|(\S+))\s+context\s+2>\/dev\/null\s*\|\|\s*plumb\s+context$/;

function v01ScriptPath(command) {
  const match = V01_FALLBACK.exec(String(command ?? '').trim());
  if (!match) return null;
  const script = match[1] ?? match[2] ?? match[3] ?? '';
  if (!isAbsolute(script) || !script.endsWith(`${sep}bin${sep}plumb.mjs`)) return null;
  return script;
}

/**
 * Is this a command an earlier Plumbline installation wrote?
 *
 * The manifest remembers only the latest command set, so after `init` records
 * a new Node, the hooks naming the old one looked like somebody else's, and
 * `plumb wire` added a second hook beside each dead one. This recognises them
 * by exact shape: node, `bin/plumb.mjs`, and an argument list Plumbline itself
 * writes — plus the v0.1.0 `node <path>/bin/plumb.mjs context 2>/dev/null || plumb context`
 * fallback shape. The script must be this checkout, or one that no longer exists.
 *
 * It licenses *replacing* a leftover in a change the owner is shown, never
 * trusting or running one.
 */
export function isLeftoverCommand(command, identity) {
  const legacyScript = v01ScriptPath(command);
  if (legacyScript) return legacyScript === identity?.sourceScript || !exists(legacyScript);
  const words = commandWords(command);
  if (!words || words.length < 3) return false;
  const [node, script, ...args] = words;
  if (!isAbsolute(node) || !/^node(?:\.exe)?$/i.test(basename(node))) return false;
  if (!isAbsolute(script) || !script.endsWith(`${sep}bin${sep}plumb.mjs`)) return false;
  if (script !== identity?.sourceScript && exists(script)) return false;
  return knownArguments().has(args.join('\0'));
}

/** The first file a recorded hook command needs that is no longer there. */
export function missingCommandFile(command) {
  const legacyScript = v01ScriptPath(command);
  if (legacyScript) return exists(legacyScript) ? null : legacyScript;
  const words = commandWords(command);
  if (!words) return null;
  return words.slice(0, 2).find((path) => isAbsolute(path) && !exists(path)) ?? null;
}

let argumentsWritten = null;
function knownArguments() {
  if (argumentsWritten) return argumentsWritten;
  const set = plainCommandSet({ nodePath: '/n', sourceRoot: '/s', sourceScript: '/s/bin/plumb.mjs' }, { win: false });
  const flat = [];
  const walk = (value) => (typeof value === 'string' ? flat.push(value) : Object.values(value).forEach(walk));
  walk(set);
  argumentsWritten = new Set(flat.map((command) => commandWords(command).slice(2).join('\0')));
  return argumentsWritten;
}

/** Every automatic command Plumbline wires, in one authoritative set. */
export function plainCommandSet(identity, { win = process.platform === 'win32' } = {}) {
  const command = (args) => quoteCommand([identity.nodePath, identity.sourceScript, ...args], win);
  return {
    claudeContext: command(['context']),
    // Gemini and Codex both want the digest wrapped in a hook-output envelope,
    // and today the two envelopes are byte-identical. They still get separate
    // flags, because the flag names the tool's contract rather than the shape
    // that currently satisfies it: if either vendor changes its envelope, that
    // is a one-line change here instead of a manifest migration.
    geminiContext: command(['context', '--format', 'gemini-hook']),
    codexContext: command(['context', '--format', 'codex-hook']),
    // Cursor's envelope is genuinely different — a top-level `additional_context`
    // rather than the `hookSpecificOutput` wrapper — so this flag is not a
    // naming courtesy like the other two.
    cursorContext: command(['context', '--format', 'cursor-hook']),
    // Cursor cannot block a stop with an exit code. It reads JSON, and its one
    // lever is a follow-up message it submits as the next turn.
    cursorStop: command(['guard', 'stop', '--format', 'cursor-hook']),
    statusLine: command(['status-line']),
    telemetry: {
      claudePostToolUse: command([
        'event',
        'ingest',
        '--format',
        'claude-post-tool-use',
        '--stdin',
        '--best-effort',
      ]),
    },
    guards: {
      Stop: command(['guard', 'stop']),
      TaskCompleted: command(['guard', 'task-completed']),
      TeammateIdle: command(['guard', 'teammate-idle']),
    },
  };
}

/**
 * The marker the retired eval-bootstrap commands carried. Kept only to
 * recognise a leftover from that era in existing settings, so the repair hint
 * can say "replace it with the plain command" instead of misreporting it as
 * the owner's own wiring. Never written into anything new.
 */
export const LEGACY_BOOTSTRAP_MARKER = 'PLUMBLINE_RUNTIME_SHA256';
