// Tests for src/lib/picker/resolveTargetTab.ts (Phase 3 Plan 14 — gap closure G4).
//
// G4 (UAT.md): from the Options page (now a real tab post-G1), the literal
// `tabs.query({active:true,currentWindow:true})` returns the Options tab
// itself (chrome-extension://...) — a forbidden surface for
// chrome.scripting.executeScript. resolveTargetTab() finds the user's
// most-recently-active http(s) content tab instead.
//
// Mock pattern: module-level interception of "wxt/browser" via Vitest's
// vi.mock at the top of this file so the helper's
// `import { browser } from 'wxt/browser'` resolves to our stub.
// Pattern mirrors __tests__/options/storage.test.ts (vi.stubGlobal style)
// but uses vi.mock for module-level interception which is the correct
// shape for ESM module imports under Vitest. Top-level await on the
// dynamic import guarantees the const factory has run before the helper
// loads.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const tabsQuery = vi.fn();

vi.mock('wxt/browser', () => ({
  browser: {
    tabs: { query: tabsQuery },
  },
}));

// Import AFTER vi.mock — top-level await so the mock is established
// before resolveTargetTab captures the `browser` reference.
const { resolveTargetTab } = await import('@/lib/picker/resolveTargetTab');

type MockTab = { id?: number; url?: string; lastAccessed?: number };

function mockTabs(tabs: MockTab[]): void {
  tabsQuery.mockResolvedValue(tabs);
}

describe('resolveTargetTab — G4 (UAT.md)', () => {
  beforeEach(() => {
    tabsQuery.mockReset();
  });

  it('returns null when no http(s) tabs exist', async () => {
    mockTabs([
      { id: 1, url: 'chrome://extensions/', lastAccessed: 100 },
      { id: 2, url: 'chrome-extension://abc/options.html', lastAccessed: 200 },
    ]);
    expect(await resolveTargetTab()).toBeNull();
  });

  it('returns the only http(s) tab when one exists', async () => {
    mockTabs([
      { id: 1, url: 'chrome://extensions/', lastAccessed: 100 },
      { id: 2, url: 'https://example.com', lastAccessed: 50 },
    ]);
    const r = await resolveTargetTab();
    expect(r?.id).toBe(2);
    expect(r?.url).toBe('https://example.com');
  });

  it('picks the most-recently-accessed http(s) tab among many', async () => {
    mockTabs([
      { id: 1, url: 'https://a.example.com', lastAccessed: 100 },
      { id: 2, url: 'https://b.example.com', lastAccessed: 300 },
      { id: 3, url: 'https://c.example.com', lastAccessed: 200 },
    ]);
    const r = await resolveTargetTab();
    expect(r?.id).toBe(2);
  });

  it('excludes chrome:// even if most recently accessed', async () => {
    mockTabs([
      { id: 1, url: 'chrome://extensions/', lastAccessed: 999 },
      { id: 2, url: 'https://example.com', lastAccessed: 100 },
    ]);
    const r = await resolveTargetTab();
    expect(r?.id).toBe(2);
  });

  it('excludes file:// URLs', async () => {
    mockTabs([
      { id: 1, url: 'file:///Users/me/page.html', lastAccessed: 999 },
      { id: 2, url: 'https://example.com', lastAccessed: 100 },
    ]);
    const r = await resolveTargetTab();
    expect(r?.id).toBe(2);
  });

  it('excludes chrome-extension:// (the G4 bug surface)', async () => {
    mockTabs([
      { id: 1, url: 'chrome-extension://abc/options.html', lastAccessed: 999 },
      { id: 2, url: 'https://example.com', lastAccessed: 100 },
    ]);
    const r = await resolveTargetTab();
    expect(r?.id).toBe(2);
  });

  it('returns the full EligibleTab shape for empty-state messaging callers', async () => {
    mockTabs([{ id: 7, url: 'https://x.com/i/grok', lastAccessed: 42 }]);
    const r = await resolveTargetTab();
    expect(r).toEqual({ id: 7, url: 'https://x.com/i/grok', lastAccessed: 42 });
  });
});
