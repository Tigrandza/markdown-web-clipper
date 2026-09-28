// Local-calendar date helpers.
//
// `new Date().toISOString()` is UTC. Used for a `created:` property or a
// user-visible label that means "today", it is wrong for most of the world
// for part of every day: at 01:00 in UTC+4 it still reports yesterday, and at
// 20:00 in UTC-5 it already reports tomorrow. A clipping note stamped with a
// date the user never experienced is a real defect, not a rounding detail.
//
// These helpers format the LOCAL calendar date/time instead. They take an
// explicit Date so tests can pin an instant.

const pad = (n: number): string => String(n).padStart(2, '0');

/** Local calendar date as `YYYY-MM-DD`. */
export function localDateString(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Local ISO 8601 timestamp with an explicit UTC offset —
 * `2026-08-21T01:19:29+04:00`, or `…Z` when the offset is zero.
 *
 * The offset is kept so the value stays unambiguous: unlike a bare local
 * timestamp it still identifies a single instant.
 */
export function localDateTimeString(d: Date = new Date()): string {
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  // getTimezoneOffset() is minutes *behind* UTC, i.e. the sign is inverted.
  const offsetMinutes = -d.getTimezoneOffset();
  if (offsetMinutes === 0) return `${localDateString(d)}T${time}Z`;
  const sign = offsetMinutes > 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  return `${localDateString(d)}T${time}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}
