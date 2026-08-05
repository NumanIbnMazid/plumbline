import { StringDecoder } from 'node:string_decoder';

/**
 * Read a supervised agent's own output stream.
 *
 * A headless run is a black box today: `launch()` appends the child's bytes to
 * `agent-output.log` and reads them for exactly two things — a usage-limit
 * regex and a token guess — both against the last 8000 characters. Everything
 * else is discarded, so nothing can say what the agent is doing.
 *
 * The material is already there. Both supervisable CLIs emit newline-delimited
 * JSON describing every message, thought, and tool call, and the supervisor
 * already receives all of it. This module turns those bytes into frames. No
 * model is invoked and no prompt changes: the cost of reading a pipe you are
 * already reading is zero tokens.
 *
 * It also fixes three defects that are latent the moment any owner adds a
 * streaming flag to their agent command, each verified against the real
 * exports in this tree:
 *
 *   parseUsage on a Claude usage line returns {tokens: 11} — `input_tokens`,
 *   not a total, because it takes the first number that follows something
 *   token-shaped.
 *
 *   parseResetAt returns null for an ISO-8601 reset time, so a real limit
 *   falls back to a fixed hour of backoff.
 *
 *   LIMIT_PATTERN returns true for a tool result that merely quotes "HTTP 429
 *   rate limit exceeded" — a page the agent read, not a limit it hit.
 *
 * The third is the dangerous one in both directions. A false positive parks a
 * healthy run for an hour; and because a verbose stream pushes an early real
 * limit message out of the 8000-character window, a true limit can be missed
 * entirely, which converts "usage limits are waited out, not counted" into the
 * bounded five-failure stop.
 */

/** Frame kinds. Closed, like VERBS in events.mjs: an unknown kind is a defect. */
export const FRAME_KINDS = ['start', 'think', 'text', 'tool', 'tool-end', 'usage', 'limit', 'error', 'end'];

export const STREAM_FORMATS = ['claude-stream-json', 'codex-exec-json', 'opaque'];

/**
 * Frames held in memory per attempt. A three-day run must not be able to grow
 * this without bound, and an attempt that produces more than this has already
 * told the reader everything a live view can use.
 */
export const MAX_FRAMES = 2000;

/** Control and bidirectional characters, rejected before any text is kept. */
const INERT = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu;

/**
 * Only messages the agent itself produced can announce a usage limit.
 *
 * Applying the pattern to the whole stream is what makes it fire on a quoted
 * 429 inside a tool result. Restricting it to system, error, and result text
 * keeps the true positives and removes the class of false ones.
 */
const LIMIT_TEXT = /(usage limit|rate limit|limit reached|quota exceeded|out of (?:usage|quota|credits)|too many requests|session limit)/i;

const ISO_RESET = /"?resets?(?:_at)?"?\s*[:=]?\s*"?(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)"?/i;
const CLOCK_RESET = /resets?\s*(?:at\s*)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i;

/** Trim, cap, and strip anything that could reposition or hide rendered text. */
export function inertText(value, maxLength = 4000) {
  if (typeof value !== 'string') return '';
  return value.replace(INERT, '').slice(0, maxLength).trim();
}

/**
 * A reset moment from a stream, in either shape an agent actually prints.
 *
 * `parseResetAt` in watchdog.mjs understands only a wall-clock time such as
 * "resets 3pm". A structured stream carries ISO-8601, which that function
 * returns null for — so every limit fell back to a flat hour of backoff.
 */
export function parseStreamReset(text, now = new Date()) {
  const source = String(text ?? '');
  const iso = ISO_RESET.exec(source);
  if (iso) {
    const at = Date.parse(iso[1].replace(' ', 'T'));
    if (Number.isFinite(at)) return at;
  }
  const clock = CLOCK_RESET.exec(source);
  if (!clock) return null;
  let hour = Number(clock[1]);
  const minute = clock[2] ? Number(clock[2]) : 0;
  const meridiem = clock[3]?.toLowerCase();
  if (hour > 23 || minute > 59) return null;
  if (meridiem === 'pm' && hour < 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);
  if (target.getTime() <= now.getTime()) target.setDate(target.getDate() + 1);
  return target.getTime();
}

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

/** Recognise a format from one parsed line, or return null to keep looking. */
function sniff(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const type = value.type;
  if (typeof type !== 'string') return null;
  if (['system', 'assistant', 'user', 'result'].includes(type)) return 'claude-stream-json';
  if (type.startsWith('thread.') || type.startsWith('turn.') || type.startsWith('item.')) return 'codex-exec-json';
  return null;
}

