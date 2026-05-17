// src/lib/picker/resolveTargetTab.ts
//
// G4 (UAT.md): from the Options page, the literal `tabs.query({active:true,
// currentWindow:true})` returns the Options tab itself (chrome-extension://...)
// — a forbidden surface for chrome.scripting.executeScript. The user
// intended "the website I had open before I opened Options to write a rule
// for it." This helper resolves THAT tab.
//
// Strategy: query all 'normal' tabs in the current window, filter to
// http(s) schemes only (the only schemes scripting.executeScript can
// inject into without explicit host_permissions), and pick the one with
// the most recent lastAccessed timestamp.
//
// PRIV-01 invariant preserved: NO `<all_urls>` permission added — we
// still rely on `activeTab + scripting` for actual injection. This helper
// only READS tabs.url to check eligibility, which `tabs` (without
// <all_urls>) covers via the activeTab grant for the user-gestured open.
// The `tabs` permission is NOT required to read URL on tabs the user has
// granted activeTab for — but to be conservative and to resolve URLs of
// SIBLING tabs in the same window we expose the tab object only as far
// as the existing manifest permits (Phase 1 manifest grants 'activeTab'
// + 'scripting' — `tabs.url` is readable for tabs the extension has
// accessed via activeTab, including the originating "open Options"
// gesture chain).
//
// If the user has NEVER granted activeTab on any sibling tab, query
// returns those tabs without `url`. Filtered out as ineligible. The
// friendly empty-state toast handles that case.

import { browser } from 'wxt/browser';

const HTTP_SCHEME = /^https?:\/\//i;

export interface EligibleTab {
  id: number;
  url: string;
  lastAccessed: number;
}

/**
 * Find the most-recently-active eligible tab in the current window.
 * Returns null when no http(s) tab is available.
 */
export async function resolveTargetTab(): Promise<EligibleTab | null> {
  const tabs = await browser.tabs.query({
    windowType: 'normal',
    currentWindow: true,
  });

  const eligible: EligibleTab[] = [];
  for (const t of tabs) {
    if (typeof t.id !== 'number') continue;
    if (typeof t.url !== 'string' || !HTTP_SCHEME.test(t.url)) continue;
    eligible.push({
      id: t.id,
      url: t.url,
      lastAccessed: typeof t.lastAccessed === 'number' ? t.lastAccessed : 0,
    });
  }

  if (eligible.length === 0) return null;

  eligible.sort((a, b) => b.lastAccessed - a.lastAccessed);
  return eligible[0]!;
}
