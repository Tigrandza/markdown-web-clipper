// Tests for src/lib/destinations/lastUsed.ts (D-06, D-34).
//
// Per-origin destination persisted in chrome.storage.local under
// `clipper:dest:<origin>`. Mirrors the modes.test.ts pattern (Phase 1
// per-origin extraction-mode persistence) — same vi.stubGlobal('browser', ...)
// shape, same dynamic-import-after-stub idiom.
//
// 5 cases (per plan 02-07 Task 1):
//   1. empty storage → loadLastDest returns 'download' (default)
//   2. round-trip save+load returns the saved value
//   3. invalid storage value → returns default
//   4. keyed by origin: a save under one origin does NOT leak to another
//   5. storage key format matches /^clipper:dest:https?:\/\//

import { describe, it, expect, beforeEach, vi } from 'vitest';

const storage: Record<string, unknown> = {};
const setSpy = vi.fn(async (obj: Record<string, unknown>) => {
  Object.assign(storage, obj);
});
const getSpy = vi.fn(async (k: string) => ({ [k]: storage[k] }));

vi.stubGlobal('chrome', {
  storage: {
    local: {
      get: getSpy,
      set: setSpy,
    },
  },
});

// Re-import after stub so the module's `chrome` reference resolves to the mock.
const { loadLastDest, saveLastDest, loadGlobalLastDest, saveGlobalLastDest } =
  await import('../../src/lib/destinations/lastUsed');

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  setSpy.mockClear();
  getSpy.mockClear();
});

describe('loadLastDest / saveLastDest', () => {
  it('returns "download" by default when storage is empty (D-06 default)', async () => {
    expect(await loadLastDest('https://example.com')).toBe('download');
  });

  it('round-trips a destination through storage', async () => {
    await saveLastDest('https://example.com', 'vault');
    expect(await loadLastDest('https://example.com')).toBe('vault');
  });

  it('returns the default when storage holds an invalid value', async () => {
    storage['clipper:dest:https://example.com'] = 'not-a-real-dest';
    expect(await loadLastDest('https://example.com')).toBe('download');
  });

  it('is keyed by origin: a save on one origin does not leak to another', async () => {
    await saveLastDest('https://a.com', 'vault');
    expect(await loadLastDest('https://b.com')).toBe('download');
    expect(await loadLastDest('https://a.com')).toBe('vault');
  });

  it('uses the literal storage key format clipper:dest:<origin>', async () => {
    await saveLastDest('https://example.com', 'obsidian');
    expect(setSpy).toHaveBeenCalledWith({
      'clipper:dest:https://example.com': 'obsidian',
    });
    // Sanity: the key matches the documented regex
    const calls = setSpy.mock.calls;
    const lastKey = Object.keys(calls[calls.length - 1]![0])[0]!;
    expect(lastKey).toMatch(/^clipper:dest:https?:\/\//);
  });

  it('round-trips all 5 destination values (Phase 4 +gist)', async () => {
    const dests = ['download', 'copy', 'vault', 'obsidian', 'gist'] as const;
    for (const d of dests) {
      await saveLastDest('https://example.com', d);
      expect(await loadLastDest('https://example.com')).toBe(d);
    }
  });
});

describe('loadGlobalLastDest / saveGlobalLastDest (Phase 4 D-05 batch default)', () => {
  it('returns "download" by default when storage is empty', async () => {
    expect(await loadGlobalLastDest()).toBe('download');
  });

  it('round-trips a destination through the global slot', async () => {
    await saveGlobalLastDest('vault');
    expect(await loadGlobalLastDest()).toBe('vault');
  });

  it('returns the default when storage holds an invalid value', async () => {
    storage['clipper:dest:_global'] = 'not-a-real-dest';
    expect(await loadGlobalLastDest()).toBe('download');
  });

  it('uses the literal storage key `clipper:dest:_global`', async () => {
    await saveGlobalLastDest('gist');
    expect(setSpy).toHaveBeenCalledWith({
      'clipper:dest:_global': 'gist',
    });
  });

  it('global slot is independent from per-origin slots', async () => {
    await saveGlobalLastDest('gist');
    await saveLastDest('https://example.com', 'vault');
    expect(await loadGlobalLastDest()).toBe('gist');
    expect(await loadLastDest('https://example.com')).toBe('vault');
  });

  it('round-trips all 5 destination values via global slot', async () => {
    const dests = ['download', 'copy', 'vault', 'obsidian', 'gist'] as const;
    for (const d of dests) {
      await saveGlobalLastDest(d);
      expect(await loadGlobalLastDest()).toBe(d);
    }
  });
});
