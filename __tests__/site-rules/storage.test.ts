// __tests__/site-rules/storage.test.ts
// RULES-01 — chrome.storage.local round-trip with literal `clipper:site-rules:user` key.
// Mirrors __tests__/destinations/lastUsed.test.ts and
// __tests__/templates/storage.test.ts stub idiom.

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

const { loadUserRules } = await import('../../src/lib/site-rules/storage');

const sample = {
  id: 'user:custom',
  urlPattern: 'https://example.com/*',
  priority: 'user' as const,
  extractor: 'defuddle' as const,
  lastEditedAt: 0,
};

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  setSpy.mockClear();
  getSpy.mockClear();
  removeSpy.mockClear();
});

describe('loadUserRules (read-only — free edition has no user-rule writes)', () => {
  it('returns {} on first read (empty storage)', async () => {
    expect(await loadUserRules()).toEqual({});
  });

  it('Test 9: load path uses the literal key `clipper:site-rules:user`', async () => {
    await loadUserRules();
    expect(getSpy).toHaveBeenCalledWith('clipper:site-rules:user');
  });

  it('returns {} when stored value is corrupt (T-RULES-04)', async () => {
    storage['clipper:site-rules:user'] = 'totally-not-an-object';
    expect(await loadUserRules()).toEqual({});
  });

  it('returns {} when an entry fails schema (extra unknown key)', async () => {
    storage['clipper:site-rules:user'] = {
      bad: { ...sample, extra_unknown_field: 'pwned' },
    };
    expect(await loadUserRules()).toEqual({});
  });
});
