// Tests for src/lib/templates/storage.ts (Phase 3 Plan 01 Task 1).
//
// Per Plan: storage helpers wrap chrome.storage.local with the literal
// `clipper:templates:user` key. (The `clipper:templates:auto-pick-cache` key
// and its helpers were removed in phase 07.1 plan-03.)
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

// Phase 07.1 plan-03 — Tests 3a-3d (loadAutoPickCache / saveAutoPickCache /
// clearAutoPickCache round-trip + key-name pinning) were REMOVED along with
// the functions they covered. The cache was origin-keyed and never
// invalidated, so one homepage clip pinned Article onto every conversation URL
// on that host (07.1 success criterion 5). The behavior that REPLACED it —
// per-URL scoring with no memoization, and inertness of a stale legacy key —
// is covered in __tests__/templates/autoPick.test.ts.
describe('auto-pick cache layer (REMOVED in 07.1 plan-03)', () => {
  it('exports no cache functions', async () => {
    const mod = await import('../../src/lib/templates/storage');
    expect(Object.keys(mod)).not.toContain('loadAutoPickCache');
    expect(Object.keys(mod)).not.toContain('saveAutoPickCache');
    expect(Object.keys(mod)).not.toContain('clearAutoPickCache');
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
