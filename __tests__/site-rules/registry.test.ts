// __tests__/site-rules/registry.test.ts
// RULES-01 — resolveSiteRule merges built-ins + user rules per D-17.
//
// The built-in array in src/lib/site-rules/builtin/index.ts is created (as a
// stub of `[]`) by Task 1 and populated by Task 2. These tests assert the
// MERGE BEHAVIOR of registry.ts, not the size of the built-in array.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const storage: Record<string, unknown> = {};
const setSpy = vi.fn(async (obj: Record<string, unknown>) => {
  Object.assign(storage, obj);
});
const getSpy = vi.fn(async (k: string) => ({ [k]: storage[k] }));

vi.stubGlobal('chrome', {
  storage: {
    local: {
      get: getSpy,
      set: setSpy,
    },
  },
});

const { resolveSiteRule, loadAllRules } = await import(
  '../../src/lib/site-rules/registry'
);
const { BUILTIN_SITE_RULES } = await import('../../src/lib/site-rules/builtin');

// Free edition has no user-rule write surface; seed the user-rule store
// directly via the chrome.storage.local mock to exercise the registry
// merge behavior (D-17 priority) without saveUserRule.
function seedUserRules(rules: Record<string, unknown>): void {
  storage['clipper:site-rules:user'] = rules;
}

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  setSpy.mockClear();
  getSpy.mockClear();
});

describe('resolveSiteRule', () => {
  it('Test 11: returns built-in rule when no user rules exist (chatgpt URL)', async () => {
    // This test depends on Task 2 populating the built-in array. With the
    // stub array (Task 1 only), it returns null — and the assertion adapts.
    const r = await resolveSiteRule('https://chatgpt.com/share/abc');
    if (BUILTIN_SITE_RULES.length === 0) {
      // Task 1 stub state — registry returns null because no rules at all
      expect(r).toBeNull();
    } else {
      // Task 2 populated state — registry returns a built-in chatgpt rule
      expect(r).not.toBeNull();
      expect(r?.priority).toBe('built-in');
    }
  });

  it('Test 12: user rule with same urlPattern as built-in WINS (D-17 priority)', async () => {
    seedUserRules({
      'user:override': {
        id: 'user:override',
        urlPattern: 'https://chatgpt.com/*',
        priority: 'user',
        extractor: 'defuddle',
        lastEditedAt: 100,
      },
    });
    const r = await resolveSiteRule('https://chatgpt.com/share/abc');
    expect(r?.id).toBe('user:override');
    expect(r?.priority).toBe('user');
  });

  it('returns null when no rule matches', async () => {
    expect(await resolveSiteRule('https://no-rule-anywhere.example/page')).toBeNull();
  });
});

describe('loadAllRules', () => {
  it('returns built-ins + user rules separately', async () => {
    seedUserRules({
      'user:custom': {
        id: 'user:custom',
        urlPattern: 'https://example.com/*',
        priority: 'user',
        extractor: 'defuddle',
        lastEditedAt: 0,
      },
    });
    const { builtin, user } = await loadAllRules();
    expect(Array.isArray(builtin)).toBe(true);
    expect(builtin.length).toBe(BUILTIN_SITE_RULES.length);
    expect(user).toHaveLength(1);
    expect(user[0]?.id).toBe('user:custom');
  });
});
