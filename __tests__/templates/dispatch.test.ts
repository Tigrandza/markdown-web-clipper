// __tests__/templates/dispatch.test.ts
//
// Phase 07.1 plan-03 Task 1 — the PROCESS_HTML templateId contract.
//
// The 2026-08-26 diagnosis (.planning/debug/aichat-app-page-clip-broken.md,
// live suspect S1) found that three of the four PROCESS_HTML dispatch sites
// sent NO templateId at all, and the fourth (the popup CLIP_REQUEST relay)
// forwarded one only when the popup happened to have resolved it before the
// user clicked (the WR-02 race named in ClipTab.tsx:460). Offscreen then read
//   const templateId = processed.data.templateId ?? 'builtin:article'
// so every absent field landed silently on Article — which is exactly the
// reported symptom: popup says "AI chat", saved file is Article-shaped.
//
// Two halves of the contract, both covered here:
//   1. SENDER  — resolveTemplateForDispatch() ALWAYS returns a templateId,
//      auto-picking from the url when the caller did not supply one, and
//      pre-resolving user templates to the full Template object (offscreen's
//      chrome.storage is unreliable — see entrypoints/offscreen/main.ts ~160).
//   2. RECEIVER — receiveDispatchedTemplateId() treats an absent id as a
//      LOGGED contract violation (console.error + templateIdMissing flag),
//      not as a default. It still returns Article so a clip is never lost to
//      a logging improvement, but the failure is now visible in the console
//      AND machine-readable in the response envelope (success criterion 4).

import { describe, it, expect, beforeEach, vi } from 'vitest';

const storage: Record<string, unknown> = {};
const setSpy = vi.fn(async (obj: Record<string, unknown>) => {
  Object.assign(storage, obj);
});
const getSpy = vi.fn(async (k: string) => ({ [k]: storage[k] }));
const removeSpy = vi.fn(async (k: string | string[]) => {
  if (typeof k === 'string') delete storage[k];
  else for (const key of k) delete storage[key];
});

vi.stubGlobal('chrome', {
  storage: {
    local: { get: getSpy, set: setSpy, remove: removeSpy },
  },
});

const { resolveTemplateForDispatch, receiveDispatchedTemplateId } = await import(
  '../../src/lib/templates/dispatch'
);
// Free edition: templates/storage.ts is read-only (no saveUserTemplate). A
// user-template record can still exist in storage, and loadUserTemplates()
// reads it, so seed that record directly under its storage key.
async function saveUserTemplate(t: { id: string }): Promise<void> {
  const key = 'clipper:templates:user';
  const all = (storage[key] as Record<string, unknown> | undefined) ?? {};
  storage[key] = { ...all, [t.id]: t };
}
const { aiChatTemplate } = await import(
  '../../src/lib/templates/builtin/aiChat'
);
const { arxivTemplate } = await import('../../src/lib/templates/builtin/arxiv');
const { articleTemplate } = await import(
  '../../src/lib/templates/builtin/article'
);

const USER_AI_TEMPLATE = {
  id: 'user:my-chatgpt-style',
  schemaVersion: '0.1.0' as const,
  name: 'My ChatGPT Style',
  behavior: 'create' as const,
  noteNameFormat: '{{title}}',
  path: 'AI',
  noteContentFormat: '{{content}}',
  properties: [{ name: 'title', value: '{{title}}', type: 'text' as const }],
  triggers: ['https://chatgpt.com/'],
};

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  setSpy.mockClear();
  getSpy.mockClear();
  removeSpy.mockClear();
});

