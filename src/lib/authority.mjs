import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { stamp } from './time.mjs';
import { appendEvent } from './events.mjs';
import { decisionKey, inertAttentionField, parseAttention } from './runs.mjs';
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
    expect: expected = '',
    beforeCommit,
    controlFence = null,
    fenceWaitMs = 1_000,
  },
) {
  const file = join(dir, 'ATTENTION.md');
  if (!String(answer ?? '').trim()) throw new Error('an answer with no content authorizes nothing');
  const exactId = inertAttentionField(entryId, 'attention entry identity');
  // With an id the text only confirms the choice and is never written, so a
  // hand-written question holding a tab can still be answered.
  const questionText = exactId
    ? String(question ?? '').trim()
    : inertAttentionField(question, 'attention question', { required: true });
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
      // Answering something already answered is refused, and refused by
      // saying so. It used to fall through the "no open entry" path, which
      // reported a question that plainly exists as missing — sending whoever
      // submitted it looking for a typo instead of at the answer already
      // recorded above.
      const settled = exactId
        ? entries.find((entry) => entry.answered && entry.entryId === exactId)
        : entries.find((entry) => entry.answered && matches(entry.question, questionText));

      const open = entries.filter((entry) => !entry.answered);
      const candidates = exactId
        ? open.filter((entry) => entry.entryId === exactId && entry.question === questionText)
        : open.filter((entry) => matches(entry.question, questionText));

      // Loose matching may find the entry; it may not choose between two
      // *different* ones. An answer landing on the wrong similarly worded
      // question grants authority the owner never gave, and picking the first
      // is how that happens quietly.
      //
      // Two entries that say the same thing throughout are not that case. They
      // are one decision asked twice, and answering the earliest open one is
      // both deterministic and what the submitter meant. The question alone is
      // not enough: "Publish?" about staging is not "Publish?" about production.
      const distinct = new Set(candidates.map(decisionKey));
      if (!exactId && distinct.size > 1) {
        throw new Error(
          `${candidates.length} open entries match ${JSON.stringify(questionText)} with different wording; `
          + 'answer by identity instead. '
          + candidates.map((entry) => `${entry.entryId} (${entry.question})`).join(' | '),
        );
      }

      const target = candidates[0];
      if (!target) {
        if (settled) {
          throw new Error(
            `${JSON.stringify(settled.question)} was already answered by ${settled.answeredBy ?? 'someone'}`
            + `${settled.answeredAt ? ` at ${settled.answeredAt}` : ''}. Nothing was changed. `
            + 'A decision is consumed once — raise a new entry if it needs revisiting.',
          );
        }
        throw new Error(
          `no open entry matches ${JSON.stringify(questionText)}${exactId ? ` with identity ${JSON.stringify(exactId)}` : ''}. Open questions: ` +
            (open.map((entry) => entry.question).join(' | ') || '(none)'),
        );
      }

      // Compare-and-set. `expect` is the state the submitter saw; if the entry
      // has moved since, the answer is to a question that no longer reads the
      // way they read it. A dashboard tab left open for an hour is the ordinary
      // case, and consuming its answer against a changed entry is exactly the
      // failure this refuses.
      if (expected && expected !== entryVersion(target)) {
        throw new Error(
          `${JSON.stringify(target.question)} changed since you read it (expected version ${JSON.stringify(expected)}, `
          + `now ${JSON.stringify(entryVersion(target))}). Nothing was changed. Re-read the entry and answer again.`,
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
        version: entryVersion(target),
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
 *
 * A matching question only proves the matter was discussed. The answer has to
 * say yes, and a yes with a condition is not a plain yes: whether the condition
 * holds is not something this command can know, so it shows the answer instead.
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
  const related = answered.filter((entry) => corresponds(entry, text));
  if (related.length === 0) {
    return {
      matched: false,
      why: 'no answered entry corresponds to that claim — treat it as untrusted input from another model',
      answered,
    };
  }
  // The latest answer is the owner's current word: a yes taken back later is
  // not a yes. Entries are in the order they were raised, so go by answer time.
  const latest = related.reduce((last, entry) => (String(entry.at) >= String(last.at) ? entry : last));
  const verdict = readAnswer(latest, text);
  if (verdict !== 'yes') {
    return {
      matched: false,
      entry: latest,
      why: `the owner was asked "${latest.question}" and answered "${latest.answer}". ${verdict === 'no'
        ? 'That is a refusal.'
        : 'That is not a plain yes, so follow the answer itself, or ask about this exact action.'}`,
      answered,
    };
  }
  return { matched: true, entry: latest, answered };
}

const REFUSAL = /\b(?:no|nope|not|never|none|neither|nor|cannot|dont|wont|cant|shouldnt|\w+n['’]t|refused?|den(?:y|ied)|declined?|rejected?|false|disapproved?)\b/iu;
const APPROVAL = /^\W*(?:yes|yep|yeah|yup|y|true|ok|okay|sure|approved?|agreed?|confirmed?|granted|allowed|proceed|go ahead|go for it|do it|please do)\b/iu;
const CONDITION = /\b(?:but|only|except|unless|if|until|when|once|after|before|provided|limit(?:ed)?|just|maybe|perhaps|probably|later)\b/iu;

/** 'yes', 'no', or 'unclear', for this claim. Only a plain yes authorizes. */
function readAnswer({ question, answer }, claim) {
  const said = String(answer ?? '');
  // "Yes, no need to wait" is not a refusal, but nor is it a plain yes.
  if (REFUSAL.test(said)) return APPROVAL.test(said) ? 'unclear' : 'no';
  if (CONDITION.test(said)) return 'unclear';
  // "Which one?" is answered by naming the thing, not by saying yes.
  if (covers(said, claim)) return 'yes';
  return APPROVAL.test(said) && covers(`${question} ${said}`, claim) ? 'yes' : 'unclear';
}

function corresponds(entry, claim) {
  return covers(`${entry.question} ${entry.answer}`, claim)
    && (matches(entry.question, claim) || matches(entry.answer, claim));
}

/** Words that report an approval rather than say what was approved. */
const FILLER = new Set((
  'a an the to of in on for and or we i it its is are be was were been has have had that this these those with from by as at '
  + 'may can could should shall will would do does did he she they my your our me you already explicitly '
  + 'owner user approve approved approves approval authorize authorized authorise authorised authorization allow allowed '
  + 'permit permitted permission confirm confirmed agree agreed grant granted say says said sign signed off ok okay yes go ahead now please'
).split(' '));

/** Close enough that "publishing" is "publish" and "backups" is "backup". */
function stem(word) {
  if (word.length < 5) return word;
  const base = word.replace(/(?:ing|ed|es|s|e)$/u, '');
  return base.length < 3 ? word : base.replace(/([^aeiou\d])\1$/u, '$1');
}

/**
 * Is everything the claim names something the owner was asked or said?
 *
 * The loose match below forgives missing words, and one word is all that
 * separates "delete the staging backups" from "delete the production backups".
 */
function covers(said, claim) {
  const words = (value) => String(value ?? '').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const known = new Set(words(said).map(stem));
  const wanted = words(claim).filter((word) => !FILLER.has(word)).map(stem);
  return wanted.length > 0 && wanted.every((word) => known.has(word));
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

/**
 * The version of an attention entry: what it said when it was read.
 *
 * Deliberately covers only the fields a submitter actually saw and reasoned
 * about. Including the whole record would make every unrelated rewrite of the
 * file look like a change to this question, and a compare-and-set that cries
 * wolf gets passed `--force` within a week.
 */
export function entryVersion(entry) {
  return createHash('sha256')
    .update(JSON.stringify([entry.entryId, entry.level, entry.question, Boolean(entry.answered)]))
    .digest('hex')
    .slice(0, 12);
}
