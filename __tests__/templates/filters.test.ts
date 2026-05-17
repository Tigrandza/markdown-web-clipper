// Tests for src/lib/templates/filters.ts (Phase 3 Plan 01 Task 2).
// 6 canonical filters + 2 upstream aliases (lower↔lowercase, upper↔uppercase).
// formatDate is a 7-token replacer (YYYY MM DD HH mm ss Z).

import { describe, it, expect } from 'vitest';
import { FILTERS, formatDate } from '../../src/lib/templates/filters';
import { sanitizeFilename } from '../../src/lib/utils/filename';

describe('FILTERS map — canonical names', () => {
  it('Test 9: safe_name delegates to sanitizeFilename', () => {
    const expected = sanitizeFilename('hello/world');
    expect(FILTERS['safe_name']!('hello/world')).toBe(expected);
    expect(FILTERS['safe_name']!('hello/world')).toBe('hello-world');
  });

  it('Test 10: wikilink wraps comma list in [[...]]', () => {
    expect(FILTERS['wikilink']!('a, b, c')).toBe('[[a]], [[b]], [[c]]');
  });

  it('Test 11: trim strips leading/trailing whitespace', () => {
    expect(FILTERS['trim']!('  x  ')).toBe('x');
  });

  it('lower / lowercase produce identical output', () => {
    expect(FILTERS['lower']!('HI')).toBe('hi');
    expect(FILTERS['lowercase']!('HI')).toBe('hi');
  });

  it('upper / uppercase produce identical output', () => {
    expect(FILTERS['upper']!('hi')).toBe('HI');
    expect(FILTERS['uppercase']!('hi')).toBe('HI');
  });

  it('date filter delegates to formatDate with default format', () => {
    const out = FILTERS['date']!('2026-05-05T10:00:00Z');
    expect(out).toMatch(/^2026-05-0[45]$/);
  });

  it('date filter accepts explicit format', () => {
    const out = FILTERS['date']!('2026-05-05T10:00:00Z', 'YYYY');
    expect(out).toBe('2026');
  });
});

describe('formatDate — token replacement', () => {
  it('Test 12: YYYY token', () => {
    expect(formatDate('2026-05-05T10:30:45Z', 'YYYY')).toBe('2026');
  });

  it('Test 12: invalid date returns empty string (graceful)', () => {
    expect(formatDate('not-a-date', 'YYYY-MM-DD')).toBe('');
  });

  it('Test 13: YYYY-MM-DD format produces 10-char date', () => {
    const out = formatDate('2026-05-05T10:30:45Z', 'YYYY-MM-DD');
    expect(out).toMatch(/^2026-05-0[45]$/); // local-tz tolerant
    expect(out.length).toBe(10);
  });

  it('Test 13: time tokens HH/mm/ss produce 2-digit zero-padded values', () => {
    // Use a fixed instant; check structural format only (CI-portable)
    const out = formatDate('2026-05-05T05:00:09Z', 'HH:mm:ss');
    expect(out).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('Test 13: Z token resolves to either Z (UTC) or ±NNNN', () => {
    const out = formatDate('2026-05-05T00:00:00Z', 'Z');
    expect(out).toMatch(/^(Z|[+-]\d{4})$/);
  });

  it('combined ISO-like format with all tokens', () => {
    const out = formatDate(
      '2026-05-05T10:30:45Z',
      'YYYY-MM-DDTHH:mm:ssZ',
    );
    expect(out).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{4})$/);
  });
});

describe('FILTERS contract — 8 keys present', () => {
  it('exposes 6 canonical names + 2 upstream aliases', () => {
    expect(Object.keys(FILTERS).sort()).toEqual(
      [
        'date',
        'lower',
        'lowercase',
        'safe_name',
        'trim',
        'upper',
        'uppercase',
        'wikilink',
      ].sort(),
    );
  });
});
