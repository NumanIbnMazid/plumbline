import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stamp } from './time.mjs';
import { safeEnsureDirectory } from './safe-fs.mjs';

/**
 * What a unit had finished, at a moment, provably.
 *
 * `checkpoint.md` is written for a person and rewritten in place, which is
 * right for what it does and useless for what this does. A worker that spends
 * two hours on one unit and dies at ninety minutes leaves a run-level
 * checkpoint describing the unit as "in flight" and nothing at all about what
 * inside it was already done. The retry starts from the beginning, redoes the
 * expensive half, and — the part that actually costs something — repeats any
 * outward action the first attempt already took.
 *
 * So a unit checkpoint is the opposite of the run checkpoint in every way that
 * matters. It is machine-read, immutable once written, addressed by sequence,
 * and it records what it consumed and produced rather than what a person should
 * do next.
 *
 * Immutability is the whole foundation. Evidence that can be rewritten is not
 * evidence, and a replay that edits the record of the attempt it is replaying
 * destroys the only thing that could explain what happened.
 */

export const UNIT_CHECKPOINT_SCHEMA = 1;

/**
 * A checkpoint is a small record of what happened, not a place to park a
 * payload. The cap is generous for that and firm about it: a run directory
 * that has to be read by a supervisor on every relaunch cannot absorb a
 * worker deciding to store its intermediate state here.
 */
const MAX_BYTES = 64 * 1024;

export function unitDir(runDir, unit) {
  return join(runDir, 'units', unit);
}

function digest(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value ?? null)).digest('hex').slice(0, 16);
}

export function readUnitCheckpoints(runDir, unit) {
  const dir = unitDir(runDir, unit);
  if (!existsSync(dir)) return [];
  const records = [];
  for (const name of readdirSync(dir).filter((entry) => entry.endsWith('.json')).sort()) {
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (Number.isInteger(parsed?.seq)) records.push(parsed);
    } catch {
      // A torn record is skipped rather than failing the read. Losing one
      // checkpoint is survivable; refusing to resume a run because of one is
      // not, and that is the moment this data matters most.
    }
  }
  return records.sort((left, right) => left.seq - right.seq);
}

/**
 * Publish a unit checkpoint, or refuse and say why.
 *
 * Every refusal here is a case where writing would have produced a record that
 * looks authoritative and is not.
 */
export function publishUnitCheckpoint(runDir, {
  unit,
  claim = '',
  seq,
  inputs = null,
  outputs = null,
  baseCommit = '',
  producer = '',
  sideEffects = [],
  now = Date.now(),
} = {}) {
  if (!String(unit ?? '').trim()) throw new Error('a unit checkpoint needs the unit it belongs to');
  if (!Number.isInteger(seq) || seq < 1) throw new Error('a unit checkpoint needs a positive integer sequence');

  const existing = readUnitCheckpoints(runDir, unit);
  const latest = existing.at(-1) ?? null;

  // Stale. Two workers on the same unit, or one that resumed from an old view,
  // both produce a sequence that has already been passed. Accepting it would
  // let the older picture overwrite the newer one in every reader that takes
  // the last record.
  if (latest && seq <= latest.seq) {
    throw new Error(
      `unit ${unit} is already at sequence ${latest.seq}; ${seq} is stale. `
      + 'Re-read the unit checkpoints and continue from the latest, or replay it explicitly.',
    );
  }

  // Ambiguous. A claim token that does not match the one the unit's history was
  // written under means a different worker holds this unit now.
  if (latest && latest.claim && claim && latest.claim !== claim) {
    throw new Error(
      `unit ${unit} was checkpointed under claim ${latest.claim}, and this is ${claim}. `
      + 'Two workers on one unit produce two histories; take the claim before continuing it.',
    );
  }

  const record = {
    v: UNIT_CHECKPOINT_SCHEMA,
    unit,
    seq,
    claim,
    parent: latest ? latest.id : null,
    ts: stamp(new Date(now)),
    baseCommit,
    producer,
    inputs,
    outputs,
    inputsHash: inputs === null ? null : digest(inputs),
    outputsHash: outputs === null ? null : digest(outputs),
    // Outward actions are recorded so a replay can refuse to repeat them. A
    // deploy or a message is not idempotent, and the whole value of replaying
    // cheap work is lost if it also re-sends expensive work.
    sideEffects: Array.isArray(sideEffects) ? sideEffects.filter((entry) => String(entry ?? '').trim()) : [],
    replayedFrom: null,
  };
  record.id = `${unit}:${seq}:${digest([record.unit, record.seq, record.ts, record.inputsHash, record.outputsHash])}`;

  const body = `${JSON.stringify(record, null, 2)}\n`;
  if (Buffer.byteLength(body) > MAX_BYTES) {
    throw new Error(
      `unit checkpoint for ${unit} is ${Buffer.byteLength(body)} bytes, over the ${MAX_BYTES} limit. `
      + 'A checkpoint records what happened; store the payload where it belongs and reference it.',
    );
  }

  const dir = unitDir(runDir, unit);
  safeEnsureDirectory(runDir, dir);
  const file = join(dir, `${String(seq).padStart(6, '0')}.json`);
  // Immutable. A checkpoint that can be rewritten is not evidence, and this is
  // the last line of defence for that — the sequence rules above can be
  // satisfied by a caller that simply lies about `seq`.
  if (existsSync(file)) {
    throw new Error(`unit ${unit} already has a checkpoint at sequence ${seq}; checkpoints are never rewritten`);
  }
  writeFileSync(file, body, { flag: 'wx' });
  return record;
}

/**
 * Start a new attempt from an earlier checkpoint.
 *
 * The source is read and never touched. Replay is a forward operation that
 * happens to begin from an old state: it appends a new record pointing back at
 * what it resumed from, so the history reads as "this happened, then that was
 * replayed" rather than quietly becoming "that is what happened all along".
 *
 * Outward side effects recorded by the source are carried onto the new record
 * as unrepeated, and are never re-executed here. Deciding to re-send something
 * is a judgement about the outside world, which this has no business making.
 */
export function replayUnitCheckpoint(runDir, unit, fromSeq, { claim = '', producer = '', now = Date.now() } = {}) {
  const history = readUnitCheckpoints(runDir, unit);
  const source = history.find((record) => record.seq === fromSeq);
  if (!source) {
    throw new Error(
      `unit ${unit} has no checkpoint at sequence ${fromSeq}`
      + (history.length ? ` (have ${history.map((record) => record.seq).join(', ')})` : ' (none recorded)'),
    );
  }
  const latest = history.at(-1);
  const replay = publishUnitCheckpoint(runDir, {
    unit,
    claim,
    seq: latest.seq + 1,
    inputs: source.inputs,
    outputs: null,
    baseCommit: source.baseCommit,
    producer,
    sideEffects: [],
    now,
  });
  const file = join(unitDir(runDir, unit), `${String(replay.seq).padStart(6, '0')}.json`);
  const linked = {
    ...replay,
    replayedFrom: { id: source.id, seq: source.seq, ts: source.ts },
    // Named, not repeated. A replay that silently re-ran these would be worse
    // than one that refused outright, because nobody would know it had.
    notReplayed: source.sideEffects,
  };
  writeFileSync(file, `${JSON.stringify(linked, null, 2)}\n`);
  return linked;
}

/** The state a resuming worker should continue from, with nothing inferred. */
export function latestUnitCheckpoint(runDir, unit) {
  return readUnitCheckpoints(runDir, unit).at(-1) ?? null;
}