function claudeFrames(value, push, state) {
  const type = value.type;
  if (type === 'system') {
    // The native session id is what turns the next relaunch into a warm
    // `claude -p --resume <id>` instead of a cold start.
    if (typeof value.session_id === 'string' && value.session_id) state.sessionId = inertText(value.session_id, 128);
    push({ kind: 'start', detail: inertText(value.subtype ?? 'init', 64) });
    return;
  }
  if (type === 'result') {
    // The only authoritative cost in the stream. Codex has no equivalent.
    const cost = value.total_cost_usd;
    if (typeof cost === 'number' && Number.isFinite(cost) && cost >= 0) state.costUsd = cost;
    readClaudeUsage(value.usage, state);
    const text = inertText(typeof value.result === 'string' ? value.result : value.subtype ?? '');
    if (value.is_error || String(value.subtype ?? '').includes('error')) {
      push({ kind: 'error', detail: text });
      noteLimit(text, state, push);
    } else {
      push({ kind: 'end', detail: text });
    }
    return;
  }
  const content = value.message?.content;
  if (type === 'assistant') {
    readClaudeUsage(value.message?.usage, state);
    for (const block of Array.isArray(content) ? content : []) {
      if (block?.type === 'thinking') push({ kind: 'think', text: inertText(block.thinking) });
      else if (block?.type === 'text') {
        const text = inertText(block.text);
        push({ kind: 'text', text });
        noteLimit(text, state, push);
      } else if (block?.type === 'tool_use') {
        push({ kind: 'tool', tool: inertText(block.name, 128), input: block.input, id: inertText(block.id, 64) });
      }
    }
    return;
  }
  if (type === 'user') {
    for (const block of Array.isArray(content) ? content : []) {
      if (block?.type !== 'tool_result') continue;
      // Deliberately NOT scanned for a limit: a tool result is a page the
      // agent read, and quoting "rate limit" is not hitting one.
      push({
        kind: 'tool-end',
        id: inertText(block.tool_use_id, 64),
        ok: !block.is_error,
        text: resultText(block.content),
      });
    }
  }
}

function resultText(content) {
  if (typeof content === 'string') return inertText(content);
  if (!Array.isArray(content)) return '';
  return inertText(content.filter((block) => block?.type === 'text').map((block) => block.text).join('\n'));
}

function readClaudeUsage(usage, state) {
  if (!usage || typeof usage !== 'object') return;
  // Every field, summed — the defect being replaced took the first one it saw.
  const total = finite(usage.input_tokens)
    + finite(usage.output_tokens)
    + finite(usage.cache_creation_input_tokens)
    + finite(usage.cache_read_input_tokens);
  if (total > state.tokens) state.tokens = total;
}

function codexFrames(value, push, state) {
  const type = value.type;
  if (type === 'thread.started' || type === 'turn.started') {
    // Thread id enables `codex exec resume <id>` on the next relaunch.
    const threadId = value.thread_id ?? value.thread?.id;
    if (typeof threadId === 'string' && threadId) state.sessionId = inertText(threadId, 128);
    push({ kind: 'start', detail: inertText(type, 64) });
    return;
  }
  if (type === 'turn.completed' || type === 'turn.failed') {
    const usage = value.usage;
    if (usage && typeof usage === 'object') {
      state.tokens = Math.max(
        state.tokens,
        finite(usage.input_tokens)
          + finite(usage.output_tokens)
          + finite(usage.cached_input_tokens)
          + finite(usage.cache_write_input_tokens)
          + finite(usage.reasoning_output_tokens),
      );
    }
    // Codex emits no dollar cost anywhere in its stream. Leaving costUsd null
    // is the honest result; a run whose ledger holds no cost has an unrecorded
    // cost, never a zero one.
    const detail = inertText(value.error?.message ?? type);
    if (type === 'turn.failed') {
      push({ kind: 'error', detail });
      noteLimit(detail, state, push);
    } else push({ kind: 'end', detail });
    return;
  }
  if (type !== 'item.started' && type !== 'item.completed' && type !== 'item.updated') return;
  const item = value.item;
  if (!item || typeof item !== 'object') return;
  const itemType = String(item.item_type ?? item.type ?? '');
  if (itemType === 'reasoning' || itemType === 'agent_reasoning') {
    push({ kind: 'think', text: inertText(item.text ?? item.content) });
    return;
  }
  if (itemType === 'agent_message' || itemType === 'message') {
    const text = inertText(item.text ?? item.content);
    push({ kind: 'text', text });
    noteLimit(text, state, push);
    return;
  }
  if (type === 'item.completed') {
    push({
      kind: 'tool-end',
      id: inertText(item.id, 64),
      // exit_code may be absent for non-command items; any non-zero exit is a
      // failure — the previous `!== 1` reported exit 2+ as success.
      ok: item.status !== 'failed' && (item.exit_code === undefined || item.exit_code === null || item.exit_code === 0),
      text: inertText(item.aggregated_output ?? item.output ?? ''),
    });
    return;
  }
  push({
    kind: 'tool',
    tool: inertText(itemType || 'tool', 128),
    id: inertText(item.id, 64),
    input: item.command ?? item.changes ?? item.query ?? null,
  });
}

