// Tests for src/lib/templates/autoPick.ts (Phase 3 Plan 01 Task 2).
// D-09 auto-pick chain: user templates (specificity) > AI-chat > arXiv > Article.
// Caches resolved id per origin in clipper:templates:auto-pick-cache.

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

describe('autoPickTemplate — origin cache', () => {
  it('persists last-resolved id to clipper:templates:auto-pick-cache', async () => {
    await autoPickTemplate('https://chatgpt.com/share/x', []);
    expect(storage['clipper:templates:auto-pick-cache']).toEqual({
      'https://chatgpt.com': aiChatTemplate.id,
    });
  });

  it('cached origin lookup short-circuits subsequent calls', async () => {
    storage['clipper:templates:auto-pick-cache'] = {
      'https://random.example.com': 'builtin:ai-chat',
    };
    // The URL would normally fall through to Article, but cache says ai-chat
    expect(
      await autoPickTemplate('https://random.example.com/page', []),
    ).toBe('builtin:ai-chat');
  });
});
