// Tests for src/lib/yaml/fromTemplate.ts (Phase 3 Plan 01 Task 3).
// RESEARCH.md Modification 1: type coercion for property values.
// Phase 2 regression: buildArticleDefaults must produce same shape.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildPropertiesFromTemplate } from '../../src/lib/yaml/fromTemplate';
import { articleTemplate } from '../../src/lib/templates/builtin/article';
import { aiChatTemplate } from '../../src/lib/templates/builtin/aiChat';
import { buildInterpolatorCtx } from '../../src/lib/templates/interpolator';
import type { Template } from '../../src/lib/templates/schema';

function ctx(overrides: Partial<Parameters<typeof buildInterpolatorCtx>[0]> = {}) {
  return buildInterpolatorCtx({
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
    ...overrides,
  });
}

describe('buildPropertiesFromTemplate — Article keys', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-04T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('Test 1: Article emits 7 canonical keys in order', () => {
    const c = ctx({
      title: 'My Article',
      url: 'https://example.com/x',
      author: 'Alice',
      published: '2026-05-01',
      description: 'Summary',
    });
    const doc = buildPropertiesFromTemplate(articleTemplate, c);
    expect(Object.keys(doc)).toEqual([
      'title',
      'source',
      'author',
      'published',
      'created',
      'description',
      'tags',
    ]);
    expect(doc).toEqual({
      title: 'My Article',
      source: 'https://example.com/x',
      author: 'Alice',
      published: '2026-05-01',
      created: '2026-05-04',
      description: 'Summary',
      tags: ['clippings'], // Article template hardcodes 'clippings' multitext
    });
  });
});

describe('buildPropertiesFromTemplate — type coercion (RESEARCH Modification 1)', () => {
  it('Test 2: multitext splits comma list into array', () => {
    const t: Template = {
      ...articleTemplate,
      properties: [{ name: 'tags', value: 'a, b, c', type: 'multitext' }],
    };
    const doc = buildPropertiesFromTemplate(t, ctx());
    expect(doc['tags']).toEqual(['a', 'b', 'c']);
  });

  it('multitext with single value yields single-element array', () => {
    const t: Template = {
      ...articleTemplate,
      properties: [{ name: 'tags', value: 'just-one', type: 'multitext' }],
    };
    expect(buildPropertiesFromTemplate(t, ctx())['tags']).toEqual(['just-one']);
  });

  it('multitext with empty value yields empty array', () => {
    const t: Template = {
      ...articleTemplate,
      properties: [{ name: 'tags', value: '', type: 'multitext' }],
    };
    expect(buildPropertiesFromTemplate(t, ctx())['tags']).toEqual([]);
  });

  it('Test 3: number type coerces; non-numeric becomes empty string', () => {
    const t: Template = {
      ...articleTemplate,
      properties: [
        { name: 'count', value: '42', type: 'number' },
        { name: 'bad', value: 'not-a-number', type: 'number' },
      ],
    };
    const doc = buildPropertiesFromTemplate(t, ctx());
    expect(doc['count']).toBe(42);
    expect(doc['bad']).toBe('');
  });

  it('Test 4: checkbox converts "true" / "1" → true; else false', () => {
    const t: Template = {
      ...articleTemplate,
      properties: [
        { name: 'a', value: 'true', type: 'checkbox' },
        { name: 'b', value: '1', type: 'checkbox' },
        { name: 'c', value: 'yes', type: 'checkbox' },
        { name: 'd', value: 'false', type: 'checkbox' },
        { name: 'e', value: '', type: 'checkbox' },
      ],
    };
    const doc = buildPropertiesFromTemplate(t, ctx());
    expect(doc['a']).toBe(true);
    expect(doc['b']).toBe(true);
    expect(doc['c']).toBe(false);
    expect(doc['d']).toBe(false);
    expect(doc['e']).toBe(false);
  });

  it('Test 5: text/date/datetime pass through as string', () => {
    const t: Template = {
      ...articleTemplate,
      properties: [
        { name: 't', value: 'hello', type: 'text' },
        { name: 'd', value: '2026-05-05', type: 'date' },
        { name: 'dt', value: '2026-05-05T10:00:00Z', type: 'datetime' },
      ],
    };
    const doc = buildPropertiesFromTemplate(t, ctx());
    expect(doc['t']).toBe('hello');
    expect(doc['d']).toBe('2026-05-05');
    expect(doc['dt']).toBe('2026-05-05T10:00:00Z');
  });
});

describe('buildPropertiesFromTemplate — AI chat template emits different keys', () => {
  it('AI-chat emits its 5 keys (title, conversation_url, site, created, tags)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-04T12:00:00Z'));
    try {
      const c = ctx({
        title: 'My Convo',
        url: 'https://chatgpt.com/share/abc',
        site: 'ChatGPT',
      });
      const doc = buildPropertiesFromTemplate(aiChatTemplate, c);
      expect(Object.keys(doc)).toEqual([
        'title',
        'conversation_url',
        'site',
        'created',
        'tags',
      ]);
      expect(doc['conversation_url']).toBe('https://chatgpt.com/share/abc');
      expect(doc['site']).toBe('ChatGPT');
      expect(doc['created']).toBe('2026-05-04');
      expect(doc['tags']).toEqual(['ai-chat']);
    } finally {
      vi.useRealTimers();
    }
  });
});
