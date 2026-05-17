// src/lib/images/modes.ts
//
// D-25: default image mode = 'reference' (Reference URL — zero network cost,
// works for every destination, aligns with the LLM-paste persona).
// D-31: image mode is GLOBAL (NOT per-origin). Storage key is the literal
// 'clipper:imageMode' — different rationale from the per-origin extraction
// mode (entrypoints/content.ts) because image mode is a workflow preference.
//
// SEAM (Wave 1 parallelism): the same z.enum literal is also declared in
// `src/lib/messages/types.ts` for the SAVE_TO_VAULT message schema. They
// MUST stay in sync. The free edition ships the 3-member set
// (skip / reference / base64); co-located was removed.

import { z } from 'zod';

export const ImageModeEnum = z.enum(['skip', 'reference', 'base64']);
export type ImageMode = z.infer<typeof ImageModeEnum>;

const STORAGE_KEY = 'clipper:imageMode';
const DEFAULT_MODE: ImageMode = 'reference'; // D-25

export async function getImageMode(): Promise<ImageMode> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const raw = result[STORAGE_KEY];
  const parsed = ImageModeEnum.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_MODE;
}

export async function setImageMode(mode: ImageMode): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: mode });
}
