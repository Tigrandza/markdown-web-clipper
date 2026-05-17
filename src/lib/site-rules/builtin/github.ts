// src/lib/site-rules/builtin/github.ts
//
// RULES-02 — Defuddle ExtractorRegistry handles github.com issues / pull
// requests / discussions. Three separate SiteRule entries (one per surface)
// for resolver clarity; URL is the keying mechanism for D-17 dispatch.
// Article-template binding for thread-style content.

import type { SiteRule } from '../schema';

export const githubIssuesRule: SiteRule = {
  id: 'builtin:github-issues',
  urlPattern: 'https://github.com/*/issues/*',
  priority: 'built-in',
  extractor: 'defuddle',
  template: 'builtin:article',
  lastEditedAt: 0,
};

export const githubPullsRule: SiteRule = {
  id: 'builtin:github-pulls',
  urlPattern: 'https://github.com/*/pull/*',
  priority: 'built-in',
  extractor: 'defuddle',
  template: 'builtin:article',
  lastEditedAt: 0,
};

export const githubDiscussionsRule: SiteRule = {
  id: 'builtin:github-discussions',
  urlPattern: 'https://github.com/*/discussions/*',
  priority: 'built-in',
  extractor: 'defuddle',
  template: 'builtin:article',
  lastEditedAt: 0,
};
