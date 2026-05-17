// Tests for src/lib/options/storage.ts (Phase 3 Plan 01 Task 1).
//
// UI-02: settings live in chrome.storage.sync ≤8KB; oversize falls back
// to chrome.storage.local under `fallback:<key>`.
//
// Stubs both chrome.storage.sync AND chrome.storage.local — extends the
// idiom from __tests__/destinations/lastUsed.test.ts.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const localStore: Record<string, unknown> = {};
const syncStore: Record<string, unknown> = {};

const localSet = vi.fn(async (obj: Record<string, unknown>) => {
  Object.assign(localStore, obj);
});
const localGet = vi.fn(async (k: string) => ({ [k]: localStore[k] }));
const localRemove = vi.fn(async (k: string) => {
  delete localStore[k];
});

const syncSet = vi.fn(async (obj: Record<string, unknown>) => {
  Object.assign(syncStore, obj);
});
const syncGet = vi.fn(async (k: string) => ({ [k]: syncStore[k] }));
const syncRemove = vi.fn(async (k: string) => {
  delete syncStore[k];
});

vi.stubGlobal('chrome', {
  storage: {
    local: { get: localGet, set: localSet, remove: localRemove },
    sync: { get: syncGet, set: syncSet, remove: syncRemove },
  },
});

const { getOption, setOption } = await import(
  '../../src/lib/options/storage'
);

beforeEach(() => {
  for (const k of Object.keys(localStore)) delete localStore[k];
  for (const k of Object.keys(syncStore)) delete syncStore[k];
  localSet.mockClear();
  localGet.mockClear();
  localRemove.mockClear();
  syncSet.mockClear();
  syncGet.mockClear();
  syncRemove.mockClear();
  // reset any throwing behaviors injected per test
  syncSet.mockImplementation(async (obj: Record<string, unknown>) => {
    Object.assign(syncStore, obj);
  });
});

describe('setOption (UI-02 sync ≤8KB → local fallback)', () => {
  it('Test 4a: small value writes to chrome.storage.sync', async () => {
    const value = { theme: 'dark' };
    await setOption('clipper:options:general:sync', value);
    expect(syncSet).toHaveBeenCalledWith({
      'clipper:options:general:sync': value,
    });
    // Local fallback NOT touched
    expect(localSet).not.toHaveBeenCalled();
  });

  it('Test 4b: oversize JSON (>7800 bytes) writes to local under fallback:<key>', async () => {
    // 10000 chars → ~10000 bytes JSON → triggers fallback
    const big = { blob: 'x'.repeat(10000) };
    await setOption('clipper:options:general:sync', big);
    expect(localSet).toHaveBeenCalledWith({
      'fallback:clipper:options:general:sync': big,
    });
    // Sync remove called to clean up any stale sync entry
    expect(syncRemove).toHaveBeenCalled();
  });

  it('Test 4c: when chrome.storage.sync.set throws (quota exceeded), falls back to local', async () => {
    syncSet.mockImplementationOnce(async () => {
      throw new Error('QUOTA_BYTES_PER_ITEM exceeded');
    });
    const value = { theme: 'dark' };
    await setOption('clipper:options:general:sync', value);
    expect(localSet).toHaveBeenCalledWith({
      'fallback:clipper:options:general:sync': value,
    });
  });
});

describe('getOption (read order: local fallback then sync)', () => {
  it('Test 5a: reads .local fallback first when present', async () => {
    localStore['fallback:clipper:options:general:sync'] = {
      from: 'local',
    };
    syncStore['clipper:options:general:sync'] = { from: 'sync' };
    const out = await getOption<{ from: string }>(
      'clipper:options:general:sync',
    );
    expect(out).toEqual({ from: 'local' });
  });

  it('Test 5b: falls back to .sync when .local fallback absent', async () => {
    syncStore['clipper:options:general:sync'] = { from: 'sync' };
    const out = await getOption<{ from: string }>(
      'clipper:options:general:sync',
    );
    expect(out).toEqual({ from: 'sync' });
  });

  it('Test 5c: returns undefined when both stores empty', async () => {
    const out = await getOption('clipper:options:general:sync');
    expect(out).toBeUndefined();
  });

  it('Test 5d: round-trip via setOption→getOption (small)', async () => {
    await setOption('clipper:options:general:sync', { theme: 'light' });
    expect(await getOption('clipper:options:general:sync')).toEqual({
      theme: 'light',
    });
  });

  it('Test 5e: round-trip via setOption→getOption (oversize → fallback)', async () => {
    const big = { blob: 'y'.repeat(10000) };
    await setOption('clipper:options:general:sync', big);
    expect(await getOption('clipper:options:general:sync')).toEqual(big);
  });
});
