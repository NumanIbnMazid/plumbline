import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { dayStamp, stamp } from './time.mjs';
import { appendEvent, liveAgents, readEvents } from './events.mjs';
import { checkpointStaleness, modePolicy } from './modes.mjs';
import { describeLock } from './lock.mjs';
import { inspectSafePath, readBoundFile, safeAppendFile } from './safe-fs.mjs';
import { withRunControlFence } from './run-control.mjs';
import { readConfig } from './config.mjs';
import { desktopNotice } from './notify.mjs';

// Re-exported so every existing caller keeps one import for run state, and so
// the timestamp format cannot fork between the modules that write run files.
export { dayStamp, stamp };
export { appendEvent, liveAgents, readEvents };

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const FINDING_METADATA = /^<!-- plumbline:finding (\{[^\r\n]*\}) -->\r?\n/;

/** The commit HEAD points at, or null outside a git repository. */
function headCommit(root) {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null;
  } catch {
    return null;
  }
}

/**
 * A new run is attended until something says otherwise.
 *
 * The default used to be M2, so every run an owner started by talking to an
 * agent claimed to be unattended and then warned, in every `status`, that it
 * had no supervisor. The warning was correct about the manifest and wrong
 * about the world, which is the worst kind: it trained the owner to skip a
 * line that means something real when a genuinely unattended run trips it.
 * `plumb watch` promotes the run to M2 when it takes the lock, because that
 * is the moment unattended actually becomes true; `--mode` still wins.
 */
export function createRun(paths, { slug, ticket = '', goal = '', mode = 'M0', ceilings }) {
  if (!SLUG.test(slug)) {
    throw new Error('run slug must be lowercase kebab-case, e.g. export-hardening');
  }
  if (!['M0', 'M1', 'M2'].includes(mode)) {
    throw new Error('run mode must be M0, M1, or M2');
  }
  if (!goal.trim()) {
    throw new Error('a run needs a goal — an unnamed run cannot be resumed by a stranger');
  }
  const runId = `${dayStamp()}-${slug}`;
  const dir = join(paths.runs, runId);
  if (existsSync(dir)) {
    throw new Error(`run already exists: ${runId} (pick another slug)`);
  }
  mkdirSync(dir, { recursive: true });

  const manifest = {
    runId,
    mode,
    ticket,
    goal,
    started: stamp(),
    ceilings: {
      maxCostUsd: ceilings?.maxCostUsd ?? 25,
      maxHours: ceilings?.maxHours ?? 8,
      maxIterations: ceilings?.maxIterations ?? 40,
    },
    windDownAtPct: ceilings?.windDownPct ?? 80,
    // Where the tree stood when the run opened. Without it, "what did this run
    // change" has no answer after the fact — only "what is uncommitted right
    // now", which is a different and much less useful question. Best effort:
    // a project need not be a git repository.
    baseCommit: headCommit(paths.root),
    models: { planningReview: 'frontier', implementation: 'mid', mechanical: 'cheap' },
  };
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  writeFileSync(
    join(dir, 'checkpoint.md'),
    [
      '## Goal',
      `${goal}${ticket ? ` (${ticket})` : ''}`,
      '',
      '## Done',
      '',
      '## In flight',
      '',
      '## Not started',
      '- (fill in during planning)',
      '',
      '## Findings',
      '',
      '## Assumptions',
      '',
      '## Resume here',
      'Read the rule surface from disk, then take the first "Not started" item.',
      '',
    ].join('\n'),
  );
  writeFileSync(join(dir, 'journal.md'), `# Run journal — ${runId}\n${stamp()} run created (${mode})\n`);
  writeFileSync(join(dir, 'budget.jsonl'), '');
  writeFileSync(join(dir, 'verification.jsonl'), '');
  // A worker writes here before it returns, so the parent's death cannot orphan
  // an hour of research. Created up front because a directory an agent has to
  // remember to create is a directory that stays empty.
  mkdirSync(join(dir, 'findings'), { recursive: true });
  appendEvent(dir, { verb: 'spawn', object: runId, detail: `run created (${mode})` });
  return { runId, dir, manifest };
}

/**
 * What a worker found, written down before it answered.
 *
 * The name carries the role and the unit because that is what a reader wants to
 * scan — "what did the security reviewer say about the export unit" — and
 * because it makes a second write for the same work an obvious version rather
 * than a silent overwrite.
 */
