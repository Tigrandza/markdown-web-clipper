// src/lib/site-rules/builtin/arxiv.ts
//
// RULES-02 — arXiv is the ONE site Defuddle's ExtractorRegistry doesn't have
// (RESEARCH §Pattern 3 lines 567-579). We declare explicit `contentSelector`
// + `removeSelectors` so the offscreen DOM pre-pass narrows to abstract +
// authors + dates and strips the navigation/pagination chrome before
// Defuddle runs.

import type { SiteRule } from '../schema';

export const arxivRule: SiteRule = {
  id: 'builtin:arxiv',
  urlPattern: 'https://arxiv.org/abs/*',
  priority: 'built-in',
  extractor: 'defuddle',
  contentSelector: '.ltx_authors, .ltx_abstract, .ltx_dates, #abs',
  removeSelectors: ['.ltx_navigation', '.ltx_pagination'],
  template: 'builtin:arxiv',
  lastEditedAt: 0,
};
