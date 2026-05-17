// src/lib/site-rules/builtin/reddit.ts
//
// RULES-02 — Defuddle ExtractorRegistry handles reddit.com comment threads.
// Subdomain wildcard `*.reddit.com` covers `www.reddit.com`, `old.reddit.com`,
// `np.reddit.com`. Article-template binding (comment threads render as a
// flat post + thread structure that fits the article model).

import type { SiteRule } from '../schema';

export const redditRule: SiteRule = {
  id: 'builtin:reddit',
  urlPattern: 'https://*.reddit.com/r/*/comments/*',
  priority: 'built-in',
  extractor: 'defuddle',
  template: 'builtin:article',
  lastEditedAt: 0,
};