export function writeFinding(dir, { role, unit, body }) {
  if (!SLUG.test(String(role ?? ''))) throw new Error('finding role must be lowercase kebab-case');
  if (!SLUG.test(String(unit ?? ''))) throw new Error('finding unit must be lowercase kebab-case');
  if (!String(body ?? '').trim()) throw new Error('a finding with no content is not a finding');
  const folder = join(dir, 'findings');
  mkdirSync(folder, { recursive: true });
  let name = `${role}-${unit}.md`;
  // Never overwrite: a second pass is a second finding, and losing the first
  // one would defeat the reason findings are files at all.
  for (let n = 2; existsSync(join(folder, name)); n += 1) name = `${role}-${unit}-${n}.md`;
  const metadata = JSON.stringify({ version: 1, role, unit });
  writeFileSync(join(folder, name), `<!-- plumbline:finding ${metadata} -->\n${String(body).trimEnd()}\n`);
  appendEvent(dir, { verb: 'finding', actor: role, object: unit, detail: `findings/${name}` });
  return { file: join(folder, name), name };
}

export function readFindings(dir) {
  const folder = join(dir, 'findings');
  if (!existsSync(folder)) return [];
  let safeFolder;
  try {
    safeFolder = inspectSafePath(dir, folder, { final: 'directory' }).target;
  } catch {
    return [];
  }
  const eventsByName = new Map();
  for (const event of readEvents(dir)) {
    if (
      event.verb !== 'finding' ||
      typeof event.actor !== 'string' ||
      typeof event.object !== 'string' ||
      !SLUG.test(event.actor) ||
      !SLUG.test(event.object)
    ) continue;
    const match = /^findings\/([^/]+\.md)$/.exec(event.detail ?? '');
    if (!match) continue;
    const identities = eventsByName.get(match[1]) ?? [];
    identities.push({ role: event.actor, unit: event.object });
    eventsByName.set(match[1], identities);
  }
  return readdirSync(safeFolder)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .flatMap((name) => {
      let inspected;
      let text;
      try {
        inspected = inspectSafePath(dir, join(folder, name), { final: 'file' });
        text = readBoundFile(dir, inspected, { encoding: 'utf8' });
      } catch {
        return [];
      }
      const metadata = findingMetadata(text);
      const identity = metadata ?? legacyFindingIdentity(name, eventsByName.get(name) ?? []);
      const body = metadata ? text.slice(metadata.headerLength) : text;
      return [{
        name,
        role: identity.role,
        unit: identity.unit,
        identitySource: identity.source,
        ambiguous: identity.source === 'unknown',
        bytes: text.length,
        ts: stamp(inspected.stat.mtime),
        // Enough to recognise it in a list without opening it; the file is the
        // artifact, this is only the label.
        excerpt: (body.split(/\n\s*\n/)[0] ?? '').trim().slice(0, 280),
      }];
    });
}

/** Explicit metadata is authoritative; filenames remain labels, not identity. */
function findingMetadata(text) {
  const match = FINDING_METADATA.exec(text);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1]);
    if (
      parsed?.version !== 1 ||
      typeof parsed.role !== 'string' ||
      typeof parsed.unit !== 'string' ||
      !SLUG.test(parsed.role) ||
      !SLUG.test(parsed.unit)
    ) return null;
    return { role: parsed.role, unit: parsed.unit, source: 'metadata', headerLength: match[0].length };
  } catch {
    return null;
  }
}

/** Recover old files only from unambiguous evidence; never invent a split. */
function legacyFindingIdentity(name, events) {
  const unique = new Map(events.map((entry) => [`${entry.role}\0${entry.unit}`, entry]));
  if (unique.size === 1) return { ...unique.values().next().value, source: 'event' };
  if (events.length > 0) return { role: 'unknown', unit: 'unknown', source: 'unknown' };

  const parts = name.replace(/\.md$/, '').split('-');
  if (parts.length === 2 && parts.every((part) => SLUG.test(part))) {
    return { role: parts[0], unit: parts[1], source: 'filename' };
  }
  return { role: 'unknown', unit: 'unknown', source: 'unknown' };
}

