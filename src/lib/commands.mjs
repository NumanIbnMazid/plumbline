import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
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
    nodePath = realpathSync(nodeCandidate);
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
