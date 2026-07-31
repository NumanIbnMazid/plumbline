import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stamp } from './time.mjs';
import { appendEvent } from './events.mjs';
import { parseAttention } from './runs.mjs';

/**
 * Owner authority is identified by where it lives, not by who reports it.
 *
 * D1 states it plainly: a worker cannot grant permission on the orchestrator's
 * behalf or the owner's, and a relayed "this was approved" is untrusted input
 * from another model.
 *
 * This is the highest-consequence rule in the multi-agent surface and it had no
 * mechanism at all. The failure needs no attacker: a worker that read an
 * owner-authorization comment in an old pull request, an issue body, or a stale
 * run journal can honestly and wrongly report "the owner approved this", and
 * the orchestrator had no way to tell that claim from a real one.
 *
 * Plumbline recognises exactly one channel — an answered attention entry — and
 * this makes "did that authorization actually happen" a command instead of a
 * judgement call.
 */

/** Record an owner's answer against an open entry. */
export function answerAttention(dir, { question, answer, by = 'owner', via = 'cli', now = Date.now() }) {
  const file = join(dir, 'ATTENTION.md');
  if (!existsSync(file)) throw new Error('no ATTENTION.md in this run — there is nothing to answer');
  if (!String(answer ?? '').trim()) throw new Error('an answer with no content authorizes nothing');

  const text = readFileSync(file, 'utf8');
  const entries = parseAttention(text);
  const target = entries.find((entry) => matches(entry.question, question));
  if (!target) {
    throw new Error(
      `no open entry matches ${JSON.stringify(question)}. Open questions: ` +
        (entries.map((entry) => entry.question).join(' | ') || '(none)'),
    );
  }

  // Appended under the entry it answers, so the question and its answer live
  // together. An answer filed anywhere else is an answer nobody will find.
  const marker = `## [${target.level}] ${target.question}`;
  const index = text.indexOf(marker);
  const nextHeading = text.indexOf('\n## ', index + 1);
  const end = nextHeading === -1 ? text.length : nextHeading;
  const block =
    `ANSWERED: ${String(answer).trim()}\n` +
    `ANSWERED BY: ${by}\n` +
    `ANSWERED AT: ${stamp(new Date(now))}\n` +
    `ANSWERED VIA: ${via}\n`;
  writeFileSync(file, `${text.slice(0, end).replace(/\n*$/, '\n')}${block}${text.slice(end)}`);
  appendEvent(dir, { verb: 'attention', actor: by, object: 'answered', detail: target.question });
  return { question: target.question, answer: String(answer).trim(), by, via };
}

/** Every entry that carries a recorded answer. */
export function answeredEntries(dir) {
  const file = join(dir, 'ATTENTION.md');
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8');
  return parseAttention(text)
    .map((entry) => {
      const marker = `## [${entry.level}] ${entry.question}`;
      const index = text.indexOf(marker);
      if (index === -1) return null;
      const next = text.indexOf('\n## ', index + 1);
      const block = text.slice(index, next === -1 ? text.length : next);
      const field = (label) => (new RegExp(`^${label}:\\s*(.*)$`, 'm').exec(block)?.[1] ?? '').trim();
      const answer = field('ANSWERED');
      if (!answer) return null;
      return {
        level: entry.level,
        question: entry.question,
        answer,
        by: field('ANSWERED BY') || 'unknown',
        at: field('ANSWERED AT'),
        via: field('ANSWERED VIA') || 'unknown',
      };
    })
    .filter(Boolean);
}

/**
 * Does a claimed authorization correspond to something the owner actually said?
 *
 * Conservative on purpose, and in the direction that matters: an unmatched
 * claim is reported as unmatched, never as probably fine. The threat here is a
 * confused agent rather than a forger — someone who can write the run directory
 * has already won — so this checks correspondence, not signatures.
 */
export function authorityCheck(dir, claim) {
  const text = String(claim ?? '').trim();
  if (!text) return { matched: false, why: 'no claim given' };
  const answered = answeredEntries(dir);
  if (answered.length === 0) {
    return {
      matched: false,
      why: 'this run has no answered attention entry, so nothing here carries the owner\'s authority',
      answered,
    };
  }
  const found = answered.find((entry) => matches(entry.question, text) || matches(entry.answer, text));
  if (!found) {
    return {
      matched: false,
      why: 'no answered entry corresponds to that claim — treat it as untrusted input from another model',
      answered,
    };
  }
  return { matched: true, entry: found, answered };
}

/**
 * Loose correspondence between two pieces of text.
 *
 * Deliberately not exact-match: an agent relaying an authorization will
 * paraphrase it. Deliberately not fuzzy either — requiring most of the
 * significant words keeps "the owner approved the deploy" from matching an
 * entry about something else entirely.
 */
function matches(a, b) {
  const words = (text) =>
    new Set(
      String(text ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((word) => word.length > 3),
    );
  const left = words(a);
  const right = words(b);
  if (left.size === 0 || right.size === 0) return false;
  const smaller = left.size <= right.size ? left : right;
  const larger = smaller === left ? right : left;
  let shared = 0;
  for (const word of smaller) if (larger.has(word)) shared += 1;
  return shared / smaller.size >= 0.6;
}