export const CONFIDENCE = ['high', 'medium', 'low'];
export const REVERSIBILITY = ['trivial', 'cheap', 'expensive', 'irreversible'];

/**
 * A decision taken instead of escalated.
 *
 * Escalations were already recorded and decisions were not, which is backwards:
 * the escalated ones are the ones the owner already knows about. An agent
 * working overnight makes dozens of judgement calls, and without this they are
 * invisible — the owner cannot review the reasoning, spot a bad pattern, or
 * tell a researched decision from a guess.
 *
 * `reason` and `evidence` are required. A decision record without them looks
 * like accountability while providing none, which is worse than no record.
 */
export function appendDecision(dir, entry = {}) {
  const need = (key) => {
    const value = String(entry[key] ?? '').trim();
    if (!value) throw new Error(`a decision record needs ${key} — an unexplained decision is not a record`);
    return value;
  };
  const optional = (key) => String(entry[key] ?? '').trim();
  const oneOf = (key, allowed, fallback) => {
    const value = optional(key);
    if (!value) return fallback;
    if (!allowed.includes(value)) throw new Error(`${key} must be one of: ${allowed.join(' ')}`);
    return value;
  };
  const line = {
    ts: stamp(),
    question: need('question'),
    choice: need('choice'),
    reason: need('reason'),
    evidence: need('evidence'),
    options: optional('options'),
    capability: optional('capability'),
    confidence: oneOf('confidence', CONFIDENCE, 'medium'),
    reversibility: oneOf('reversibility', REVERSIBILITY, 'cheap'),
    actor: optional('actor') || 'orchestrator',
    // Anything owner-gated must name where the authority came from, so the
    // claim is checkable rather than narrative.
    authorization: optional('authorization'),
  };
  for (const key of ['costUsd', 'tokens']) {
    const value = Number(entry[key]);
    if (Number.isFinite(value) && value > 0) line[key] = value;
  }
  appendFileSync(join(dir, 'decisions.jsonl'), `${JSON.stringify(line)}\n`);
  appendEvent(dir, { verb: 'decide', actor: line.actor, object: line.choice, detail: line.question });
  return line;
}

export function readDecisions(dir) {
  return readJsonl(join(dir, 'decisions.jsonl')).map((line, index) => ({
    index,
    ts: line.ts ?? '',
    question: line.question ?? '',
    choice: line.choice ?? '',
    reason: line.reason ?? '',
    evidence: line.evidence ?? '',
    options: line.options ?? '',
    capability: line.capability ?? '',
    confidence: CONFIDENCE.includes(line.confidence) ? line.confidence : null,
    reversibility: REVERSIBILITY.includes(line.reversibility) ? line.reversibility : null,
    actor: typeof line.actor === 'string' && line.actor.trim() ? line.actor.trim() : null,
    authorization: line.authorization ?? '',
    costUsd: Number(line.costUsd) || 0,
    tokens: Number(line.tokens) || 0,
    // Low confidence on something expensive to undo is the pairing that should
    // have been an escalation. Flagged rather than judged, so the owner decides
    // whether the call was right.
    shouldHaveEscalated:
      line.confidence === 'low' && ['expensive', 'irreversible'].includes(line.reversibility),
  }));
}

export function appendJournal(dir, line) {
  safeAppendFile(dir, join(dir, 'journal.md'), `${stamp()} ${line}\n`);
}

/**
 * Move a run to another operating mode, recording the boundary.
 *
 * A mode change is worth as much as the modes themselves: it says when the run
 * started being judged by the stricter table. Returns the previous mode, or
 * `null` when nothing changed, so a caller can stay quiet about a no-op.
 */
