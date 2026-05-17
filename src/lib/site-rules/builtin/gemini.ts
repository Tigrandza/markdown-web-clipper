// src/lib/site-rules/builtin/gemini.ts
//
// RULES-02 — Defuddle ExtractorRegistry handles gemini.google.com.
// G2 (UAT.md, plan 03-12) — contentSelector promotes h1.conversation-title +
// .conversation-container into the extracted scope; falls through gracefully
// if Gemini's DOM drifts and neither selector matches.

import type { SiteRule } from '../schema';

export const geminiRule: SiteRule = {
  id: 'builtin:gemini',
  urlPattern: 'https://gemini.google.com/*',
  priority: 'built-in',
  extractor: 'defuddle',
  contentSelector: 'h1.conversation-title, .conversation-container',
  template: 'builtin:ai-chat',
  lastEditedAt: 0,
};
