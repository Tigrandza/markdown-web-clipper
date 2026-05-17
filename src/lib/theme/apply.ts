// src/lib/theme/apply.ts
//
// G3 (UAT.md): single source of truth for applying the user's theme
// preference to the document root. Called from BOTH
// entrypoints/options/main.tsx AND entrypoints/popup/main.tsx so the
// <html class="dark"> cascade reaches every styled element via Tailwind
// v4's @custom-variant dark (&:is(.dark *)) selector (assets/style.css).
//
// Three modes:
//   'system' — track window.matchMedia('(prefers-color-scheme: dark)')
//              with a `change` listener; re-apply on OS toggle.
//   'dark'   — pin <html class="dark"> regardless of OS.
//   'light'  — pin <html> WITHOUT the dark class regardless of OS.
//
// Storage round-trip:
//   bootstrapTheme() loads `clipper:options:general` (via the existing
//   loadGeneral helper, which reads .local fallback first, then .sync —
//   matching src/lib/options/storage.ts), applies, and listens on
//   chrome.storage.onChanged so theme edits in one extension context
//   (e.g. Options) propagate live to other open contexts (popup, second
//   Options tab).
//
// Storage keys watched (real ones — verified vs. src/lib/options/storage.ts):
//   sync       : `clipper:options:general`
//   local fb   : `fallback:clipper:options:general`
//
// Cleanup:
//   bootstrapTheme returns a cleanup function for tests; production code
//   ignores it (the listeners live for the lifetime of the page, which
//   for popup is a few seconds and for Options is until close).

import { loadGeneral, type Theme } from '@/lib/options/general';

const STORAGE_KEY_SYNC = 'clipper:options:general';
const STORAGE_KEY_LOCAL_FALLBACK = 'fallback:clipper:options:general';

let mediaQueryList: MediaQueryList | null = null;
let mediaQueryHandler: ((e: MediaQueryListEvent) => void) | null = null;

function clearSystemListener(): void {
  if (mediaQueryList && mediaQueryHandler) {
    mediaQueryList.removeEventListener('change', mediaQueryHandler);
  }
  mediaQueryList = null;
  mediaQueryHandler = null;
}

/**
 * Apply a theme preference. Pure side-effect on document.documentElement.
 * Idempotent for 'light'/'dark'; for 'system' installs (or re-installs)
 * a single matchMedia listener that auto-flips on OS preference change.
 *
 * Switching FROM 'system' TO 'dark' or 'light' tears the listener down —
 * no leak, manual override hard-pins.
 *
 * Plan-15 bundle-recovery: previously had a private setDarkClass(on)
 * helper; inlined to a single classList.toggle expression at each branch.
 */
export function applyTheme(pref: Theme): void {
  clearSystemListener();
  const cl = document.documentElement.classList;
  if (pref === 'dark') {
    cl.add('dark');
    return;
  }
  if (pref === 'light') {
    cl.remove('dark');
    return;
  }
  // 'system'
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  cl.toggle('dark', mql.matches);
  const handler = (e: MediaQueryListEvent): void => {
    cl.toggle('dark', e.matches);
  };
  mql.addEventListener('change', handler);
  mediaQueryList = mql;
  mediaQueryHandler = handler;
}

/**
 * Mount-time bootstrap: applies 'system' synchronously up front (covers
 * first paint), then loads the persisted preference and re-applies if it
 * differs. Installs a chrome.storage.onChanged listener that re-applies
 * when the user changes theme in another open extension context.
 *
 * Returns a cleanup function. Production callers don't use it (page
 * lifetime); tests do.
 */
export async function bootstrapTheme(): Promise<() => void> {
  // Default to 'system' synchronously so first paint matches OS — even if
  // the storage read is slow we don't flash a light page on a dark OS.
  applyTheme('system');

  try {
    const general = await loadGeneral();
    applyTheme(general.theme);
  } catch {
    // loadGeneral failures already fall back to defaults internally.
    // Even so, leave us in 'system' mode rather than crashing.
  }

  // Listen for cross-context theme edits.
  const onStorageChange = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName !== 'sync' && areaName !== 'local') return;
    if (
      !(STORAGE_KEY_SYNC in changes) &&
      !(STORAGE_KEY_LOCAL_FALLBACK in changes)
    ) {
      return;
    }
    // Re-load and re-apply (loadGeneral handles tier merge).
    void loadGeneral().then((g) => applyTheme(g.theme));
  };
  chrome.storage.onChanged.addListener(onStorageChange);

  return () => {
    chrome.storage.onChanged.removeListener(onStorageChange);
    clearSystemListener();
  };
}
