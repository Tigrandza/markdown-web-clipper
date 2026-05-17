// src/lib/site-rules/builtin/chatgpt.ts
//
// RULES-02 — Defuddle 0.18.1 ships ChatGPTExtractor in its ExtractorRegistry
// (RESEARCH §Pattern 3 lines 543-580). We just declare the URL glob and bind
// to the AI-chat template (D-09 step 2). No custom contentSelector needed.

import type { SiteRule } from '../schema';

export const chatGPTRule: SiteRule = {
  id: 'builtin:chatgpt',
  urlPattern: 'https://chatgpt.com/*',
  priority: 'built-in',
  extractor: 'defuddle',
  template: 'builtin:ai-chat',
  lastEditedAt: 0,
};
