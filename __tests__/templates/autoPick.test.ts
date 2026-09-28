// Tests for src/lib/templates/autoPick.ts (Phase 3 Plan 01 Task 2).
// D-09 auto-pick chain: user templates (specificity) > AI-chat > arXiv > Article.
// NO caching — the origin-keyed cache was removed in phase 07.1 plan-03; see
// the last describe block and the header of src/lib/templates/autoPick.ts.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const storage: Record<string, unknown> = {};
const setSpy = vi.fn(async (obj: Record<string, unknown>) => {
  Object.assign(storage, obj);
});
const getSpy = vi.fn(async (k: string) => ({ [k]: storage[k] }));
const removeSpy = vi.fn(async (k: string) => {
  delete storage[k];
});

vi.stubGlobal('chrome', {
  storage: {
    local: { get: getSpy, set: setSpy, remove: removeSpy },
  },
});

const { autoPickTemplate } = await import(
  '../../src/lib/templates/autoPick'
);
const { aiChatTemplate } = await import(
  '../../src/lib/templates/builtin/aiChat'
);
const { arxivTemplate } = await import(
  '../../src/lib/templates/builtin/arxiv'
);
const { articleTemplate } = await import(
  '../../src/lib/templates/builtin/article'
);

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  setSpy.mockClear();
  getSpy.mockClear();
  removeSpy.mockClear();
});

describe('autoPickTemplate — built-in fallback chain (no user templates)', () => {
  it('Test 18: ChatGPT URL resolves to builtin:ai-chat', async () => {
    expect(
      await autoPickTemplate('https://chatgpt.com/share/abc-123', []),
    ).toBe(aiChatTemplate.id);
  });

  it('Claude share URL resolves to builtin:ai-chat', async () => {
    expect(
      await autoPickTemplate('https://claude.ai/share/xyz', []),
    ).toBe(aiChatTemplate.id);
  });

  it('Test 19: arxiv.org/abs URL resolves to builtin:arxiv', async () => {
    expect(
      await autoPickTemplate('https://arxiv.org/abs/2401.12345', []),
    ).toBe(arxivTemplate.id);
  });

  it('arxiv.org/pdf URL resolves to builtin:arxiv', async () => {
    expect(
      await autoPickTemplate('https://arxiv.org/pdf/2401.12345v1', []),
    ).toBe(arxivTemplate.id);
  });

  it('Test 20: arbitrary URL resolves to builtin:article (universal fallback)', async () => {
    expect(
      await autoPickTemplate('https://random.example.com/page', []),
    ).toBe(articleTemplate.id);
  });

  it('schema.org @Conversation type resolves to builtin:ai-chat', async () => {
    expect(
      await autoPickTemplate('https://example.com/page', ['Conversation']),
    ).toBe(aiChatTemplate.id);
  });

  it('schema.org @ScholarlyArticle type resolves to builtin:arxiv', async () => {
    expect(
      await autoPickTemplate('https://example.com/page', ['ScholarlyArticle']),
    ).toBe(arxivTemplate.id);
  });
});

// Phase 07.1 plan-03 — the origin cache is GONE (success criterion 5).
// These tests replace the two that asserted the cache existed.
describe('autoPickTemplate — no origin memoization (07.1 success criterion 5)', () => {
  it('THE BUG: a homepage clip cannot pin Article onto a later conversation URL on the same origin', async () => {
    // This is the exact 2026-08-26 sequence. https://chatgpt.com/ matches no
    // AI-chat trigger (they are path-scoped: `https://chatgpt.com/c`,
    // `/share`), so it correctly resolves to Article. Pre-fix that answer was
    // written to the cache under the ORIGIN `https://chatgpt.com`, and the
    // next call — for a /c/ conversation — short-circuited on it and returned
    // Article too. Now each URL is scored on its own.
    expect(await autoPickTemplate('https://chatgpt.com/', [])).toBe(
      articleTemplate.id,
    );
    expect(await autoPickTemplate('https://chatgpt.com/c/abc-123', [])).toBe(
      aiChatTemplate.id,
    );
  });

  it('the reverse order is equally unaffected (no write-then-read coupling in either direction)', async () => {
    expect(await autoPickTemplate('https://chatgpt.com/c/abc-123', [])).toBe(
      aiChatTemplate.id,
    );
    expect(await autoPickTemplate('https://chatgpt.com/', [])).toBe(
      articleTemplate.id,
    );
  });

  it('claude.ai behaves the same: /chat/ is AI-chat, the root is Article', async () => {
    expect(await autoPickTemplate('https://claude.ai/', [])).toBe(
      articleTemplate.id,
    );
    expect(await autoPickTemplate('https://claude.ai/chat/xyz', [])).toBe(
      aiChatTemplate.id,
    );
  });

  it('repeat calls for the SAME url stay deterministic without the cache', async () => {
    const first = await autoPickTemplate('https://chatgpt.com/c/abc', []);
    const second = await autoPickTemplate('https://chatgpt.com/c/abc', []);
    const third = await autoPickTemplate('https://chatgpt.com/c/abc', []);
    expect([first, second, third]).toEqual([
      aiChatTemplate.id,
      aiChatTemplate.id,
      aiChatTemplate.id,
    ]);
  });

  it('writes NOTHING to storage — auto-pick is now a pure read', async () => {
    setSpy.mockClear();
    await autoPickTemplate('https://chatgpt.com/c/abc', []);
    expect(setSpy).not.toHaveBeenCalled();
    expect(storage['clipper:templates:auto-pick-cache']).toBeUndefined();
  });

  it('a STALE legacy cache entry left in storage is ignored, not honored', async () => {
    // Belt-and-braces for profiles updating from a pre-07.1 build before the
    // SW startup purge runs. The key must be inert, not authoritative.
    storage['clipper:templates:auto-pick-cache'] = {
      'https://chatgpt.com': articleTemplate.id,
    };
    expect(await autoPickTemplate('https://chatgpt.com/c/abc', [])).toBe(
      aiChatTemplate.id,
    );
  });
});
