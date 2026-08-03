import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { stamp } from './time.mjs';
import { appendEvent } from './events.mjs';
import { inertAttentionField, parseAttention } from './runs.mjs';
import { readFileSnapshot, safeAppendFile, safeReadFile } from './safe-fs.mjs';
import { withRunControlFence } from './run-control.mjs';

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
export function answerAttention(
  dir,
  {
    entryId = '',
    question,
    answer,
    by = 'owner',
    via = 'cli',
    now = Date.now(),
    beforeCommit,
    controlFence = null,
    fenceWaitMs = 1_000,
  },
) {
  const file = join(dir, 'ATTENTION.md');
  if (!String(answer ?? '').trim()) throw new Error('an answer with no content authorizes nothing');
  const questionText = inertAttentionField(question, 'attention question', { required: true });
  const exactId = inertAttentionField(entryId, 'attention entry identity');
  const answerText = inertAttentionField(answer, 'answer', { required: true });
  const answeredBy = inertAttentionField(by, 'ANSWERED BY', { required: true });
  const answeredVia = inertAttentionField(via, 'ANSWERED VIA', { required: true });

  const result = withRunControlFence(
    dir,
    { holder: controlFence, actor: 'attention-answer', waitMs: fenceWaitMs },
    () => {
      if (!existsSync(file)) throw new Error('no ATTENTION.md in this run — there is nothing to answer');
      const snapshot = readFileSnapshot(dir, file, { encoding: 'utf8' });
      const text = snapshot.text;
      const entries = parseAttention(text);
      const target = exactId
        ? entries.find(
            (entry) => !entry.answered && entry.entryId === exactId && entry.question === questionText,
          )
        : entries.find((entry) => !entry.answered && matches(entry.question, questionText));
      if (!target) {
        throw new Error(
          `no open entry matches ${JSON.stringify(questionText)}${exactId ? ` with identity ${JSON.stringify(exactId)}` : ''}. Open questions: ` +
            (entries.filter((entry) => !entry.answered).map((entry) => entry.question).join(' | ') || '(none)'),
        );
      }

      // Answers append by exact identity instead of replacing the attention
      // ledger, so a direct or older writer cannot lose a newly appended stop.
      const block =
        `\n<!-- plumbline:answer ${target.entryId} -->\n` +
        `  ANSWERED: ${answerText}\n` +
        `  ANSWERED BY: ${answeredBy}\n` +
        `  ANSWERED AT: ${stamp(new Date(now))}\n` +
        `  ANSWERED VIA: ${answeredVia}\n`;
      beforeCommit?.();
      safeAppendFile(dir, file, block);
      return {
        entryId: target.entryId,
        question: target.question,
        answer: answerText,
        by: answeredBy,
        via: answeredVia,
      };
    },
  );
  appendEvent(dir, {
    verb: 'attention',
    actor: answeredBy,
    agentId: answeredBy === 'owner' ? 'owner' : 'main',
    object: 'answered',
    detail: result.question,
  });
  return result;
}

/** Every entry that carries a recorded answer. */
export function answeredEntries(dir) {
  const file = join(dir, 'ATTENTION.md');
  if (!existsSync(file)) return [];
  return parseAttention(safeReadFile(dir, file, { encoding: 'utf8' }))
    .filter((entry) => entry.answered)
    .map((entry) => ({
      level: entry.level,
      question: entry.question,
      answer: entry.answer,
      by: entry.answeredBy,
      at: entry.answeredAt,
      via: entry.answeredVia,
    }));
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
