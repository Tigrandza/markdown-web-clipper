// src/lib/site-rules/registry.ts
//
// D-17 merge: user rules first (priority='user'), then built-ins. The actual
// ranking happens inside `pickBestRule` — registry just concatenates the two
// pools and lets the sort decide.
//
// Pure async glue layer between storage + match + builtin.

import { pickBestRule } from './match';
import { loadUserRules } from './storage';
import { BUILTIN_SITE_RULES } from './builtin';
import type { SiteRule } from './schema';

export async function resolveSiteRule(url: string): Promise<SiteRule | null> {
  const userMap = await loadUserRules();
  const merged: SiteRule[] = [...Object.values(userMap), ...BUILTIN_SITE_RULES];
  return pickBestRule(merged, url);
}

export async function loadAllRules(): Promise<{
  builtin: SiteRule[];
  user: SiteRule[];
}> {
  const userMap = await loadUserRules();
  return { builtin: BUILTIN_SITE_RULES, user: Object.values(userMap) };
}
