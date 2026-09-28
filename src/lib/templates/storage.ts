// src/lib/templates/storage.ts
// T-TMPL-01: Zod re-validation on read; corrupt entries return empty record.
// Storage key prefix `clipper:` matches src/lib/images/modes.ts:20 +
// src/lib/destinations/lastUsed.ts:29-31 convention.
//
// Free edition: user template create/edit/import/delete was removed. Only
// built-in templates ship (rendered read-only in Options). loadUserTemplates
// is retained because the auto-pick path still reads the (now-empty for fresh
// installs) user-template record.
//
// Templates live in chrome.storage.local (D-21 storage tier mapping). They
// are NEVER written to chrome.storage.sync — templates can exceed the
// 8KB-per-item quota (long noteContentFormat).

import { z } from 'zod';
import { TemplateSchema, type Template } from './schema';

const TEMPLATES_KEY = 'clipper:templates:user';

const TemplateRecordSchema = z.record(z.string(), TemplateSchema);

export async function loadUserTemplates(): Promise<Record<string, Template>> {
  const result = await chrome.storage.local.get(TEMPLATES_KEY);
  const parsed = TemplateRecordSchema.safeParse(result[TEMPLATES_KEY]);
  return parsed.success ? parsed.data : {};
}

// The auto-pick cache layer (loadAutoPickCache / saveAutoPickCache /
// clearAutoPickCache + the AUTO_PICK_CACHE_KEY constant) was REMOVED in
// phase 07.1 plan-03. It was origin-keyed and never invalidated, so a single
// homepage clip pinned Article onto every conversation URL on that host. See
// the header of src/lib/templates/autoPick.ts for the full rationale.
//
// The legacy storage key is purged from existing profiles by a one-time
// startup sweep in the SW — LEGACY_AUTO_PICK_CACHE_KEY in
// entrypoints/background/index.ts. Do not re-add a cache here without keying
// it on the full URL.
