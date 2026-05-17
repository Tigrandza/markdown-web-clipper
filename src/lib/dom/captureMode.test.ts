// src/lib/dom/captureMode.test.ts
//
// Phase 4 plan-13 unit tests for src/lib/dom/captureMode.ts (gap closure
// NEW-01).
//
// Pattern mirrors __tests__/destinations/lastUsed.test.ts:
//   - vi.stubGlobal('chrome', { storage: { local: { get, set } } })
//   - dynamic-import-after-stub idiom so the module's `chrome` reference
//     resolves to the mocked object.
//
// Five tests prove the contract that the popup⇄SW state bridge depends on:
//   1. modeStorageKey(origin) format
//   2. loadLastMode(origin) returns the persisted value
//   3. loadLastMode(...) returns the default for invalid stored values
//   4. saveLastMode(origin, mode) writes the right key/value
//   5. loadLastMode('') (empty origin) returns the default without throwing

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
const { modeStorageKey, loadLastMode, saveLastMode } = await import('./captureMode');

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  setSpy.mockClear();
  getSpy.mockClear();
});

describe('modeStorageKey', () => {
  it('returns the literal storage-key shape clipper:mode:<origin>', () => {
    expect(modeStorageKey('https://example.com')).toBe(
      'clipper:mode:https://example.com',
    );
  });
});

describe('loadLastMode', () => {
  it('reads chrome.storage.local under clipper:mode:<origin> and returns the persisted value', async () => {
    storage['clipper:mode:https://example.com'] = 'full-page';
    expect(await loadLastMode('https://example.com')).toBe('full-page');
    expect(getSpy).toHaveBeenCalledWith('clipper:mode:https://example.com');
  });

  it('returns the default capture mode for invalid / unrecognized stored values', async () => {
    // number, null, undefined, garbage string — all should fall back to 'auto'
    storage['clipper:mode:https://example.com'] = 42;
    expect(await loadLastMode('https://example.com')).toBe('auto');

    storage['clipper:mode:https://example.com'] = null;
    expect(await loadLastMode('https://example.com')).toBe('auto');

    delete storage['clipper:mode:https://example.com'];
    expect(await loadLastMode('https://example.com')).toBe('auto');

    storage['clipper:mode:https://example.com'] = '_garbage_';
    expect(await loadLastMode('https://example.com')).toBe('auto');
  });
});

describe('saveLastMode', () => {
  it('writes chrome.storage.local with the right key/value pair', async () => {
    await saveLastMode('https://example.com', 'full-page');
    expect(setSpy).toHaveBeenCalledWith({
      'clipper:mode:https://example.com': 'full-page',
    });
    expect(storage['clipper:mode:https://example.com']).toBe('full-page');
  });
});

describe('loadLastMode (defensive — empty origin)', () => {
  it('returns the default capture mode for an empty origin without throwing', async () => {
    expect(await loadLastMode('')).toBe('auto');
    // Defensive guard: chrome.storage.local.get is NOT consulted for empty origins
    expect(getSpy).not.toHaveBeenCalled();
  });
});
