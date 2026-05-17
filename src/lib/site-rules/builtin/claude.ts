// src/lib/site-rules/builtin/claude.ts
//
// RULES-02 — Defuddle ExtractorRegistry handles claude.ai. AI-chat template
// binding per D-09 step 2.

import type { SiteRule } from '../schema';

export const claudeRule: SiteRule = {
  id: 'builtin:claude',
  urlPattern: 'https://claude.ai/*',
  priority: 'built-in',
  extractor: 'defuddle',
  template: 'builtin:ai-chat',
  lastEditedAt: 0,
};
