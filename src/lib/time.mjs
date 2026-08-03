/**
 * Timestamps, in one place.
 *
 * Every run file — journal, ledger, events, decisions — is read by humans as
 * often as by code, so the format is a readable local `YYYY-MM-DD HH:MM:SS`
 * rather than an ISO instant. It sorts lexically, which is what the readers
 * rely on, and it is the same string everywhere.
 *
 * This lives apart from `runs.mjs` so that `events.mjs` can share it without
 * the two importing each other.
 */

const pad = (n) => String(n).padStart(2, '0');

export function stamp(date = new Date()) {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

export function dayStamp(date = new Date()) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
}

/** Parse a stamp back to epoch milliseconds, or null when it is not one. */
export function parseStamp(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(String(text ?? '').trim());
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match.map(Number);
  const date = new Date(y, mo - 1, d, h, mi, s);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== y ||
    date.getMonth() !== mo - 1 ||
    date.getDate() !== d ||
    date.getHours() !== h ||
    date.getMinutes() !== mi ||
    date.getSeconds() !== s
  ) return null;
  return date.getTime();
}
