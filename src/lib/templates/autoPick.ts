// src/lib/templates/autoPick.ts
// D-09 auto-pick chain (top to bottom):
//   1. user-installed custom whose triggers match (specificity wins)
//   2. built-in by URL pattern + schema.org type (AI-chat first, arXiv second)
//   3. Article (universal fallback)
//
// Cache layer per Open Question #1 resolution: cache last-resolved id
// per origin in clipper:templates:auto-pick-cache; cache invalidates
// on user manual override (cleared by popup on session-end via
// clearAutoPickCache).

import { aiChatTemplate } from './builtin/aiChat';
import { arxivTemplate } from './builtin/arxiv';
import { articleTemplate } from './builtin/article';
import { triggersMatch, triggerSpecificity } from './triggers';
import {
  loadUserTemplates,
  loadAutoPickCache,
  saveAutoPickCache,
} from './storage';

export async function autoPickTemplate(
  url: string,
  schemaOrgTypes: string[] = [],
): Promise<string> {
  // Cache lookup (per-origin) — skip re-evaluation for rapid re-clips
  const origin = safeOrigin(url);
  if (origin) {
    const cache = await loadAutoPickCache();
    const cached = cache[origin];
    if (cached) return cached;
  }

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
    const id = userMatches[0]!.id;
    if (origin) await saveAutoPickCache(origin, id);
    return id;
  }

  // Step 2: built-ins (AI-chat first, arXiv second)
  for (const t of [aiChatTemplate, arxivTemplate]) {
    if (triggersMatch(t.triggers, url, schemaOrgTypes)) {
      if (origin) await saveAutoPickCache(origin, t.id);
      return t.id;
    }
  }

  // Step 3: Article fallback (universal — empty triggers means it never
  // matches via triggersMatch, so we land here directly).
  const id = articleTemplate.id;
  if (origin) await saveAutoPickCache(origin, id);
  return id;
}

function safeOrigin(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
