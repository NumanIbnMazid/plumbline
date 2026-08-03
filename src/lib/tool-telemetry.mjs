import { createHash } from 'node:crypto';
import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { withRecoverableFence } from './run-control.mjs';
import { inspectSafePath, safeAtomicWrite, safeReadFile } from './safe-fs.mjs';
import { stamp } from './time.mjs';

export const TOOL_TELEMETRY_SCHEMA = 1;
export const TOOL_TELEMETRY_FORMATS = ['claude-post-tool-use'];
export const MAX_TELEMETRY_INPUT_BYTES = 8 * 1024 * 1024;
export const MAX_TOOL_AGGREGATES = 256;
export const MAX_TOOL_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

const TELEMETRY_FILE = 'tool-telemetry.json';
const TELEMETRY_FENCE = '.tool-telemetry.lock';
const INERT = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u;

export function toolTelemetryFile(dir) {
  return join(dir, TELEMETRY_FILE);
}

function emptyTelemetry(problem = '') {
  return {
    schemaVersion: TOOL_TELEMETRY_SCHEMA,
    updatedAt: '',
    records: [],
    overflow: { calls: 0, timedCalls: 0, totalMs: 0 },
    ...(problem ? { problem } : {}),
  };
}

function finite(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** A tolerant reader: damaged optional telemetry must not blank the run. */
export function readToolTelemetry(dir) {
  let text;
  try {
    text = safeReadFile(dir, toolTelemetryFile(dir), { encoding: 'utf8', missingValue: null });
  } catch (error) {
    return emptyTelemetry(error.message);
  }
  if (text === null) return emptyTelemetry();
  try {
    const parsed = JSON.parse(text);
    if (parsed?.schemaVersion !== TOOL_TELEMETRY_SCHEMA || !Array.isArray(parsed.records)) {
      return emptyTelemetry('unsupported or malformed tool telemetry');
    }
    const records = [];
    for (const raw of parsed.records.slice(0, MAX_TOOL_AGGREGATES)) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const source = inertText(raw.source, 64);
      const agentId = inertText(raw.agentId, 64);
      const actor = inertText(raw.actor, 64);
      const tool = inertText(raw.tool, 128);
      const calls = Math.floor(finite(raw.calls));
      const timedCalls = Math.min(calls, Math.floor(finite(raw.timedCalls)));
      const totalMs = finite(raw.totalMs);
      if (!source || !agentId || !actor || !tool || calls === 0) continue;
      records.push({
        source,
        agentId,
        actor,
        tool,
        calls,
        timedCalls,
        totalMs,
        firstAt: inertText(raw.firstAt, 32),
        lastAt: inertText(raw.lastAt, 32),
      });
    }
    return {
      schemaVersion: TOOL_TELEMETRY_SCHEMA,
      updatedAt: inertText(parsed.updatedAt, 32),
      records,
      overflow: {
        calls: Math.floor(finite(parsed.overflow?.calls)),
        timedCalls: Math.floor(finite(parsed.overflow?.timedCalls)),
        totalMs: finite(parsed.overflow?.totalMs),
      },
    };
  } catch (error) {
    return emptyTelemetry(`tool telemetry is not valid JSON: ${error.message}`);
  }
}

/** Read an explicitly named native log without following a final symlink. */
export function readTelemetrySource(path, { maxBytes = MAX_TELEMETRY_INPUT_BYTES } = {}) {
  const file = resolve(path);
  const before = lstatSync(file);
  if (before.isSymbolicLink() || !before.isFile()) throw new Error('telemetry source must be a regular file, not a link');
  if (before.size > maxBytes) throw new Error(`telemetry source exceeds ${maxBytes} bytes`);
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
      throw new Error('telemetry source changed while being opened');
    }
    const bytes = readFileSync(fd);
    if (bytes.length > maxBytes) throw new Error(`telemetry source exceeds ${maxBytes} bytes`);
    const after = lstatSync(file);
    if (after.dev !== opened.dev || after.ino !== opened.ino || !after.isFile() || after.isSymbolicLink()) {
      throw new Error('telemetry source changed while being read');
    }
    return bytes.toString('utf8');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Translate one supported native payload stream into bounded aggregate evidence. */
