// src/lib/destinations/lastUsed.ts
//
// D-06: last-used destination per origin, persisted in chrome.storage.local.
// D-34: keyboard shortcut + context menu use this same per-origin resolution.
// D-05 (Phase 4 plan-03): GLOBAL last-used destination for the batch flow.
// Batch isn't origin-bound (it spans many tabs), so we add a parallel
// `_global` keyed slot. The underscore prefix is unambiguously NOT a real
// origin (origins always start with a scheme), so collision with a literal
// per-origin entry is impossible. The Privacy section's "Clear last-used"
// handler matches the `clipper:dest:` prefix and clears `_global` too — no
// extra wiring needed there.
//
// Mirrors the Phase 1 mode-per-origin pattern in entrypoints/content.ts
// (loadLastMode / saveLastMode lines 22-37). Same get/set/validate idiom;
// same `clipper:<thing>:<origin>` storage key shape; default fallback for
// invalid stored values.
//
// Used by:
//   - entrypoints/background/contextMenus.ts (right-click "Clip page" → resolve
//     destination from this helper before dispatching)
//   - entrypoints/background/commands.ts (Alt+Shift+C clip_default → same path)
//   - the popup may also read it on open to render the current default
//   - entrypoints/popup/components/Overflow batch menu (Phase 4 plan-04) reads
//     the global default; D-04 filter (clipboard+obsidian → vault, else
//     download) is applied at the call site, NOT here. This module stays a
//     pure storage abstraction.

// Free edition: the Gist destination is Pro and is absent from this union.
export type Destination = 'download' | 'copy' | 'vault' | 'obsidian';

const VALID: ReadonlySet<Destination> = new Set<Destination>([
  'download',
  'copy',
  'vault',
  'obsidian',
]);

/** D-06 default — matches the Phase 1 baseline destination. */
const DEFAULT: Destination = 'download';

const GLOBAL_KEY = 'clipper:dest:_global';

function destStorageKey(origin: string): string {
  return `clipper:dest:${origin}`;
}

export async function loadLastDest(origin: string): Promise<Destination> {
  const key = destStorageKey(origin);
  const result = await chrome.storage.local.get(key);
  const value = result[key];
  return VALID.has(value as Destination) ? (value as Destination) : DEFAULT;
}

export async function saveLastDest(
  origin: string,
  dest: Destination,
): Promise<void> {
  await chrome.storage.local.set({ [destStorageKey(origin)]: dest });
}

/**
 * D-05 (Phase 4): the global last-used destination, used by the batch flow
 * which isn't origin-bound. Same default + validation as the per-origin
 * pair; persisted under `clipper:dest:_global`.
 */
export async function loadGlobalLastDest(): Promise<Destination> {
  const result = await chrome.storage.local.get(GLOBAL_KEY);
  const value = result[GLOBAL_KEY];
  return VALID.has(value as Destination) ? (value as Destination) : DEFAULT;
}

export async function saveGlobalLastDest(dest: Destination): Promise<void> {
  await chrome.storage.local.set({ [GLOBAL_KEY]: dest });
}