function noteLimit(text, state, push) {
  if (state.limitHit || !text || !LIMIT_TEXT.test(text)) return;
  state.limitHit = true;
  state.resetAtMs = parseStreamReset(text, state.now());
  push({ kind: 'limit', detail: inertText(text, 512) });
}

/**
 * Frame a child's stdout into structured activity.
 *
 * The decoder and the residual buffer are per-projector, created once per
 * `launch()` alongside the other per-attempt locals. Module-level state would
 * carry one attempt's half-line into the next, and `chunk.toString()` on a raw
 * `data` event corrupts any multibyte character that straddles a chunk
 * boundary — a single large line arrives across several events, so this is a
 * correctness requirement rather than a precaution.
 */
export function createStreamProjector({ now = () => new Date(), maxFrames = MAX_FRAMES } = {}) {
  // One decoder and one residual PER STREAM. Sharing them let an ordinary line
  // on stderr land in the middle of a half-read stdout line, corrupting both:
  // the format was then never recognised, the session id was lost, and the
  // whole projector silently degraded to opaque.
  const channels = {
    out: { decoder: new StringDecoder('utf8'), residual: '' },
    err: { decoder: new StringDecoder('utf8'), residual: '' },
  };
  const state = { tokens: 0, costUsd: null, limitHit: false, resetAtMs: null, sessionId: null, now };
  const frames = [];
  let format = null;
  let dropped = 0;
  let seq = 0;
  let currentStream = 'out';

  const push = (frame) => {
    if (!FRAME_KINDS.includes(frame.kind)) throw new Error(`unknown frame kind ${JSON.stringify(frame.kind)}`);
    if (frames.length >= maxFrames) {
      dropped += 1;
      return;
    }
    frames.push({ seq: (seq += 1), at: now().toISOString(), stream: currentStream, ...frame });
  };

  const line = (text) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    let value;
    try {
      value = JSON.parse(trimmed);
    } catch {
      // Not JSON. If a format was already recognised this is interleaved noise
      // and is ignored; if none was, the stream stays opaque and this module
      // contributes nothing — exactly today's behaviour.
      return;
    }
    format ??= sniff(value);
    if (format === 'claude-stream-json') claudeFrames(value, push, state);
    else if (format === 'codex-exec-json') codexFrames(value, push, state);
  };

  return {
    push(chunk, stream = 'out') {
      currentStream = stream === 'err' ? 'err' : 'out';
      const channel = channels[currentStream];
      const text = channel.decoder.write(chunk);
      if (!text) return;
      const parts = `${channel.residual}${text}`.split('\n');
      channel.residual = parts.pop() ?? '';
      for (const part of parts) line(part);
    },
    flush() {
      for (const name of ['out', 'err']) {
        currentStream = name;
        const channel = channels[name];
        const rest = `${channel.residual}${channel.decoder.end()}`;
        channel.residual = '';
        if (rest.trim()) line(rest);
      }
    },
    get format() {
      return format ?? 'opaque';
    },
    frames() {
      return frames;
    },
    /** Authoritative for the attempt, and null-safe when nothing was parsed. */
    summary() {
      if (format === null) return null;
      return {
        format,
        frames: frames.length,
        dropped,
        sessionId: state.sessionId,
        usage: { tokens: state.tokens > 0 ? state.tokens : null, costUsd: state.costUsd },
        limit: { hit: state.limitHit, resetAtMs: state.resetAtMs },
      };
    },
  };
}
