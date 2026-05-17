// Tests for src/lib/templates/storage.ts (Phase 3 Plan 01 Task 1).
//
// Per Plan: storage helpers wrap chrome.storage.local with the literal
// `clipper:templates:user` and `clipper:templates:auto-pick-cache` keys.
// Mirrors the chrome.storage stub idiom from
// __tests__/destinations/lastUsed.test.ts.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const storage: Record<string, unknown> = {};
const setSpy = vi.fn(async (obj: Record<string, unknown>) => {
  Object.assign(storage, obj);
});
const getSpy = vi.fn(async (k: string) => ({ [k]: storage[k] }));
const removeSpy = vi.fn(async (k: string) => {
  delete storage[k];
});

vi.stubGlobal('chrome', {
  storage: {
    local: {
      get: getSpy,
      set: setSpy,
      remove: removeSpy,
    },
  },
});

const {
  loadUserTemplates,
  loadAutoPickCache,
  saveAutoPickCache,
  clearAutoPickCache,
} = await import('../../src/lib/templates/storage');

const sampleUserTemplate = {
  id: 'user:custom',
  schemaVersion: '0.1.0' as const,
  name: 'Custom',
  behavior: 'create' as const,
  noteNameFormat: '{{title|safe_name}}',
  path: 'Clippings',
  noteContentFormat: '{{content}}',
  properties: [
    { name: 'title', value: '{{title}}', type: 'text' as const },
  ],
  triggers: ['https://example.com/'],
};

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  setSpy.mockClear();
  getSpy.mockClear();
  removeSpy.mockClear();
});

describe('loadUserTemplates', () => {
  it('Test 1a: returns {} on first read (empty storage)', async () => {
    expect(await loadUserTemplates()).toEqual({});
  });

  it('Test 2: load path uses the literal key `clipper:templates:user`', async () => {
    await loadUserTemplates();
    expect(getSpy).toHaveBeenCalledWith('clipper:templates:user');
  });
});

describe('loadAutoPickCache / saveAutoPickCache / clearAutoPickCache', () => {
  it('Test 3a: returns {} on first read', async () => {
    expect(await loadAutoPickCache()).toEqual({});
  });

  it('Test 3b: storage key is EXACTLY `clipper:templates:auto-pick-cache`', async () => {
    await saveAutoPickCache('https://example.com', 'builtin:article');
    const lastCall = setSpy.mock.calls[setSpy.mock.calls.length - 1]!;
    const arg = lastCall[0] as Record<string, unknown>;
    expect(Object.keys(arg)).toEqual(['clipper:templates:auto-pick-cache']);
    await loadAutoPickCache();
    expect(getSpy).toHaveBeenCalledWith('clipper:templates:auto-pick-cache');
  });

  it('Test 3c: round-trip', async () => {
    await saveAutoPickCache('https://example.com', 'builtin:ai-chat');
    await saveAutoPickCache('https://arxiv.org', 'builtin:arxiv');
    const cache = await loadAutoPickCache();
    expect(cache).toEqual({
      'https://example.com': 'builtin:ai-chat',
      'https://arxiv.org': 'builtin:arxiv',
    });
  });

  it('Test 3d: clearAutoPickCache removes the storage entry', async () => {
    await saveAutoPickCache('https://example.com', 'builtin:article');
    await clearAutoPickCache();
    expect(removeSpy).toHaveBeenCalledWith(
      'clipper:templates:auto-pick-cache',
    );
  });
});

describe('Zod re-validation on read (T-TMPL-01)', () => {
  it('returns {} when stored value is corrupt (not Record<string, Template>)', async () => {
    storage['clipper:templates:user'] = 'totally-not-an-object';
    expect(await loadUserTemplates()).toEqual({});
  });

  it('returns {} when individual entry fails schema (extra unknown key)', async () => {
    storage['clipper:templates:user'] = {
      bad: { ...sampleUserTemplate, extra_unknown_field: 'pwned' },
    };
    // safeParse on Record<string, TemplateSchema> with .strict() rejects
    expect(await loadUserTemplates()).toEqual({});
  });
});
