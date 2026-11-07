// __tests__/site-rules/dispatch.test.ts
//
// quick-261102-2ew — resolveSiteRuleForDispatch(), the SENDER half of the
// PROCESS_HTML `siteRule` contract. Every PROCESS_HTML sender spreads its
// result into the envelope, so it must return `{}` (not `{ siteRule:
// undefined }`) when nothing matches, and must never throw.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const storage: Record<string, unknown> = {};
const getSpy = vi.fn(async (k: string) => ({ [k]: storage[k] }));

vi.stubGlobal('chrome', { storage: { local: { get: getSpy } } });

const { resolveSiteRuleForDispatch } = await import('../../src/lib/site-rules/dispatch');

const KEY = 'clipper:site-rules:user';
const USER_RULE = {
  id: 'user:example',
  urlPattern: 'https://example.com/*',
  priority: 'user' as const,
  extractor: 'defuddle' as const,
  removeSelectors: ['.ad'],
  lastEditedAt: 1,
};

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  getSpy.mockClear();
});

describe('resolveSiteRuleForDispatch', () => {
  it('returns the matching user rule', async () => {
    storage[KEY] = { [USER_RULE.id]: USER_RULE };
    expect(await resolveSiteRuleForDispatch('https://example.com/a')).toEqual({
      siteRule: USER_RULE,
    });
  });

  it('returns an empty object when no rule matches', async () => {
    storage[KEY] = { [USER_RULE.id]: USER_RULE };
    const out = await resolveSiteRuleForDispatch('https://other.org/a');
    expect(out).toEqual({});
    expect('siteRule' in out).toBe(false);
  });

  it('built-in rules still resolve with no user rules stored', async () => {
    const out = await resolveSiteRuleForDispatch('https://arxiv.org/abs/2401.00001');
    expect(out.siteRule?.id).toBe('builtin:arxiv');
  });

  it('a user rule beats a built-in on the same URL (D-17)', async () => {
    const userArxiv = { ...USER_RULE, id: 'user:arxiv', urlPattern: 'https://arxiv.org/abs/*' };
    storage[KEY] = { [userArxiv.id]: userArxiv };
    const out = await resolveSiteRuleForDispatch('https://arxiv.org/abs/2401.00001');
    expect(out.siteRule?.id).toBe('user:arxiv');
  });

  it('a storage failure degrades to no rule instead of throwing', async () => {
    getSpy.mockRejectedValueOnce(new Error('storage down'));
    expect(await resolveSiteRuleForDispatch('https://example.com/a')).toEqual({});
  });
});
