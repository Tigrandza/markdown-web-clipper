// src/lib/site-rules/match.ts
//
// D-14 Chrome match-pattern globs (NOT URLPattern API — different semantics
// per RESEARCH §Common Pitfall 2 lines 968-978).
// D-17 ranking: priority → specificity → recency.
//
// Pure functions. No I/O. Verbatim implementation of RESEARCH §Pattern 2
// (lines 504-541).

import type { SiteRule } from './schema';

/**
 * Convert a Chrome match-pattern glob (`https://*.medium.com/*`) to a regex.
 * Escapes regex metacharacters EXCEPT `*`, then maps `*` → `.*`.
 */
export function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp('^' + escaped + '$');
}

/**
 * D-17 step 2 — score a glob by literal-text length and `*` count. Higher
 * score = more-specific. The factor of 10 makes literal-text differences
 * dominate `*`-count differences.
 */
export function specificity(pattern: string): number {
  const stars = (pattern.match(/\*/g) ?? []).length;
  const nonWildLen = pattern.replace(/\*/g, '').length;
  return nonWildLen * 10 - stars;
}

/**
 * D-17 — pick the best-matching rule for a URL.
 *  1. priority: 'user' beats 'built-in'
 *  2. specificity: more-specific glob wins
 *  3. recency: most recently edited wins (lastEditedAt desc)
 */
export function pickBestRule(rules: SiteRule[], url: string): SiteRule | null {
  const matches = rules.filter((r) => globToRegex(r.urlPattern).test(url));
  if (matches.length === 0) return null;
  return matches.sort((a, b) => {
    // 1. priority
    if (a.priority !== b.priority) return a.priority === 'user' ? -1 : 1;
    // 2. specificity
    const sa = specificity(a.urlPattern);
    const sb = specificity(b.urlPattern);
    if (sa !== sb) return sb - sa;
    // 3. recency
    return b.lastEditedAt - a.lastEditedAt;
  })[0]!;
}
