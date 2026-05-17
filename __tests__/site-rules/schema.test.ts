// __tests__/site-rules/schema.test.ts
// SiteRuleSchema gates per plan 03-02 Task 1 <behavior> tests 13-17:
//  * Minimal valid rule parses
//  * extractor: 'site-specific' is REJECTED (RESEARCH Mod 3)
//  * urlPattern starting with chrome-extension:// is REJECTED (T-RULES-02)
//  * urlPattern starting with file:// is REJECTED (T-RULES-02)
//  * urlPattern longer than 200 chars is REJECTED (T-RULES-01 ReDoS cap)

import { describe, it, expect } from 'vitest';
import { SiteRuleSchema } from '../../src/lib/site-rules/schema';

const minimalValid = {
  id: 'r1',
  urlPattern: 'https://example.com/*',
  priority: 'user' as const,
  extractor: 'defuddle' as const,
  lastEditedAt: 0,
};

describe('SiteRuleSchema', () => {
  it('Test 13: parses a minimal valid rule {id, urlPattern, priority, extractor, lastEditedAt}', () => {
    const r = SiteRuleSchema.safeParse(minimalValid);
    expect(r.success).toBe(true);
  });

  it('parses a full rule with optional contentSelector + removeSelectors + template', () => {
    const r = SiteRuleSchema.safeParse({
      ...minimalValid,
      contentSelector: '.foo, #bar',
      removeSelectors: ['.nav', '.footer'],
      template: 'builtin:article',
    });
    expect(r.success).toBe(true);
  });

  it('Test 14: REJECTS extractor: "site-specific" (RESEARCH Mod 3)', () => {
    const r = SiteRuleSchema.safeParse({ ...minimalValid, extractor: 'site-specific' });
    expect(r.success).toBe(false);
  });

  it('Test 15: REJECTS urlPattern starting with chrome-extension:// (T-RULES-02)', () => {
    const r = SiteRuleSchema.safeParse({
      ...minimalValid,
      urlPattern: 'chrome-extension://aaa/x',
    });
    expect(r.success).toBe(false);
  });

  it('Test 16: REJECTS urlPattern starting with file:// (T-RULES-02)', () => {
    const r = SiteRuleSchema.safeParse({
      ...minimalValid,
      urlPattern: 'file:///etc/passwd',
    });
    expect(r.success).toBe(false);
  });

  it('REJECTS urlPattern starting with javascript: (T-RULES-02)', () => {
    const r = SiteRuleSchema.safeParse({
      ...minimalValid,
      urlPattern: 'javascript:alert(1)',
    });
    expect(r.success).toBe(false);
  });

  it('Test 17: REJECTS urlPattern longer than 200 chars (T-RULES-01 ReDoS cap)', () => {
    const longPattern = 'https://example.com/' + 'a'.repeat(200);
    expect(longPattern.length).toBeGreaterThan(200);
    const r = SiteRuleSchema.safeParse({ ...minimalValid, urlPattern: longPattern });
    expect(r.success).toBe(false);
  });

  it('ACCEPTS a *:// scheme glob (Chrome match-pattern wildcard scheme)', () => {
    const r = SiteRuleSchema.safeParse({
      ...minimalValid,
      urlPattern: '*://example.com/*',
    });
    expect(r.success).toBe(true);
  });

  it('ACCEPTS http:// scheme (not just https)', () => {
    const r = SiteRuleSchema.safeParse({
      ...minimalValid,
      urlPattern: 'http://localhost/*',
    });
    expect(r.success).toBe(true);
  });

  it('REJECTS unknown top-level keys (.strict() prototype-pollution defense)', () => {
    const r = SiteRuleSchema.safeParse({ ...minimalValid, __proto__: { evil: true } } as unknown);
    expect(r.success).toBe(false);
  });

  it('REJECTS empty id', () => {
    expect(SiteRuleSchema.safeParse({ ...minimalValid, id: '' }).success).toBe(false);
  });

  it('REJECTS negative lastEditedAt', () => {
    expect(SiteRuleSchema.safeParse({ ...minimalValid, lastEditedAt: -1 }).success).toBe(false);
  });
});
