// Tests for src/lib/templates/interpolator.ts (Phase 3 Plan 01 Task 2).
// D-13 regex-based variable engine with 14 vars + chained filters.
// Graceful failure: unknown var → '', unknown filter → passthrough.

import { describe, it, expect } from 'vitest';
import {
  interpolate,
  buildInterpolatorCtx,
  type InterpolatorCtx,
} from '../../src/lib/templates/interpolator';

function ctx(overrides: Partial<InterpolatorCtx> = {}): InterpolatorCtx {
  return {
    title: '',
    url: '',
    domain: '',
    author: '',
    published: '',
    date: '',
    datetime: '',
    description: '',
    site: '',
    content: '',
    selection: '',
    tags: '',
    readingTime: '',
    wordCount: '',
    ...overrides,
  };
}

describe('interpolate — basic variable resolution', () => {
  it('Test 1: bare variable resolves to ctx value', () => {
    expect(interpolate('{{title}}', ctx({ title: 'Hello' }))).toBe('Hello');
  });

  it('mixed text and placeholder', () => {
    expect(
      interpolate('# {{title}} by {{author}}', ctx({ title: 'X', author: 'A' })),
    ).toBe('# X by A');
  });

  it('Test 4: unknown variable resolves to empty string (D-13)', () => {
    expect(interpolate('[{{nonexistent}}]', ctx())).toBe('[]');
  });
});

describe('interpolate — filter chain', () => {
  it('Test 2: |safe_name applies sanitizeFilename', () => {
    expect(interpolate('{{title|safe_name}}', ctx({ title: 'a/b' }))).toBe(
      'a-b',
    );
  });

  it('Test 5: unknown filter passes value through unchanged (D-13)', () => {
    expect(interpolate('{{title|unknown_filter}}', ctx({ title: 'X' }))).toBe(
      'X',
    );
  });

  it('chained filters apply left to right', () => {
    expect(interpolate('{{title|trim|lower}}', ctx({ title: '  HI  ' }))).toBe(
      'hi',
    );
  });

  it('Test 6: lower and lowercase produce identical results (upstream alias)', () => {
    const a = interpolate('{{a|lower}}', ctx({ title: 'HI' } as never));
    const b = interpolate('{{a|lowercase}}', ctx({ title: 'HI' } as never));
    // both resolve to '' (a is unknown var); aliasing test below uses title
    expect(a).toBe(b);
    expect(interpolate('{{title|lower}}', ctx({ title: 'HI' }))).toBe('hi');
    expect(interpolate('{{title|lowercase}}', ctx({ title: 'HI' }))).toBe('hi');
  });

  it('upper and uppercase produce identical results', () => {
    expect(interpolate('{{title|upper}}', ctx({ title: 'hi' }))).toBe('HI');
    expect(interpolate('{{title|uppercase}}', ctx({ title: 'hi' }))).toBe('HI');
  });
});

describe('interpolate — quoted filter argument tokenizer (Test 3a)', () => {
  it('Test 3a: colon inside quoted filter arg is NOT treated as delimiter', () => {
    // Date format token contains a colon; the tokenizer must split on
    // FIRST '|' for filter chain, and FIRST unquoted ':' for filter args.
    const out = interpolate(
      '{{published|date:"YYYY-MM-DDTHH:mm:ss"}}',
      ctx({ published: '2026-05-05T10:30:45Z' }),
    );
    // Local-timezone formatting; assert the date portion is correct +
    // the tokenizer didn't split prematurely. We check the structural
    // shape, not the exact local timezone numbers (CI-portable).
    expect(out).toMatch(/^2026-05-\d{2}T\d{2}:\d{2}:\d{2}$/);
  });

  it('Test 3: |date:"YYYY-MM-DD" returns date portion only', () => {
    const out = interpolate(
      '{{published|date:"YYYY-MM-DD"}}',
      ctx({ published: '2026-05-05T12:00:00Z' }),
    );
    // Allow ±1 day for tz at extremes; assert format
    expect(out).toMatch(/^2026-05-0[45]$/);
  });
});

describe('interpolate — all 14 variables resolve', () => {
  it('Test 7: full ctx exposes all 14 variables', () => {
    const c = ctx({
      title: 'T',
      url: 'U',
      domain: 'D',
      author: 'A',
      published: 'P',
      date: 'date',
      datetime: 'datetime',
      description: 'desc',
      site: 'site',
      content: 'content',
      selection: 'sel',
      tags: 'tags',
      readingTime: '5',
      wordCount: '1234',
    });
    const tmpl =
      '{{title}}|{{url}}|{{domain}}|{{author}}|{{published}}|{{date}}|{{datetime}}|{{description}}|{{site}}|{{content}}|{{selection}}|{{tags}}|{{readingTime}}|{{wordCount}}';
    const out = interpolate(tmpl, c);
    expect(out).toBe(
      'T|U|D|A|P|date|datetime|desc|site|content|sel|tags|5|1234',
    );
  });
});

describe('buildInterpolatorCtx — readingTime computation (Test 8)', () => {
  it('readingTime = ceil(wordCount / 250) at boundaries', () => {
    const c500 = buildInterpolatorCtx({
      title: '',
      url: 'https://example.com',
      author: '',
      published: '',
      description: '',
      site: '',
      content: '',
      selection: '',
      tags: '',
      wordCount: 500,
    });
    expect(c500.readingTime).toBe('2');

    const c1 = buildInterpolatorCtx({
      title: '',
      url: 'https://example.com',
      author: '',
      published: '',
      description: '',
      site: '',
      content: '',
      selection: '',
      tags: '',
      wordCount: 1,
    });
    expect(c1.readingTime).toBe('1');

    const c0 = buildInterpolatorCtx({
      title: '',
      url: 'https://example.com',
      author: '',
      published: '',
      description: '',
      site: '',
      content: '',
      selection: '',
      tags: '',
      wordCount: 0,
    });
    expect(c0.readingTime).toBe('0');
  });

  it('domain extracted from URL via new URL().hostname', () => {
    const c = buildInterpolatorCtx({
      title: '',
      url: 'https://example.com/path?x=1',
      author: '',
      published: '',
      description: '',
      site: '',
      content: '',
      selection: '',
      tags: '',
      wordCount: 0,
    });
    expect(c.domain).toBe('example.com');
  });

  it('domain is empty for malformed URL (graceful)', () => {
    const c = buildInterpolatorCtx({
      title: '',
      url: 'not-a-url',
      author: '',
      published: '',
      description: '',
      site: '',
      content: '',
      selection: '',
      tags: '',
      wordCount: 0,
    });
    expect(c.domain).toBe('');
  });
});
