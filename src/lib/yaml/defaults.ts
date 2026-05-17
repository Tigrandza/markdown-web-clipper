// src/lib/yaml/defaults.ts (MODIFIED in Phase 3 plan-01)
// RESEARCH.md Modification 1 — Article defaults now derived from
// articleTemplate via buildPropertiesFromTemplate. Public signature
// unchanged for back-compat with Phase 2 callers
// (entrypoints/popup/store.ts:188-192, ClipTab.tsx:189-192,280-286).
//
// Phase 2 D-16 mapping (unchanged at the wrapper boundary):
//   title       <- input.title
//   source      <- input.url            (REQUIRED — no fallback)
//   author      <- input.author         ?? ''
//   published   <- input.published      ?? ''
//   created     <- new Date().toISOString().slice(0, 10)
//                  OR input.created if explicitly provided
//   description <- input.description    ?? ''
//   tags        <- input.tags           ?? ['clippings']
//
// Wrapper override pattern: the underlying articleTemplate.properties
// hardcodes `value: 'clippings'` (multitext) and `value: '{{date}}'`
// for tags/created. The wrapper post-overrides those keys when the
// caller supplies explicit values, which preserves the Phase 2
// __tests__/yaml/defaults.test.ts contract (Test 1 passes
// tags: ['ai'] and expects tags: ['ai']).

import { articleTemplate } from '@/lib/templates/builtin/article';
import { buildPropertiesFromTemplate } from '@/lib/yaml/fromTemplate';
import type { YamlDoc } from '@/lib/yaml/serialize';
import { buildInterpolatorCtx } from '@/lib/templates/interpolator';

export interface ArticleDefaultsInput {
  /** Page title — usually Defuddle's extracted title, possibly user-edited. */
  title: string;
  /** Source URL — `browser.tabs[0].url` from Phase 1. Always present. */
  url: string;
  author?: string;
  published?: string;
  description?: string;
  tags?: string[];
  /** Phase 3 addition — explicit override of `created`; legacy callers omit. */
  created?: string;
}

export function buildArticleDefaults(input: ArticleDefaultsInput): YamlDoc {
  const ctx = buildInterpolatorCtx({
    title: input.title || '',
    url: input.url,
    author: input.author ?? '',
    published: input.published ?? '',
    description: input.description ?? '',
    site: '', // legacy callers don't supply
    content: '', // unused by Article properties
    selection: '',
    tags: '', // overridden post-build; see below
    wordCount: 0,
  });
  const doc = buildPropertiesFromTemplate(articleTemplate, ctx);
  // Caller-side overrides: preserve Phase 2 __tests__/yaml/defaults.test.ts
  // semantics. articleTemplate hardcodes tags='clippings' multitext;
  // when the caller provides tags, the wrapper takes precedence.
  if (input.tags !== undefined) doc['tags'] = input.tags;
  else doc['tags'] = ['clippings']; // Phase 2 D-16 default fallback
  if (input.created !== undefined) doc['created'] = input.created;
  return doc;
}
