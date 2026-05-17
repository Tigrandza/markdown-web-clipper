// __tests__/site-rules/match.test.ts
// RULES-01 — globToRegex + specificity + pickBestRule (D-14, D-17).
//
// Mirrors RESEARCH.md §Pattern 2 (lines 504-541) verbatim:
//  * priority: 'user' beats 'built-in'
//  * specificity: more literal text + fewer '*' wins
//  * recency: lastEditedAt descending
//
// Behavior tests 1-8 from plan 03-02 Task 1 <behavior>.

import { describe, it, expect } from 'vitest';
import { globToRegex, specificity, pickBestRule } from '../../src/lib/site-rules/match';
import type { SiteRule } from '../../src/lib/site-rules/schema';

function rule(partial: Partial<SiteRule> & Pick<SiteRule, 'urlPattern'>): SiteRule {
  return {
    id: partial.id ?? 'r:' + partial.urlPattern,
    urlPattern: partial.urlPattern,
    priority: partial.priority ?? 'built-in',
    extractor: 'defuddle',
    lastEditedAt: partial.lastEditedAt ?? 0,
  };
}

describe('globToRegex (D-14)', () => {
  it('Test 1: subdomain wildcard — https://*.medium.com/* matches www subdomain', () => {
    expect(globToRegex('https://*.medium.com/*').test('https://www.medium.com/article')).toBe(true);
  });

  it('Test 2a: path wildcard — chatgpt.com/share/* matches /share/abc', () => {
    expect(globToRegex('https://chatgpt.com/share/*').test('https://chatgpt.com/share/abc')).toBe(true);
  });

  it('Test 2b: path wildcard — chatgpt.com/share/* does NOT match /c/abc', () => {
    expect(globToRegex('https://chatgpt.com/share/*').test('https://chatgpt.com/c/abc')).toBe(false);
  });

  it('escapes regex specials inside the literal portion (dots are NOT wildcards)', () => {
    // dot in `chatgpt.com` is literal; `chatgptXcom` should NOT match.
    expect(globToRegex('https://chatgpt.com/*').test('https://chatgptXcom/x')).toBe(false);
  });
});

describe('specificity (D-17 step 2)', () => {
  it('Test 3: more-specific path scores higher than wildcard suffix', () => {
    expect(specificity('https://chatgpt.com/share/*'))
      .toBeGreaterThan(specificity('https://chatgpt.com/*'));
  });

  it('Test 4: pure wildcard *://*/* is the lowest score', () => {
    const purely = specificity('*://*/*');
    expect(purely).toBeLessThan(specificity('https://example.com/*'));
    expect(purely).toBeLessThan(specificity('*://example.com/*'));
  });

  it('zero stars + long literal scores highest', () => {
    expect(specificity('https://example.com/exact'))
      .toBeGreaterThan(specificity('https://example.com/*'));
  });
});

describe('pickBestRule (D-17 ordering)', () => {
  const URL = 'https://chatgpt.com/share/abc';

  it('Test 5: priority — user beats built-in regardless of specificity', () => {
    const rules: SiteRule[] = [
      rule({ id: 'b', urlPattern: 'https://chatgpt.com/share/*', priority: 'built-in' }),
      rule({ id: 'u', urlPattern: 'https://chatgpt.com/*', priority: 'user' }),
    ];
    const winner = pickBestRule(rules, URL);
    expect(winner?.id).toBe('u');
  });

  it('Test 6: same priority — more-specific glob wins', () => {
    const rules: SiteRule[] = [
      rule({ id: 'broad', urlPattern: 'https://chatgpt.com/*', priority: 'user' }),
      rule({ id: 'narrow', urlPattern: 'https://chatgpt.com/share/*', priority: 'user' }),
    ];
    expect(pickBestRule(rules, URL)?.id).toBe('narrow');
  });

  it('Test 7: same priority + same specificity — recency tiebreak (lastEditedAt desc)', () => {
    const rules: SiteRule[] = [
      rule({ id: 'old', urlPattern: 'https://chatgpt.com/share/*', priority: 'user', lastEditedAt: 100 }),
      rule({ id: 'new', urlPattern: 'https://chatgpt.com/share/*', priority: 'user', lastEditedAt: 200 }),
    ];
    expect(pickBestRule(rules, URL)?.id).toBe('new');
  });

  it('Test 8: empty rules returns null', () => {
    expect(pickBestRule([], URL)).toBeNull();
  });

  it('returns null when no rule matches the URL', () => {
    const rules: SiteRule[] = [
      rule({ urlPattern: 'https://example.com/*' }),
    ];
    expect(pickBestRule(rules, 'https://other.com/x')).toBeNull();
  });
});
