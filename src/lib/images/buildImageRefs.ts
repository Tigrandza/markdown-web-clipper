// src/lib/images/buildImageRefs.ts
//
// Shared helper for building the SAVE_TO_VAULT.images payload from a
// pipeline imageMap. Used by BOTH the popup single-clip path
// (ClipTab.tsx → handleVaultSave / handleObsidian) AND the SW batch path
// (entrypoints/background/index.ts → createSwPipeline.SAVE_TO_VAULT
// dispatch).
//
// Why shared: extracted during Phase 4 04-REVIEW.md CR-01 fix. The popup
// owned the only copy; the SW pipeline hard-coded `images: []`, silently
// breaking co-located image co-location for every batch+vault clip AND
// permanently leaking the per-nonce blob bucket (the SAVE handler's drain
// loop iterated an empty array). Single source of truth here keeps the
// single-clip and batch behaviors aligned.
//
// base64 mode populates `entry.base64`; the `entry.filename` slot is
// retained on the type for back-compat with the offscreen imageMap shape
// but is no longer populated in the free edition (the co-located
// byte-on-disk mode was removed). Reference / skip / error entries have
// no `filename`, so they are filtered out — saveToVault writes only the
// entries that carry a filename or a base64 (inline-embed) string.

import type { ImageMapEntry } from './turndownRule';

export type { ImageMapEntry };

export interface ImageRef {
  url: string;
  filename: string;
  base64?: string;
}

/**
 * Loose entry shape accepted by buildImageRefs. The popup's local
 * PipelineSuccess.imageMap types `error` as a free-form `string`
 * (Phase 1/2 leniency); the canonical `ImageMapEntry` from
 * turndownRule.ts narrows it to the literal union. We only read
 * `filename` and `base64`, so accepting the structurally-looser shape
 * keeps both call sites (popup single-clip + SW batch) compatible
 * without forcing downstream type narrowing churn.
 */
interface ImageMapEntryLike {
  filename?: string;
  base64?: string;
  // `error?: unknown` so callers using `string` OR the literal union both fit.
  error?: unknown;
}

/**
 * Build the SAVE_TO_VAULT image refs payload from the pipeline imageMap.
 * Co-located mode populates `entry.filename`; base64 mode populates
 * `entry.base64`. Reference / skip / error entries are filtered out.
 *
 * Accepts undefined for the SW batch path (createSwPipeline closure may
 * see `processed.imageMap` as undefined when the offscreen handler
 * returned no map). Empty input → empty array.
 */
export function buildImageRefs(
  imageMap: Record<string, ImageMapEntryLike> | undefined,
): ImageRef[] {
  if (!imageMap) return [];
  const refs: ImageRef[] = [];
  for (const [url, entry] of Object.entries(imageMap)) {
    if (!entry || typeof entry.filename !== 'string') continue;
    const ref: ImageRef = { url, filename: entry.filename };
    if (typeof entry.base64 === 'string') ref.base64 = entry.base64;
    refs.push(ref);
  }
  return refs;
}