export function ingestToolTelemetry(
  dir,
  { format, text, now = Date.now(), waitMs = 1_000 } = {},
) {
  if (!TOOL_TELEMETRY_FORMATS.includes(format)) {
    throw new Error(`unknown telemetry format ${JSON.stringify(format ?? '')}; use one of: ${TOOL_TELEMETRY_FORMATS.join(' ')}`);
  }
  const bytes = Buffer.byteLength(String(text ?? ''), 'utf8');
  if (bytes === 0) throw new Error('telemetry input is empty');
  if (bytes > MAX_TELEMETRY_INPUT_BYTES) throw new Error(`telemetry input exceeds ${MAX_TELEMETRY_INPUT_BYTES} bytes`);
  const { values, rejected } = parsePayloads(String(text));
  const samples = values.map((value) => claudePostToolUse(value, now)).filter(Boolean);
  if (samples.length === 0) throw new Error('telemetry input contained no valid Claude PostToolUse records');

  const aggregate = withRecoverableFence(
    dir,
    { fenceName: TELEMETRY_FENCE, actor: 'tool-telemetry', waitMs },
    () => {
      const current = readToolTelemetry(dir);
      if (current.problem && inspectSafePath(dir, toolTelemetryFile(dir), { final: 'file' }).exists) {
        throw new Error(current.problem);
      }
      for (const sample of samples) addSample(current, sample);
      current.updatedAt = stamp(new Date(now));
      safeAtomicWrite(dir, toolTelemetryFile(dir), `${JSON.stringify(current, null, 2)}\n`, {
        privateMode: true,
        mode: 0o600,
      });
      return current;
    },
  );
  return {
    accepted: samples.length,
    rejected: rejected + values.length - samples.length,
    aggregates: aggregate.records.length,
    overflowCalls: aggregate.overflow.calls,
  };
}

function parsePayloads(text) {
  try {
    const parsed = JSON.parse(text);
    return { values: Array.isArray(parsed) ? parsed : [parsed], rejected: 0 };
  } catch {
    const values = [];
    let rejected = 0;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        values.push(JSON.parse(line));
      } catch {
        rejected += 1;
      }
    }
    return { values, rejected };
  }
}

function claudePostToolUse(value, now) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.hook_event_name !== 'PostToolUse') return null;
  const session = inertText(value.session_id, 512);
  const tool = inertText(value.tool_name, 128);
  if (!session || !tool) return null;
  const duration = value.duration_ms;
  const hasDuration = typeof duration === 'number'
    && Number.isFinite(duration)
    && duration >= 0
    && duration <= MAX_TOOL_DURATION_MS;
  const at = stamp(new Date(now));
  return {
    source: 'claude-post-tool-use',
    agentId: `claude-${createHash('sha256').update(session).digest('hex').slice(0, 10)}`,
    actor: 'claude-code',
    tool,
    ms: hasDuration ? duration : null,
    at,
  };
}

function addSample(telemetry, sample) {
  const record = telemetry.records.find(
    (entry) => entry.source === sample.source && entry.agentId === sample.agentId && entry.tool === sample.tool,
  );
  if (!record && telemetry.records.length >= MAX_TOOL_AGGREGATES) {
    telemetry.overflow.calls += 1;
    if (sample.ms !== null) {
      telemetry.overflow.timedCalls += 1;
      telemetry.overflow.totalMs += sample.ms;
    }
    return;
  }
  const target = record ?? {
    source: sample.source,
    agentId: sample.agentId,
    actor: sample.actor,
    tool: sample.tool,
    calls: 0,
    timedCalls: 0,
    totalMs: 0,
    firstAt: sample.at,
    lastAt: sample.at,
  };
  target.calls += 1;
  if (sample.ms !== null) {
    target.timedCalls += 1;
    target.totalMs += sample.ms;
  }
  target.lastAt = sample.at;
  if (!record) telemetry.records.push(target);
}

function inertText(value, maxLength) {
  if (typeof value !== 'string' || value.length > maxLength || INERT.test(value)) return '';
  return value.trim();
}
