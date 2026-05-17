// src/lib/templates/filters.ts
// TMPL-05: 6 essential filters + 2 upstream aliases (lower↔lowercase,
// upper↔uppercase) for OWC (third-party plugin) import compat (RESEARCH.md
// §Filters table, lines 277-285).
//
// All filters are pure functions; zero dynamic-string-to-code primitives
// (T-TMPL-03 + MV3 CSP).
// formatDate hand-rolls a 7-token replacer (YYYY MM DD HH mm ss Z) — no
// dayjs/date-fns (RESEARCH line 303 don't-hand-roll exception).

import { sanitizeFilename } from '@/lib/utils/filename';

export type FilterFn = (value: string, arg?: string) => string;

export const FILTERS: Record<string, FilterFn> = {
  trim: (v) => v.trim(),
  lower: (v) => v.toLowerCase(),
  lowercase: (v) => v.toLowerCase(), // upstream alias
  upper: (v) => v.toUpperCase(),
  uppercase: (v) => v.toUpperCase(), // upstream alias
  safe_name: (v) => sanitizeFilename(v),
  wikilink: (v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => `[[${s}]]`)
      .join(', '),
  date: (v, fmt) => formatDate(v, fmt ?? 'YYYY-MM-DD'),
};

// 7-token date formatter — no library (RESEARCH.md line 303). Tokens:
// YYYY MM DD HH mm ss Z. Order matters: YYYY before YY-suffix tokens to
// avoid greedy capture by MM/DD/etc. With our 7-token set there's no
// collision (YYYY/MM/DD/HH/mm/ss/Z share no prefixes).
//
// Graceful failure (TMPL-04 / D-13): invalid date input returns ''.
export function formatDate(input: string, fmt: string): string {
  const d = new Date(input);
  if (isNaN(d.getTime())) return '';

  const pad = (n: number): string => String(n).padStart(2, '0');

  const tz = (() => {
    const offsetMinutes = -d.getTimezoneOffset();
    if (offsetMinutes === 0) return 'Z';
    const sign = offsetMinutes >= 0 ? '+' : '-';
    const abs = Math.abs(offsetMinutes);
    return `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
  })();

  return fmt
    .replace(/YYYY/g, String(d.getFullYear()))
    .replace(/MM/g, pad(d.getMonth() + 1))
    .replace(/DD/g, pad(d.getDate()))
    .replace(/HH/g, pad(d.getHours()))
    .replace(/mm/g, pad(d.getMinutes()))
    .replace(/ss/g, pad(d.getSeconds()))
    .replace(/Z/g, tz);
}
