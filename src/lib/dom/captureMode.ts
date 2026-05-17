// src/lib/dom/captureMode.ts
//
// Phase 4 plan-13 (gap closure NEW-01):
// Shared per-origin capture-mode storage. Extracted from
// entrypoints/content.ts so:
//   - entrypoints/background/commands.ts can READ the user's last-flipped
//     mode (load) instead of hardcoding the auto value on every
//     keyboard-shortcut clip
//   - entrypoints/popup/components/ClipTab.tsx can WRITE the popup-side
//     setMode flip (e.g. low-content toast → Full Page) so the SW shortcut
//     handler picks up the user's intent
//
// Storage key: `clipper:mode:<origin>` (chrome.storage.local). This is the
// same key entrypoints/content.ts has used since Phase 1 — reuse, do NOT
// introduce a parallel key.

import type { CaptureMode } from './serializeDom';

/** Storage-key builder. */
export function modeStorageKey(origin: string): string {
  return `clipper:mode:${origin}`;
}

/**
 * Read the persisted last-used capture mode for an origin. Returns the
 * default capture mode (the auto value) for unset / invalid / empty-origin
 * inputs (defensive — caller doesn't have to pre-check).
 */
export async function loadLastMode(origin: string): Promise<CaptureMode> {
  if (!origin) return 'auto';
  try {
    const key = modeStorageKey(origin);
    const result = await chrome.storage.local.get(key);
    const value = result[key];
    if (value === 'auto' || value === 'full-page' || value === 'selection') return value;
  } catch {
    // chrome.storage.local read failure → fall through to default
  }
  return 'auto';
}

/**
 * Persist the per-origin last-used capture mode. Silently ignores empty
 * origins so callers don't need to guard.
 */
export async function saveLastMode(origin: string, mode: CaptureMode): Promise<void> {
  if (!origin) return;
  try {
    await chrome.storage.local.set({ [modeStorageKey(origin)]: mode });
  } catch {
    // chrome.storage.local write failure → silently drop (best-effort)
  }
}
