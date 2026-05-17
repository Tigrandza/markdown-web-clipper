// src/lib/options/privacy.ts
// D-21 Privacy section storage.
//
// PRIV-02 invariant: update-check toggle is OFF and read-only in Phase 3 — no
// remote-call infrastructure ships in v1. The schema persists the user's
// stated preference; the UI hard-codes the toggle to `disabled checked={false}`.
//
// Storage tier: chrome.storage.local directly (this is a small object and
// privacy state should NOT roam via .sync — explicit decision; the per-device
// privacy preference is intentionally not a synced setting).

import { z } from 'zod';

const KEY = 'clipper:options:privacy';

export const PrivacySettingsSchema = z.object({
  /** UI-05 — explicit user opt-in for Sentry error reporting. Default OFF. */
  sentryOptIn: z.boolean().default(false),
  /** PRIV-02 — read-only in Phase 3 UI; field exists for v1.1 wiring. */
  updateCheckOptIn: z.boolean().default(false),
});
export type PrivacySettings = z.infer<typeof PrivacySettingsSchema>;

export async function loadPrivacy(): Promise<PrivacySettings> {
  const result = await chrome.storage.local.get(KEY);
  const parsed = PrivacySettingsSchema.safeParse(result[KEY]);
  return parsed.success ? parsed.data : PrivacySettingsSchema.parse({});
}

export async function savePrivacy(value: PrivacySettings): Promise<void> {
  await chrome.storage.local.set({ [KEY]: value });
}
