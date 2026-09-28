// __tests__/utils/date.test.ts
//
// quick-260821 — `created:` in the YAML front matter was stamped from
// `toISOString()`, i.e. UTC. In UTC+4 every clip after 20:00 local carried
// yesterday's date; west of UTC, evening clips carried tomorrow's.

import { describe, it, expect } from 'vitest';
import { localDateString, localDateTimeString } from '../../src/lib/utils/date';

describe('localDateString', () => {
  it('uses the local calendar day, not the UTC one', () => {
    // 2026-08-21T01:19 local — UTC would still say the 20th east of Greenwich.
    const d = new Date(2026, 7, 21, 1, 19, 29);
    expect(localDateString(d)).toBe('2026-08-21');
  });

  it('uses the local calendar day for a late-evening instant', () => {
    // 20:00 local — UTC would already say the next day west of Greenwich.
    const d = new Date(2026, 7, 20, 20, 0, 0);
    expect(localDateString(d)).toBe('2026-08-20');
  });

  it('zero-pads month and day', () => {
    expect(localDateString(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});

describe('localDateTimeString', () => {
  it('formats the local time with an explicit offset', () => {
    const d = new Date(2026, 7, 21, 1, 19, 29);
    const offsetMinutes = -d.getTimezoneOffset();
    const sign = offsetMinutes > 0 ? '+' : '-';
    const abs = Math.abs(offsetMinutes);
    const pad = (n: number) => String(n).padStart(2, '0');
    const expected =
      offsetMinutes === 0
        ? '2026-08-21T01:19:29Z'
        : `2026-08-21T01:19:29${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
    expect(localDateTimeString(d)).toBe(expected);
  });

  it('still identifies a single instant', () => {
    const d = new Date(2026, 7, 21, 1, 19, 29);
    expect(new Date(localDateTimeString(d)).getTime()).toBe(d.getTime());
  });
});
