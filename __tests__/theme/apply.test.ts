// @vitest-environment happy-dom
//
// Tests for src/lib/theme/apply.ts (Phase 3 plan-13 — UAT G3).
//
// Covers the 3×2 theme/OS matrix:
//   Theme  : 'system' | 'light' | 'dark'
//   OS     : prefers-color-scheme: dark   {true|false}
//
// PLUS:
//   - matchMedia listener auto-flips when OS preference changes (Test 5).
//   - Switching from 'system' to 'dark' tears the matchMedia listener down
//     (Test 6 — no leak).
//   - bootstrapTheme reads `clipper:options:general` storage key (NOT
//     `:sync` suffix — verified by reading src/lib/options/storage.ts) and
//     installs a chrome.storage.onChanged listener that re-applies on
//     cross-context theme edits (Test 7).
//
// Storage key reality (from storage.ts + general.ts):
//   sync key       : `clipper:options:general`
//   local fallback : `fallback:clipper:options:general`
// The plan's `:sync` suffix in the snippet was fictional — corrected here.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ── matchMedia stub ────────────────────────────────────────────────────────
let _mqlListeners: Array<(e: { matches: boolean }) => void> = [];
let _mqlMatches = false;

function fireOSDarkModeFlip(matches: boolean): void {
  _mqlMatches = matches;
  // Snapshot then iterate — handler may detach itself.
  const listeners = [..._mqlListeners];
  for (const cb of listeners) cb({ matches } as MediaQueryListEvent);
}

// ── chrome.storage stub ────────────────────────────────────────────────────
const localStore: Record<string, unknown> = {};
const syncStore: Record<string, unknown> = {};

let onChangedHandler:
  | ((
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ) => void)
  | null = null;

function fireStorageChange(
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: 'sync' | 'local',
): void {
  if (onChangedHandler) onChangedHandler(changes, areaName);
}

