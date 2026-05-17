// src/lib/site-rules/storage.ts
//
// chrome.storage.local helpers for user-authored site rules.
// Storage key: literal `clipper:site-rules:user` per Phase 3 prefix
// decision (plan-01 conventions; see also src/lib/templates/storage.ts).
//
// Free edition: user site-rule create/edit/delete was removed. Only
// built-in site rules ship (auto-applied, rendered read-only in Options).
// loadUserRules is retained because the rules registry still reads the
// (now-empty for fresh installs) user-rule record.
//
// T-RULES-04: Zod re-validation on every read. Corrupt entries → empty
// record (graceful failure, no throw).

import { z } from 'zod';
import { SiteRuleSchema, type SiteRule } from './schema';

const KEY = 'clipper:site-rules:user';

const SiteRuleRecordSchema = z.record(z.string(), SiteRuleSchema);

export async function loadUserRules(): Promise<Record<string, SiteRule>> {
  const result = await chrome.storage.local.get(KEY);
  const parsed = SiteRuleRecordSchema.safeParse(result[KEY]);
  return parsed.success ? parsed.data : {};
}
