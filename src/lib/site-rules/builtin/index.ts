// src/lib/site-rules/builtin/index.ts
//
// RULES-02 — 7 curated site rules. 6 leverage Defuddle 0.18.1's
// ExtractorRegistry transparently (chatgpt/claude/gemini/reddit/hackernews/
// github); arXiv adds explicit contentSelector + removeSelectors overrides
// because Defuddle does not ship an arXiv extractor (RESEARCH §Pattern 3).
//
// GitHub is split into 3 rules (issues / pulls / discussions) so the URL
// resolver can dispatch by exact surface.

import { chatGPTRule } from './chatgpt';
import { claudeRule } from './claude';
import { geminiRule } from './gemini';
import { redditRule } from './reddit';
import { hackerNewsRule } from './hackernews';
import {
  githubIssuesRule,
  githubPullsRule,
  githubDiscussionsRule,
} from './github';
import { arxivRule } from './arxiv';
import { SiteRuleSchema, type SiteRule } from '../schema';

export const BUILTIN_SITE_RULES: SiteRule[] = [
  chatGPTRule,
  claudeRule,
  geminiRule,
  redditRule,
  hackerNewsRule,
  githubIssuesRule,
  githubPullsRule,
  githubDiscussionsRule,
  arxivRule,
];

// Schema cross-check at import time — any drift between a rule file and
// SiteRuleSchema fails fast at module load (test or production).
for (const rule of BUILTIN_SITE_RULES) {
  const parsed = SiteRuleSchema.safeParse(rule);
  if (!parsed.success) {
    throw new Error(
      `BUILTIN_SITE_RULES schema drift: ${rule.id} — ${parsed.error.message}`,
    );
  }
}
