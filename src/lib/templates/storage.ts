// src/lib/templates/storage.ts
// T-TMPL-01: Zod re-validation on read; corrupt entries return empty record.
// Storage key prefix `clipper:` matches src/lib/images/modes.ts:20 +
// src/lib/destinations/lastUsed.ts:29-31 convention.
//
// Free edition: user template create/edit/import/delete was removed. Only
// built-in templates ship (rendered read-only in Options). loadUserTemplates
// is retained because the auto-pick path still reads the (now-empty for fresh
// installs) user-template record; the auto-pick cache helpers remain.
//
// Templates and the auto-pick cache live in chrome.storage.local (D-21
// storage tier mapping). They are NEVER written to chrome.storage.sync —
// templates can exceed the 8KB-per-item quota (long noteContentFormat).

import { z } from 'zod';
import { TemplateSchema, type Template } from './schema';

const TEMPLATES_KEY = 'clipper:templates:user';
const AUTO_PICK_CACHE_KEY = 'clipper:templates:auto-pick-cache';

const TemplateRecordSchema = z.record(z.string(), TemplateSchema);
const AutoPickCacheSchema = z.record(z.string(), z.string());

export async function loadUserTemplates(): Promise<Record<string, Template>> {
  const result = await chrome.storage.local.get(TEMPLATES_KEY);
  const parsed = TemplateRecordSchema.safeParse(result[TEMPLATES_KEY]);
  return parsed.success ? parsed.data : {};
}

export async function loadAutoPickCache(): Promise<Record<string, string>> {
  const result = await chrome.storage.local.get(AUTO_PICK_CACHE_KEY);
  const parsed = AutoPickCacheSchema.safeParse(result[AUTO_PICK_CACHE_KEY]);
  return parsed.success ? parsed.data : {};
}

export async function saveAutoPickCache(
  origin: string,
  templateId: string,
): Promise<void> {
  const cache = await loadAutoPickCache();
  cache[origin] = templateId;
  await chrome.storage.local.set({ [AUTO_PICK_CACHE_KEY]: cache });
}

export async function clearAutoPickCache(): Promise<void> {
  await chrome.storage.local.remove(AUTO_PICK_CACHE_KEY);
}
