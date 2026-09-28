// src/lib/templates/autoPick.ts
// D-09 auto-pick chain (top to bottom):
//   1. user-installed custom whose triggers match (specificity wins)
//   2. built-in by URL pattern + schema.org type (AI-chat first, arXiv second)
//   3. Article (universal fallback)
//
// NO CACHE — deliberately (phase 07.1 plan-03, success criterion 5).
//
// This module used to memoize the resolved id PER ORIGIN in
// `clipper:templates:auto-pick-cache`, consulted before any matching ran. The
// cache was never invalidated, and because it was keyed on ORIGIN rather than
// on the full URL it was actively wrong on every multi-surface host: clipping
// https://chatgpt.com/ (the homepage → Article) pinned `builtin:article` onto
// the whole origin, so every later https://chatgpt.com/c/<id> conversation on
// that profile resolved to Article too. The 2026-08-26 diagnosis
// (.planning/debug/aichat-app-page-clip-broken.md, symptom 2) recorded that
// the pin survived manual clearing attempts.
//
// What the cache bought: skipping two chrome.storage reads plus a handful of
// regex tests, once per clip — microseconds on a path that then runs Defuddle
// and Turndown over a whole document. What it cost: a correctness bug that
// silently mis-templated every clip on an affected origin. That trade is not
// close, so the cache is gone rather than made path-aware. Re-introducing any
// memoization here MUST key on the full URL, not the origin.
//
// Legacy `clipper:templates:auto-pick-cache` entries are purged from real
// profiles by a one-time startup sweep in the SW
// (entrypoints/background/index.ts).

import { aiChatTemplate } from './builtin/aiChat';
import { arxivTemplate } from './builtin/arxiv';
import { articleTemplate } from './builtin/article';
import { triggersMatch, triggerSpecificity } from './triggers';
import { loadUserTemplates } from './storage';

export async function autoPickTemplate(
  url: string,
  schemaOrgTypes: string[] = [],
): Promise<string> {
  const userMap = await loadUserTemplates();
  const userTemplates = Object.values(userMap);

  // Step 1: user templates (specificity tiebreak)
  const userMatches = userTemplates.filter((t) =>
    triggersMatch(t.triggers, url, schemaOrgTypes),
  );
  if (userMatches.length > 0) {
    userMatches.sort(
      (a, b) => triggerSpecificity(b.triggers) - triggerSpecificity(a.triggers),
    );
    return userMatches[0]!.id;
  }

  // Step 2: built-ins (AI-chat first, arXiv second)
  for (const t of [aiChatTemplate, arxivTemplate]) {
    if (triggersMatch(t.triggers, url, schemaOrgTypes)) {
      return t.id;
    }
  }

  // Step 3: Article fallback (universal — empty triggers means it never
  // matches via triggersMatch, so we land here directly).
  return articleTemplate.id;
}
