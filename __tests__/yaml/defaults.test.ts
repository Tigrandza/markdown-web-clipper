import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { buildArticleDefaults } from '../../src/lib/yaml/defaults';
import { serializeYaml } from '../../src/lib/yaml/serialize';
import { parseAndValidate } from '../../src/lib/yaml/parse';

describe('buildArticleDefaults', () => {
  beforeEach(() => {
    // Pin time so `created` is deterministic across all tests below.
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-04T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('Test 1: full input — all 7 keys preserved', () => {
    const out = buildArticleDefaults({
      title: 'My Article',
      url: 'https://example.com/path',
      author: 'Alice',
      published: '2026-05-01',
      description: 'Summary',
      tags: ['ai'],
    });
    expect(out).toEqual({
      title: 'My Article',
      source: 'https://example.com/path',
      author: 'Alice',
      published: '2026-05-01',
      created: '2026-05-04',
      description: 'Summary',
      tags: ['ai'],
    });
  });

  it('Test 2: applies D-16 fallbacks when input fields are absent', () => {
    const out = buildArticleDefaults({
      title: '',
      url: 'https://example.com',
    });
    expect(out).toEqual({
      title: '',
      source: 'https://example.com',
      author: '',
      published: '',
      created: '2026-05-04',
      description: '',
      tags: ['clippings'],
    });
  });

  it('Test 3: `created` is always today (ISO date, sliced to YYYY-MM-DD)', () => {
    const out = buildArticleDefaults({
      title: 'X',
      url: 'https://y.com',
    });
    expect(out.created).toBe('2026-05-04');
  });

  it('Test 4: emits keys in canonical order title→source→…→tags', () => {
    const out = buildArticleDefaults({
      title: 'X',
      url: 'https://y.com',
    });
    expect(Object.keys(out)).toEqual([
      'title',
      'source',
      'author',
      'published',
      'created',
      'description',
      'tags',
    ]);
  });

  it('Test 5: round-trip integration — defaults → serialize → parse', () => {
    const built = buildArticleDefaults({ title: 'X', url: 'https://y' });
    const serialized = serializeYaml(built);
    const parsed = parseAndValidate(serialized);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.doc).toEqual(built);
      expect(parsed.doc.tags).toEqual(['clippings']);
    }
  });
});
