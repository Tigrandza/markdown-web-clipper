// src/lib/options/general.ts
// D-21 General section storage. Uses the existing `setOption` / `getOption`
// helpers (storage.ts) which transparently handle the chrome.storage.sync
// ≤8KB primary tier with a `fallback:<key>` chrome.storage.local fallback
// per UI-02. We do NOT double-write to .local separately — that would
// divergence-prone the two tiers.
//
// Storage key (literal, per Phase 3 prefix convention locked in plan-01):
//   `clipper:options:general` — routed by setOption to either .sync or
//   .local fallback automatically.

import { z } from 'zod';
import { setOption, getOption } from './storage';

const KEY = 'clipper:options:general';

export const ThemeEnum = z.enum(['system', 'light', 'dark']);
export type Theme = z.infer<typeof ThemeEnum>;

/** Mirrors the `Destination` union from src/lib/destinations/lastUsed.ts. */
export const DefaultDestinationEnum = z.enum(['download', 'copy', 'vault', 'obsidian']);
export type DefaultDestination = z.infer<typeof DefaultDestinationEnum>;

/** Mirrors Phase 1 extraction-mode literals (entrypoints/content.ts). */
export const ExtractionModeEnum = z.enum(['auto', 'full-page', 'selection']);
export type ExtractionMode = z.infer<typeof ExtractionModeEnum>;

export const GeneralSettingsSchema = z.object({
  theme: ThemeEnum.default('system'),
  defaultDestination: DefaultDestinationEnum.default('download'),
  defaultExtractionMode: ExtractionModeEnum.default('auto'),
  defaultTemplateId: z.string().default('builtin:article'),
  noteNameFormat: z.string().default('{{title|safe_name}}'),
  includeFrontmatterByDefault: z.boolean().default(true),
});
export type GeneralSettings = z.infer<typeof GeneralSettingsSchema>;

export async function loadGeneral(): Promise<GeneralSettings> {
  const raw = await getOption<unknown>(KEY);
  const parsed = GeneralSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : GeneralSettingsSchema.parse({});
}

export async function saveGeneral(value: GeneralSettings): Promise<void> {
  // setOption writes to chrome.storage.sync first; falls back to
  // chrome.storage.local under `fallback:clipper:options:general` if the
  // serialized payload exceeds the 8KB per-item quota. We never write
  // both tiers — the helper guarantees a single source of truth.
  await setOption(KEY, value);
}
