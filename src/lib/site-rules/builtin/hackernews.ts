// src/lib/site-rules/builtin/hackernews.ts
//
// RULES-02 — Defuddle ExtractorRegistry handles news.ycombinator.com item
// pages. Article-template binding for comment threads.

import type { SiteRule } from '../schema';

export const hackerNewsRule: SiteRule = {
  id: 'builtin:hackernews',
  urlPattern: 'https://news.ycombinator.com/item*',
  priority: 'built-in',
  extractor: 'defuddle',
  template: 'builtin:article',
  lastEditedAt: 0,
};