export function setRunMode(dir, next) {
  if (!['M0', 'M1', 'M2'].includes(next)) throw new Error('run mode must be M0, M1, or M2');
  const file = join(dir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const previous = manifest.mode;
  if (previous === next) return null;
  manifest.mode = next;
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  appendJournal(dir, `mode ${previous} -> ${next}`);
  return previous;
}

/**
 * Record what a unit cost, from whoever knows.
 *
 * The agent that finished a unit knows more about its cost than anything
 * watching from outside; a supervisor scraping stdout can only supplement that.
 * The attribution fields are what make the routing rule auditable — without
 * `model`, nobody can tell whether mechanical work ran on the strongest tier,
 * which is the most common and most expensive budget mistake.
 */
export function appendSpend(dir, entry = {}) {
  const unit = String(entry.unit ?? '').trim();
  if (!unit) throw new Error('spend must name the unit it paid for');
  const line = { unit };
  for (const key of ['tokens', 'costUsd', 'ms']) {
    const value = Number(entry[key]);
    if (Number.isFinite(value) && value >= 0) line[key] = value;
  }
  for (const key of ['model', 'tier', 'tool', 'skill', 'agent', 'role', 'phase', 'outcome']) {
    const value = typeof entry[key] === 'string' ? entry[key].trim() : '';
    if (value) line[key] = value;
  }
  line.costRecorded = line.costUsd !== undefined;
  appendBudget(dir, line);
  appendEvent(dir, {
    verb: 'spend',
    actor: line.role || 'orchestrator',
    object: unit,
    detail: line.model ?? line.tier ?? '',
    tokens: line.tokens,
    costUsd: line.costUsd,
    ms: line.ms,
    model: line.model,
  });
  return line;
}

export function appendBudget(dir, entry) {
  appendFileSync(join(dir, 'budget.jsonl'), `${JSON.stringify({ ts: stamp(), ...entry })}\n`);
}

/** Every ledger line, tolerant of the shapes older releases wrote. */
export function readLedger(dir) {
  return readJsonl(join(dir, 'budget.jsonl')).map((line) => ({
    ts: line.ts ?? '',
    unit: line.unit ?? 'unknown',
    tokens: Number(line.tokens) || 0,
    costUsd: Number(line.costUsd) || 0,
    ms: Number(line.ms) || 0,
    // Absent attribution reads as unknown, never as a default. Guessing a tier
    // for an old line would put spend in a bucket it never belonged to, and the
    // roll-up exists precisely to answer "where did the money go".
    model: line.model ?? null,
    tier: line.tier ?? null,
    tool: line.tool ?? null,
    skill: line.skill ?? null,
    agent: line.agent ?? null,
    role: line.role ?? null,
    phase: line.phase ?? null,
    outcome: line.outcome ?? null,
    costRecorded: line.costRecorded === true || Number(line.costUsd) > 0,
  }));
}

export function appendVerification(dir, entry) {
  appendFileSync(join(dir, 'verification.jsonl'), `${JSON.stringify({ ts: stamp(), ...entry })}\n`);
}

function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/** Count list items under each checkpoint heading. */
export function parseCheckpoint(text) {
  const sections = { Done: 0, 'In flight': 0, 'Not started': 0 };
  let current = null;
  for (const line of text.split('\n')) {
    const heading = /^##\s+(.*)$/.exec(line);
    if (heading) {
      current = heading[1].trim();
      continue;
    }
    if (current && current in sections && /^(?:[-*]|\d+\.)\s+\S/.test(line)) {
      // "- None." is how a person writes an empty section, and counting it as
      // one open unit made `plumb run close` refuse a finished run and tell it
      // to finish the nothing it had left. The placeholders the templates ship
      // and the ones people actually type are both silence, not work.
      if (/^(?:[-*]|\d+\.)\s+(?:\(?(?:fill in during planning|nothing yet|nothing|none|n\/a)\)?\.?)\s*$/i.test(line)) continue;
      sections[current] += 1;
    }
  }
  return {
    done: sections.Done,
    inflight: sections['In flight'],
    notStarted: sections['Not started'],
  };
}

const RESERVED_ATTENTION_FIELD = /^(?:##|WHY IT MATTERS:|RECOMMENDATION:|ALTERNATIVES:|NEEDED FROM YOU:|PARKED:|CONTINUING:|RAISED (?:BY|VIA):|ANSWERED(?: BY| AT| VIA)?:)/i;
const INERT_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const APPENDED_ANSWER = /^<!-- plumbline:answer ([a-f0-9]{20}-[1-9][0-9]*) -->\r?\n  ANSWERED: ([^\r\n]+)\r?\n  ANSWERED BY: ([^\r\n]+)\r?\n  ANSWERED AT: (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\r?\n  ANSWERED VIA: ([^\r\n]+)$/gm;

/** A value safe to interpolate into the line-oriented attention record. */
export function inertAttentionField(value, label, { required = false } = {}) {
  const raw = String(value ?? '');
  if (INERT_CONTROL.test(raw)) throw new Error(`${label} must be inert single-line text`);
  const result = raw.trim();
  if (required && !result) throw new Error(`${label} must not be empty`);
  if (RESERVED_ATTENTION_FIELD.test(result)) {
    throw new Error(`${label} must not begin with a reserved attention field`);
  }
  return result;
}

export function parseAttention(text) {
  const entries = [];
  const identityCounts = new Map();
  const appendedAnswers = new Map();
  for (const answer of text.matchAll(APPENDED_ANSWER)) {
    if (appendedAnswers.has(answer[1])) continue;
    appendedAnswers.set(answer[1], {
      answer: answer[2].trim(),
      by: answer[3].trim(),
      at: answer[4],
      via: answer[5].trim(),
    });
  }
  const headings = [...text.matchAll(/^##[ \t]+\[(A[012])\][ \t]*(.*?)\r?$/gm)];
  for (const [index, heading] of headings.entries()) {
    const start = heading.index;
    const end = headings[index + 1]?.index ?? text.length;
    const block = text.slice(start, end);
    const level = heading[1];
    const field = (label) => {
      const match = new RegExp(`^${label}:[ \\t]*(.*)$`, 'm').exec(block);
      return match ? match[1].trim() : '';
    };
    const rawHeading = heading[2] ?? '';
    const timestampSuffix = /^(.*?)[ \t]{3}(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})$/.exec(rawHeading);
    const inlineAnswer = /^ANSWERED: ([^\r\n]+)\r?\nANSWERED BY: ([^\r\n]+)\r?\nANSWERED AT: (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\r?\nANSWERED VIA: ([^\r\n]+)$/m.exec(block);
    const question = (timestampSuffix?.[1] ?? rawHeading).trim();
    const why = field('WHY IT MATTERS');
    const recommendation = field('RECOMMENDATION');
    const alternatives = field('ALTERNATIVES');
    const needed = field('NEEDED FROM YOU');
    const parked = field('PARKED');
    const continuing = field('CONTINUING');
    const raisedBy = field('RAISED BY');
    const raisedVia = field('RAISED VIA');
    const ts = timestampSuffix?.[2] ?? '';
    const digest = createHash('sha256')
      .update(JSON.stringify({ level, question, ts, why, recommendation, alternatives, needed, parked, continuing, raisedBy, raisedVia }))
      .digest('hex')
      .slice(0, 20);
    const occurrence = (identityCounts.get(digest) ?? 0) + 1;
    identityCounts.set(digest, occurrence);
    const entryId = `${digest}-${occurrence}`;
    const appendedAnswer = appendedAnswers.get(entryId);
    const answerRecord = inlineAnswer
      ? { answer: inlineAnswer[1].trim(), by: inlineAnswer[2].trim(), at: inlineAnswer[3], via: inlineAnswer[4].trim() }
      : appendedAnswer;
    entries.push({
      entryId,
      level,
      question,
      why,
      recommendation,
      alternatives,
      needed,
      parked,
      continuing,
      raisedBy,
      raisedVia,
      ts,
      answered: Boolean(answerRecord),
      answer: answerRecord?.answer ?? '',
      answeredBy: answerRecord?.by ?? '',
      answeredAt: answerRecord?.at ?? '',
      answeredVia: answerRecord?.via ?? '',
      sourceStart: start,
      sourceEnd: end,
    });
  }
  return entries;
}

/**
 * What an owner decides on when they answer: everything the entry asked them to
 * weigh, not only its question. Two entries are the same decision when all of
 * it is the same, whatever their level or time.
 */
export function decisionKey(entry) {
  return JSON.stringify([entry.question, entry.why, entry.recommendation, entry.alternatives, entry.needed]
    .map((value) => String(value ?? '').trim()));
}

export function writeAttention(dir, entry, { controlFence = null, fenceWaitMs = 1_000 } = {}) {
  const level = String(entry.level ?? '');
  if (!['A0', 'A1', 'A2'].includes(level)) throw new Error('attention level must be A0, A1, or A2');
  const question = inertAttentionField(entry.question, 'attention question', { required: true });
  const why = inertAttentionField(entry.why, 'WHY IT MATTERS', { required: true });
  const recommendation = inertAttentionField(entry.recommendation, 'RECOMMENDATION');
  const alternatives = inertAttentionField(entry.alternatives, 'ALTERNATIVES');
  const needed = inertAttentionField(entry.needed, 'NEEDED FROM YOU', { required: true });
  const parked = inertAttentionField(entry.parked, 'PARKED');
  const continuing = inertAttentionField(entry.continuing, 'CONTINUING');
  const raisedBy = inertAttentionField(entry.raisedBy, 'RAISED BY');
  const raisedVia = inertAttentionField(entry.raisedVia, 'RAISED VIA');
  const body = [
    `## [${level}] ${question}   ${stamp(entry.now instanceof Date ? entry.now : new Date())}`,
    `WHY IT MATTERS: ${why}`,
    `RECOMMENDATION: ${recommendation}`,
    `ALTERNATIVES: ${alternatives}`,
    `NEEDED FROM YOU: ${needed}`,
    `PARKED: ${parked}`,
    `CONTINUING: ${continuing}`,
    ...(raisedBy ? [`RAISED BY: ${raisedBy}`] : []),
    ...(raisedVia ? [`RAISED VIA: ${raisedVia}`] : []),
    '',
  ].join('\n');
  withRunControlFence(
    dir,
    { holder: controlFence, actor: 'attention-append', waitMs: fenceWaitMs },
    () => safeAppendFile(dir, join(dir, 'ATTENTION.md'), `\n${body}`),
  );
  // Every path that needs the owner comes through here, so this is the one
  // place that tells them. Not for a note, or for what they just did.
  if (level === 'A0' || raisedBy === 'owner') return { notified: false };
  const config = readConfig(join(dir, '..', '..', '..', 'plumbline.config.json'));
  if (config.notify === 'off') return { notified: false };
  const title = level === 'A2' ? `${config.projectName} has stopped and needs you` : `${config.projectName} needs you`;
  return { notified: desktopNotice(title, `${question} (see: plumb inbox)`) };
}

/**
 * Lessons a run learned, and whether the owner has promoted them.
 *
 * Knowledge used to die with the run: the next one rediscovered that these
 * tests need a running database, that a directory is generated, that an
 * approach was already tried and abandoned. The run records candidates; only
 * the owner moves one into the rule surface.
 *
 * The two-step is the whole design. An agent that edits its own rules is how
 * governance erodes — noise accumulates, and one wrong lesson becomes permanent
 * policy that every future session obeys. So a run proposes and a human
 * promotes, and `.plumbline/project/` keeps meaning "what the owner decided".
 */
export function appendLesson(dir, { text, why = '' }) {
  appendFileSync(join(dir, 'lessons.jsonl'), `${JSON.stringify({ ts: stamp(), text, why, promoted: false })}\n`);
}

export function readLessons(dir) {
  return readJsonl(join(dir, 'lessons.jsonl')).map((line, index) => ({
    index,
    ts: line.ts ?? '',
    text: typeof line.text === 'string' ? line.text : '',
    why: typeof line.why === 'string' ? line.why : '',
    promoted: line.promoted === true,
  }));
}

/** Rewrite the ledger with one entry marked promoted. */
export function markLessonPromoted(dir, index) {
  const lessons = readLessons(dir);
  if (!lessons[index]) return false;
  lessons[index].promoted = true;
  writeFileSync(
    join(dir, 'lessons.jsonl'),
    `${lessons.map(({ index: _drop, ...entry }) => JSON.stringify(entry)).join('\n')}\n`,
  );
  return true;
}

export function readRun(dir) {
  const manifestFile = join(dir, 'manifest.json');
  if (!existsSync(manifestFile)) return null;
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  } catch {
    return null;
  }
  const checkpointFile = join(dir, 'checkpoint.md');
  // Kept apart from `lastActivity`, which any run file can bump. A run whose
  // journal moved but whose checkpoint did not is exactly the run that will
  // lose work to the next interruption, so the cadence check needs this file's
  // own timestamp and no other.
  const checkpointUpdatedMs = existsSync(checkpointFile) ? statSync(checkpointFile).mtimeMs : null;
  const progress = existsSync(checkpointFile)
    ? parseCheckpoint(readFileSync(checkpointFile, 'utf8'))
    : { done: 0, inflight: 0, notStarted: 0 };

  const budgetLines = readJsonl(join(dir, 'budget.jsonl'));
  const spentUsd = budgetLines.reduce((sum, line) => sum + (Number(line.costUsd) || 0), 0);
  const tokens = budgetLines.reduce((sum, line) => sum + (Number(line.tokens) || 0), 0);
  const ceiling = Number(manifest?.ceilings?.maxCostUsd) || 0;
  const pct = ceiling > 0 ? Math.min(100, (spentUsd / ceiling) * 100) : 0;

  const attentionFile = join(dir, 'ATTENTION.md');
  const attention = existsSync(attentionFile)
    ? parseAttention(readFileSync(attentionFile, 'utf8')).filter((entry) => !entry.answered)
    : [];

  const gates = readJsonl(join(dir, 'verification.jsonl')).map((line) => ({
    gate: line.gate ?? 'gate',
    ok: line.ok === true,
    ts: line.ts ?? '',
  }));

  // The journal is the only durable record of a resume: the watchdog writes a
  // line each time a usage limit forced it to wait and relaunch.
  const journalFile = join(dir, 'journal.md');
  const resumes = existsSync(journalFile)
    ? (readFileSync(journalFile, 'utf8').match(/watchdog: usage limit/g) ?? []).length
    : 0;

  // The supervisor's heartbeat is what distinguishes "running right now" from
  // "stopped hours ago with work outstanding" — a distinction the owner cares
  // about more than any other on the dashboard.
  let supervisor = null;
  const beatFile = join(dir, 'heartbeat.json');
  if (existsSync(beatFile)) {
    try {
      supervisor = JSON.parse(readFileSync(beatFile, 'utf8'));
    } catch {
      supervisor = null;
    }
  }
  const attempts = budgetLines.filter((line) => typeof line.unit === 'string' && line.unit.startsWith('attempt ')).length;
  const entriesTotal = budgetLines.length;
  const entriesPriced = budgetLines.filter((line) => line.costRecorded === true || Number(line.costUsd) > 0).length;
  const entriesUnpriced = entriesTotal - entriesPriced;
  const costRecorded = entriesPriced > 0;
  const costPartial = costRecorded && entriesUnpriced > 0;
  const costStatus = !costRecorded ? 'unrecorded' : costPartial ? 'partial' : 'recorded';

  const lessons = readLessons(dir);
  const complete = existsSync(join(dir, 'completion.json'));
  let paused = false;
  try {
    // Any directory entry at the marker path fails closed as paused. Mutating
    // controls separately require the regular marker shape before claiming
    // success or removing it.
    lstatSync(join(dir, 'pause'));
    paused = true;
  } catch (error) {
    if (error.code !== 'ENOENT') paused = true;
  }
  // Only A1 parks. An A0 is a note that says "keep working" — treating it as
  // attention labelled a resolved decision as though it were still blocking,
  // which teaches the owner to skim the queue that exists to be read.
  // Open owner attention outranks a contradictory completion record. Hiding an
  // unresolved A2 because completion.json exists would make the least safe
  // state look finished on every surface that consumes this reader.
  const state = attention.some((entry) => entry.level === 'A2')
    ? 'stopped'
    // A finished run can leave the owner something to do. It is still finished.
    : !complete && attention.some((entry) => entry.level === 'A1')
      ? 'parked'
      : complete
        ? 'complete'
        : paused
          ? 'paused'
          : 'active';

  let lastActivity = manifest.started ?? '';
  for (const name of ['journal.md', 'checkpoint.md', 'budget.jsonl', 'ATTENTION.md']) {
    const file = join(dir, name);
    if (!existsSync(file)) continue;
    const mtime = stamp(statSync(file).mtime);
    if (mtime > lastActivity) lastActivity = mtime;
  }

  return {
    runId: manifest.runId,
    mode: manifest.mode,
    baseCommit: manifest.baseCommit ?? null,
    ticket: manifest.ticket ?? '',
    goal: manifest.goal ?? '',
    started: manifest.started ?? '',
    state,
    paused,
    progress,
    budget: {
      spentUsd: Number(spentUsd.toFixed(2)),
      pct: Number(pct.toFixed(1)),
      tokens,
      // Distinguish "spent nothing" from "nobody recorded it" — reporting an
      // unrecorded ledger as $0 would quietly imply a run was free.
      costRecorded,
      costPartial,
      costStatus,
      entriesTotal,
      entriesPriced,
      entriesUnpriced,
    },
    attention,
    lessons,
    gates,
    findings: readFindings(dir),
    decisions: readDecisions(dir),
    agents: liveAgents(dir),
    resumes,
    attempts,
    supervisor,
    // Who is driving this run right now, and whether that is still true.
    lock: describeLock(dir),
    lastActivity,
    checkpointUpdatedMs,
    checkpoint: checkpointStaleness(manifest.mode, checkpointUpdatedMs),
    policy: modePolicy(manifest.mode),
    dir,
  };
}

export function listRuns(paths) {
  let runsDir;
  try {
    const inspected = inspectSafePath(runStoreAnchor(paths), paths.runs, { final: 'directory' });
    if (!inspected.exists) return [];
    runsDir = inspected.target;
  } catch {
    return [];
  }
  return readdirSync(runsDir)
    .map((name) => {
      try {
        return findRun(paths, name);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => (a.runId < b.runId ? 1 : -1));
}

export function runStats(runs, now = new Date()) {
  const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const recent = runs.filter((run) => {
    const started = new Date((run.started ?? '').replace(' ', 'T'));
    return !Number.isNaN(started.getTime()) && started >= cutoff;
  });
  const gates = recent.flatMap((run) => run.gates);
  const passed = gates.filter((gate) => gate.ok).length;
  const pricedRuns7d = recent.filter((run) => run.budget.costRecorded && !run.budget.costPartial).length;
  const partialRuns7d = recent.filter((run) => run.budget.costPartial).length;
  const unpricedRuns7d = recent.filter((run) => !run.budget.costRecorded).length;
  const spendRecorded7d = pricedRuns7d + partialRuns7d > 0;
  const spendPartial7d = spendRecorded7d && (partialRuns7d > 0 || unpricedRuns7d > 0);
  const spendStatus7d = !spendRecorded7d ? 'unrecorded' : spendPartial7d ? 'partial' : 'recorded';
  return {
    runs7d: recent.length,
    resumes7d: recent.reduce((sum, run) => sum + (run.resumes ?? 0), 0),
    spendUsd7d: Number(recent.reduce((sum, run) => sum + (run.budget.costRecorded ? run.budget.spentUsd : 0), 0).toFixed(2)),
    spendRecorded7d,
    spendPartial7d,
    spendStatus7d,
    pricedRuns7d,
    partialRuns7d,
    unpricedRuns7d,
    gatePassRate: gates.length ? Number((passed / gates.length).toFixed(2)) : null,
    // An A0 is a note that says keep working, so it is not something open.
    attentionOpen: runs.filter((run) => run.attention.some((entry) => entry.level !== 'A0')).length,
    // Decisions taken belong beside escalations raised: together they are the
    // whole picture of what the tool did without the owner.
    decisions7d: recent.reduce((sum, run) => sum + (run.decisions?.length ?? 0), 0),
    decisionsToReview: runs.reduce(
      (sum, run) => sum + (run.decisions ?? []).filter((entry) => entry.shouldHaveEscalated).length,
      0,
    ),
    findings7d: recent.reduce((sum, run) => sum + (run.findings?.length ?? 0), 0),
  };
}

export function findRun(paths, runId) {
  if (!SLUG.test(String(runId ?? ''))) throw new Error('bad run id');
  const dir = join(paths.runs, runId);
  const anchor = runStoreAnchor(paths);
  const inspected = inspectSafePath(anchor, dir, { final: 'directory' });
  if (!inspected.exists) throw new Error(`no run named ${runId} under ${paths.runs}`);
  const manifest = inspectSafePath(anchor, join(inspected.target, 'manifest.json'), { final: 'file' });
  if (!manifest.exists) throw new Error(`no run named ${runId} under ${paths.runs}`);
  const run = readRun(inspected.target);
  if (!run) throw new Error(`no run named ${runId} under ${paths.runs}`);
  if (run.runId !== runId) throw new Error(`run manifest identity does not match ${runId}`);
  return run;
}

function runStoreAnchor(paths) {
  return paths.root ?? dirname(dirname(paths.runs));
}
