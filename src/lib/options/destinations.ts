// src/lib/options/destinations.ts
// D-23 (subfolder paths) + D-21 (Obsidian URI threshold) — closes Phase 2 D-13
// (subfolder paths become user-configurable in Options → Destinations).
//
// Storage tier: chrome.storage.local directly. Subfolder strings + a small
// numeric threshold are tiny but conceptually device-local (per-device vault
// layout) — we deliberately do NOT roam these via .sync. Mirrors privacy.ts
// posture; options/general.ts uses .sync because theme/template prefs are
// genuinely user-device-portable, whereas subfolder layout is tied to the
// FSA vault picked on this machine.
//
// Storage key (literal, per Phase 3 prefix convention locked in plan-01):
//   `clipper:options:destinations`
//
// Validation invariants (D-23 — also enforced in the UI for inline error
// surfacing): subfolder paths may NOT start with `/`, MUST NOT contain `..`,
// and each `/`-delimited segment MUST round-trip through `sanitizeFilename`
// unchanged. The Zod refine below covers the prefix + traversal cases; the
// per-segment sanitization check is performed at the UI boundary because
// importing `sanitizeFilename` here would create a UI-only dependency in a
// pure-storage module.

import { z } from 'zod';

const KEY = 'clipper:options:destinations';

const SubfolderSchema = z
  .string()
  .refine(
    (s) => !s.startsWith('/') && !s.includes('..'),
    'Path may not start with / or contain ..',
  );

export const DestinationsSettingsSchema = z.object({
  /** D-23 — default `Clippings/` (notes subfolder under vault root). */
  subfolderClippings: SubfolderSchema.default('Clippings'),
  /** D-23 — default `attachments/` (image folder parent under vault root). */
  subfolderAttachments: SubfolderSchema.default('attachments'),
  /**
   * D-21 — default 8000 chars. Above this, the Obsidian destination falls
   * back from `obsidian://new?content=...` (data-URL-style payload) to
   * FSA-write + `obsidian://open?...` (open-already-saved-file). UI-SPEC
   * line 465 caps at 32000 but Phase 3 plans elsewhere reference 64000;
   * the wider range is safer for power users and the Zod schema is the
   * source of truth here.
   */
  obsidianUriThreshold: z.number().int().min(1000).max(64000).default(8000),
  /**
   * D-12 — default visibility for new gists. `false` = secret (the
   * privacy-preserving default); `true` = public. Surface: Options →
   * Destinations → Gist subsection radio-group ("Default visibility for
   * new gists" — UI-SPEC line 226 + Open Items #5 LOCKED control type).
   * Per-clip override via the popup public-toggle parameter row (D-12)
   * is sticky-per-clip, NOT sticky-globally — only this default persists.
   *
   * Storage-key naming note: CONTEXT.md <specifics> line 619 calls out a
   * dedicated `clipper:gist:default-public` key. We deliberately fold
   * the field into the existing `clipper:options:destinations` blob
   * instead of adding a parallel storage path, per PATTERNS.md Step A
   * line 290 ("If the file uses a single blob in storage rather than
   * per-field keys, add the field to the blob"). The behavioral key
   * shape stays identical for downstream consumers.
   */
  gistDefaultPublic: z.boolean().default(false),
});
export type DestinationsSettings = z.infer<typeof DestinationsSettingsSchema>;

export async function loadDestinations(): Promise<DestinationsSettings> {
  const result = await chrome.storage.local.get(KEY);
  const parsed = DestinationsSettingsSchema.safeParse(result[KEY]);
  return parsed.success ? parsed.data : DestinationsSettingsSchema.parse({});
}

export async function saveDestinations(value: DestinationsSettings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: value });
}