beforeEach(() => {
  // Reset DOM
  document.documentElement.className = '';

  // Reset matchMedia stub
  _mqlListeners = [];
  _mqlMatches = false;
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: _mqlMatches,
    media: q,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: (ev: string, cb: (e: { matches: boolean }) => void) => {
      if (ev === 'change') _mqlListeners.push(cb);
    },
    removeEventListener: (
      ev: string,
      cb: (e: { matches: boolean }) => void,
    ) => {
      if (ev === 'change')
        _mqlListeners = _mqlListeners.filter((l) => l !== cb);
    },
    dispatchEvent: () => true,
  })) as unknown as typeof window.matchMedia;

  // Reset chrome.storage stub
  for (const k of Object.keys(localStore)) delete localStore[k];
  for (const k of Object.keys(syncStore)) delete syncStore[k];
  onChangedHandler = null;

  vi.stubGlobal('chrome', {
    storage: {
      local: {
        get: vi.fn(async (k: string | string[] | null) => {
          if (k === null || k === undefined) return { ...localStore };
          if (typeof k === 'string')
            return k in localStore ? { [k]: localStore[k] } : {};
          // array
          const out: Record<string, unknown> = {};
          for (const key of k) if (key in localStore) out[key] = localStore[key];
          return out;
        }),
        set: vi.fn(async (obj: Record<string, unknown>) => {
          Object.assign(localStore, obj);
        }),
        remove: vi.fn(async (k: string) => {
          delete localStore[k];
        }),
      },
      sync: {
        get: vi.fn(async (k: string | string[] | null) => {
          if (k === null || k === undefined) return { ...syncStore };
          if (typeof k === 'string')
            return k in syncStore ? { [k]: syncStore[k] } : {};
          const out: Record<string, unknown> = {};
          for (const key of k) if (key in syncStore) out[key] = syncStore[key];
          return out;
        }),
        set: vi.fn(async (obj: Record<string, unknown>) => {
          Object.assign(syncStore, obj);
        }),
        remove: vi.fn(async (k: string) => {
          delete syncStore[k];
        }),
      },
      onChanged: {
        addListener: vi.fn((cb) => {
          onChangedHandler = cb;
        }),
        removeListener: vi.fn(() => {
          onChangedHandler = null;
        }),
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ── Tests ──────────────────────────────────────────────────────────────────

describe('applyTheme — 3×2 matrix (theme × OS preference)', () => {
  it("Test 1: applyTheme('light') removes dark class regardless of OS dark", async () => {
    _mqlMatches = true; // OS prefers dark
    document.documentElement.classList.add('dark');
    const { applyTheme } = await import('../../src/lib/theme/apply');
    applyTheme('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it("Test 2: applyTheme('dark') adds dark class regardless of OS light", async () => {
    _mqlMatches = false; // OS prefers light
    const { applyTheme } = await import('../../src/lib/theme/apply');
    applyTheme('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it("Test 3: applyTheme('system') with OS=dark adds dark class", async () => {
    _mqlMatches = true;
    const { applyTheme } = await import('../../src/lib/theme/apply');
    applyTheme('system');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it("Test 4: applyTheme('system') with OS=light removes dark class", async () => {
    _mqlMatches = false;
    document.documentElement.classList.add('dark');
    const { applyTheme } = await import('../../src/lib/theme/apply');
    applyTheme('system');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('Test 5: After applyTheme("system"), an OS dark↔light flip auto-re-applies', async () => {
    _mqlMatches = false;
    const { applyTheme } = await import('../../src/lib/theme/apply');
    applyTheme('system');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    fireOSDarkModeFlip(true);
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    fireOSDarkModeFlip(false);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it("Test 6: applyTheme('dark') after applyTheme('system') tears down the matchMedia listener (no leak)", async () => {
    _mqlMatches = false;
    const { applyTheme } = await import('../../src/lib/theme/apply');
    applyTheme('system');
    expect(_mqlListeners.length).toBe(1);

    applyTheme('dark');
    // System listener removed
    expect(_mqlListeners.length).toBe(0);
    // Dark hard-pin holds
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // Even if OS flips to light, we stay dark (no listener)
    fireOSDarkModeFlip(false);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});

describe('bootstrapTheme — storage round-trip + cross-context propagation', () => {
  it('Test 7: bootstrapTheme reads clipper:options:general, applies, and re-applies on storage.onChanged', async () => {
    // Seed sync store with theme=dark (matches the production storage key
    // shape from src/lib/options/storage.ts — NO `:sync` suffix).
    syncStore['clipper:options:general'] = {
      theme: 'dark',
      defaultDestination: 'download',
      defaultExtractionMode: 'auto',
      defaultTemplateId: 'builtin:article',
      noteNameFormat: '{{title|safe_name}}',
      includeFrontmatterByDefault: true,
    };

    const { bootstrapTheme } = await import('../../src/lib/theme/apply');
    const cleanup = await bootstrapTheme();

    // Initial apply uses the persisted preference.
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // Storage onChanged listener was installed.
    expect(onChangedHandler).not.toBeNull();

    // Now simulate cross-context flip: another tab writes theme=light.
    syncStore['clipper:options:general'] = {
      theme: 'light',
      defaultDestination: 'download',
      defaultExtractionMode: 'auto',
      defaultTemplateId: 'builtin:article',
      noteNameFormat: '{{title|safe_name}}',
      includeFrontmatterByDefault: true,
    };
    fireStorageChange(
      {
        'clipper:options:general': {
          oldValue: { theme: 'dark' },
          newValue: { theme: 'light' },
        },
      },
      'sync',
    );

    // Allow the async loadGeneral().then(applyTheme) chain to settle.
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    expect(document.documentElement.classList.contains('dark')).toBe(false);

    cleanup();
  });

  it('Test 7b: bootstrapTheme also watches the local fallback key', async () => {
    // Some users will have the General row in chrome.storage.local under
    // the fallback key (oversize JSON or .sync write failure). The watcher
    // must wake on either store.
    localStore['fallback:clipper:options:general'] = {
      theme: 'light',
      defaultDestination: 'download',
      defaultExtractionMode: 'auto',
      defaultTemplateId: 'builtin:article',
      noteNameFormat: '{{title|safe_name}}',
      includeFrontmatterByDefault: true,
    };
    document.documentElement.classList.add('dark');

    const { bootstrapTheme } = await import('../../src/lib/theme/apply');
    const cleanup = await bootstrapTheme();

    // Loaded from local fallback — applied light → dark removed.
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    // Now flip to dark via the local fallback key.
    localStore['fallback:clipper:options:general'] = {
      theme: 'dark',
      defaultDestination: 'download',
      defaultExtractionMode: 'auto',
      defaultTemplateId: 'builtin:article',
      noteNameFormat: '{{title|safe_name}}',
      includeFrontmatterByDefault: true,
    };
    fireStorageChange(
      {
        'fallback:clipper:options:general': {
          oldValue: { theme: 'light' },
          newValue: { theme: 'dark' },
        },
      },
      'local',
    );

    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    cleanup();
  });
});