describe('resolveTemplateForDispatch — the SW never dispatches without a templateId', () => {
  it('backfills builtin:ai-chat for a chatgpt.com/c/ app URL when the caller supplied none', async () => {
    // The context-menu / keyboard / batch dispatch sites sent NOTHING here
    // before this plan. This is the single assertion that closes that hole.
    const r = await resolveTemplateForDispatch('https://chatgpt.com/c/abc-123');
    expect(r.templateId).toBe(aiChatTemplate.id);
    expect(r.template).toBeUndefined(); // builtin:* → id only, offscreen static-imports it
  });

  it('backfills builtin:ai-chat for a claude.ai/chat/ app URL', async () => {
    const r = await resolveTemplateForDispatch('https://claude.ai/chat/xyz');
    expect(r.templateId).toBe(aiChatTemplate.id);
  });

  it('backfills builtin:arxiv for an arxiv abs URL', async () => {
    const r = await resolveTemplateForDispatch('https://arxiv.org/abs/2401.1');
    expect(r.templateId).toBe(arxivTemplate.id);
  });

  it('backfills builtin:article for a generic URL', async () => {
    const r = await resolveTemplateForDispatch('https://example.com/post');
    expect(r.templateId).toBe(articleTemplate.id);
  });

  it('an explicit builtin id is forwarded UNTOUCHED (popup manual override wins over auto-pick)', async () => {
    // Discriminating: an implementation that always auto-picks would return
    // builtin:article here, silently discarding the user's manual choice.
    const r = await resolveTemplateForDispatch(
      'https://example.com/post',
      aiChatTemplate.id,
    );
    expect(r.templateId).toBe(aiChatTemplate.id);
    expect(r.template).toBeUndefined();
  });

  it('an explicit USER id resolves to the full Template object (offscreen storage is unreliable)', async () => {
    await saveUserTemplate(USER_AI_TEMPLATE);
    const r = await resolveTemplateForDispatch(
      'https://chatgpt.com/c/abc',
      'user:my-chatgpt-style',
    );
    expect(r.templateId).toBe('user:my-chatgpt-style');
    expect(r.template?.id).toBe('user:my-chatgpt-style');
    expect(r.template?.noteContentFormat).toBe('{{content}}');
  });

  it('an AUTO-PICKED user id also resolves to the full Template object', async () => {
    // Regression guard: the pre-existing CLIP_REQUEST branch only pre-resolved
    // when the POPUP supplied the id. Backfilled user ids must get the same
    // treatment or offscreen would fall back to Article on the storage read.
    await saveUserTemplate(USER_AI_TEMPLATE);
    const r = await resolveTemplateForDispatch('https://chatgpt.com/c/abc');
    expect(r.templateId).toBe('user:my-chatgpt-style');
    expect(r.template?.id).toBe('user:my-chatgpt-style');
  });

  it('an explicit user id with no stored template still forwards the id (offscreen degrades gracefully)', async () => {
    const r = await resolveTemplateForDispatch(
      'https://example.com/p',
      'user:deleted-template',
    );
    expect(r.templateId).toBe('user:deleted-template');
    expect(r.template).toBeUndefined();
  });

  it('an unparsable URL still yields a templateId (never undefined)', async () => {
    const r = await resolveTemplateForDispatch('not-a-url');
    expect(typeof r.templateId).toBe('string');
    expect(r.templateId.length).toBeGreaterThan(0);
  });

  it('storage failure during auto-pick still yields a templateId (never undefined)', async () => {
    getSpy.mockRejectedValueOnce(new Error('storage exploded'));
    const r = await resolveTemplateForDispatch('https://chatgpt.com/c/abc');
    expect(r.templateId).toBe(articleTemplate.id);
  });

  it('an empty-string templateId is treated as absent and backfilled', async () => {
    const r = await resolveTemplateForDispatch('https://chatgpt.com/c/abc', '');
    expect(r.templateId).toBe(aiChatTemplate.id);
  });
});

describe('receiveDispatchedTemplateId — absence is a LOGGED failure, not a default', () => {
  it('a present id passes through with templateIdMissing:false and NO console.error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const r = receiveDispatchedTemplateId(
        aiChatTemplate.id,
        'https://chatgpt.com/c/abc',
      );
      expect(r).toEqual({
        templateId: aiChatTemplate.id,
        templateIdMissing: false,
      });
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('an ABSENT id logs console.error naming the sender contract and flags the envelope', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const r = receiveDispatchedTemplateId(
        undefined,
        'https://chatgpt.com/c/abc',
      );
      // Still produces a file — a clip must never be lost to a logging
      // improvement (plan 07.1-03 Task 1: do NOT throw).
      expect(r.templateId).toBe(articleTemplate.id);
      // …but the failure is now visible AND machine-readable.
      expect(r.templateIdMissing).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      const logged = String(spy.mock.calls[0]?.[0] ?? '');
      expect(logged).toMatch(/templateId/i);
      expect(logged).toMatch(/PROCESS_HTML/);
    } finally {
      spy.mockRestore();
    }
  });

  it('an empty-string id is treated as absent (same loud path)', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const r = receiveDispatchedTemplateId('', 'https://example.com/x');
      expect(r.templateIdMissing).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('the failing clip URL is carried into the log so the offending page is identifiable', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      receiveDispatchedTemplateId(undefined, 'https://chatgpt.com/c/deadbeef');
      const payload = JSON.stringify(spy.mock.calls[0]);
      expect(payload).toContain('https://chatgpt.com/c/deadbeef');
    } finally {
      spy.mockRestore();
    }
  });
});
