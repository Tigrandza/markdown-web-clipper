// src/lib/options/imageHandling.ts
// D-21 + D-25 — Image Handling section storage. Closes the Phase 2 D-25
// global-default-image-mode contract (the fallback for templates that omit
// `imageMode`), the Phase 2 IMG-01 size cap (default 200KB), the Phase 2
// IMG-03 concurrency knob (default 4), and the Phase 2 D-28 100-image-cap
// toggle.
//
// Storage tier: chrome.storage.local. Same rationale as destinations.ts —
// these are device-local rendering preferences, not roamed prefs.
//
// Storage key (literal, per Phase 3 prefix convention locked in plan-01):
//   `clipper:options:image-handling`

import { z } from 'zod';
import { ImageModeEnum } from '@/lib/messages/types';

const KEY = 'clipper:options:image-handling';

export const ImageHandlingSettingsSchema = z.object({
  /** D-25 — fallback when a template omits `imageMode`. Default 'reference'. */
  defaultMode: ImageModeEnum.default('reference'),
  /**
   * Phase 2 IMG-01 — base64 mode size cap in KB. Images larger than this
   * fall back to reference URLs. Range 10–2048 KB; default 200 KB.
   */
  sizeCapKb: z.number().int().min(10).max(2048).default(200),
  /**
   * Phase 2 IMG-03 — max concurrent image fetches. Range 1–8; default 4.
   */
  concurrency: z.number().int().min(1).max(8).default(4),
  /**
   * Phase 2 D-28 — 100-image-per-page hard cap (on/off toggle). Default ON.
   * When enabled, pages with more than 100 images surface a warning and
   * remaining images become reference URLs.
   */
  capPerPageEnabled: z.boolean().default(true),
});
export type ImageHandlingSettings = z.infer<typeof ImageHandlingSettingsSchema>;

export async function loadImageHandling(): Promise<ImageHandlingSettings> {
  const result = await chrome.storage.local.get(KEY);
  const parsed = ImageHandlingSettingsSchema.safeParse(result[KEY]);
  return parsed.success ? parsed.data : ImageHandlingSettingsSchema.parse({});
}

export async function saveImageHandling(value: ImageHandlingSettings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: value });
}
