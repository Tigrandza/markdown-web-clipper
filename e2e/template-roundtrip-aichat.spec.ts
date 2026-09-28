// e2e/template-roundtrip-aichat.spec.ts
//
// Phase 07.1 plan-03 Task 1 — success criterion 4: the auto-picked template
// must SURVIVE the round trip. The popup showing "AI chat" and the saved file
// being AI-chat-templated are two different claims, and on 2026-08-26 only the
// first one was true (.planning/debug/aichat-app-page-clip-broken.md,
// symptom 1). This spec asserts BOTH, against the real SW + real offscreen.
//
// WHAT IS REAL HERE:
//   CLIP_REQUEST → SW relay (templateId resolution) → offscreen PROCESS_HTML
//   → Defuddle ChatGPTExtractor → shapeAiChatTurns → Turndown → AI-chat
//   template interpolation → yamlDoc → popup assembly → DOWNLOAD_MARKDOWN.
//   Every one of those runs unmodified.
//
// WHAT IS STUBBED (and why):
//   Only the CLIP_TAB content-script serialize step, per the CLAUDE.md e2e
//   convention and the article-tab fixture's contract — the harness cannot
//   fire the activeTab gesture that on-demand CS injection requires. The
//   fixture DOM is served from a local file and RELABELLED as
//   https://chatgpt.com/c/e2e-test via `reportedTabUrl`, because template
//   auto-pick is URL-driven and no local fixture can be served from
//   chatgpt.com.
//
// THE ASSERTION THAT WOULD HAVE CAUGHT THE REGRESSION:
//   The captured DOWNLOAD_MARKDOWN payload must carry `## ` turn headings and
//   `tags:` → `ai-chat`. Pre-fix, an absent templateId silently resolved to
//   builtin:article at entrypoints/offscreen/main.ts:263, which produces
//   `tags: [clippings]` + zero turn headings — the exact reported output.

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';
import {
  openPopupWithArticle,
  SAMPLE_CHATGPT_CONVERSATION_URL,
  CHATGPT_CONVERSATION_URL,
} from './fixtures/article-tab';
import type { Page } from '@playwright/test';

/** Pull the assembled markdown out of the captured DOWNLOAD_MARKDOWN message. */
async function capturedDownloadMarkdown(popup: Page): Promise<string> {
  return await popup.evaluate(() => {
    const w = window as unknown as {
      __fsaMock: {
        capturedMessages: Array<{ type?: string; markdown?: string }>;
      };
    };
    const dl = w.__fsaMock.capturedMessages.filter(
      (m) => m.type === 'DOWNLOAD_MARKDOWN',
    );
    return dl.length > 0 ? (dl[dl.length - 1]!.markdown ?? '') : '';
  });
}

/** The `templateId` field of the last CLIP_REQUEST the popup dispatched. */
async function capturedClipRequestTemplateId(
  popup: Page,
): Promise<string | undefined> {
  return await popup.evaluate(() => {
    const w = window as unknown as {
      __fsaMock: {
        capturedMessages: Array<{ type?: string; templateId?: string }>;
      };
    };
    const reqs = w.__fsaMock.capturedMessages.filter(
      (m) => m.type === 'CLIP_REQUEST',
    );
    return reqs.length > 0 ? reqs[reqs.length - 1]!.templateId : undefined;
  });
}

test.describe('Clipper e2e — AI-chat template round trip (07.1 success criterion 4)', () => {
  test('[@smoke] chatgpt.com/c/ clip: popup shows AI chat AND the saved markdown is AI-chat-templated', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: SAMPLE_CHATGPT_CONVERSATION_URL,
      reportedTabUrl: CHATGPT_CONVERSATION_URL,
      // The conversation fixture has no <h1> — its first content element is
      // the conversation-turn <article>. Wait on that instead.
      waitForArticle: false,
    });
    await articlePage
      .locator('[data-testid="conversation-turn-1"]')
      .waitFor({ state: 'attached' });

    // ── Claim 1: the popup label. This much was ALREADY true pre-fix. ──
    await expect(popup.locator('[aria-label="Template"]').first()).toHaveText(
      /AI chat/i,
      { timeout: 10_000 },
    );

    // ── Claim 2: the SAVED FILE. This is what was broken. ──
    await popup.getByRole('button', { name: 'Download as .md' }).click();

    await expect
      .poll(async () => (await capturedDownloadMarkdown(popup)).length, {
        timeout: 20_000,
      })
      .toBeGreaterThan(0);

    const markdown = await capturedDownloadMarkdown(popup);

    // Turn headings — the D-44 shape that only runs when the RESOLVED
    // template is builtin:ai-chat (offscreen/main.ts keys shapeAiChatTurns
    // off template.id).
    const headings = markdown
      .split('\n')
      .filter((l) => /^## \S/.test(l))
      .map((l) => l.slice(3).trim());
    expect(headings.length).toBeGreaterThanOrEqual(4);
    expect(headings[0]).toBe('User');

    // Frontmatter — the AI-chat template's `tags: ai-chat` property, NOT the
    // Article template's `tags: [clippings]`.
    expect(markdown).toMatch(/^---\n[\s\S]*?\n---/);
    expect(markdown).toMatch(/tags:[\s\S]{0,40}ai-chat/);
    expect(markdown).toContain('conversation_url');

    // Negative control: Article-template markers must be ABSENT. Without
    // this, a future regression that emits BOTH template's frontmatter would
    // still pass the positive assertions above.
    expect(markdown).not.toContain('clippings');
    // The pre-shaping bold speaker markers must be gone — their survival
    // means shapeAiChatTurns did not run, i.e. the wrong template resolved.
    expect(markdown).not.toContain('**You said**');
    expect(markdown).not.toContain('**ChatGPT said**');
  });

  test('SW backfill: CLIP_REQUEST stripped of templateId (WR-02 race) still produces AI-chat markdown', async ({
    context,
    extensionId,
  }) => {
    // This is the DISCRIMINATING test for the plan-03 Task 1 fix. It
    // reproduces live suspect S1: the popup dispatches CLIP_REQUEST before
    // its mount effect resolved `appliedTemplateId`, so the envelope carries
    // no templateId at all. Pre-fix the SW forwarded the absence and
    // offscreen's `?? 'builtin:article'` silently produced an Article note.
    // Post-fix the SW backfills via autoPickTemplate(parsed.data.url).
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: SAMPLE_CHATGPT_CONVERSATION_URL,
      reportedTabUrl: CHATGPT_CONVERSATION_URL,
      waitForArticle: false,
    });
    await articlePage
      .locator('[data-testid="conversation-turn-1"]')
      .waitFor({ state: 'attached' });

    // Simulate the race by deleting the field on the wire, AFTER the popup
    // has built the envelope. Narrowly scoped to CLIP_REQUEST so every other
    // message (DOWNLOAD_MARKDOWN capture included) is untouched.
    await popup.evaluate(() => {
      const real = chrome.runtime.sendMessage.bind(chrome.runtime) as (
        m: unknown,
      ) => Promise<unknown>;
      const wrapped = ((msg: unknown) => {
        if (
          msg &&
          typeof msg === 'object' &&
          (msg as { type?: string }).type === 'CLIP_REQUEST'
        ) {
          delete (msg as { templateId?: string }).templateId;
        }
        return real(msg);
      }) as typeof chrome.runtime.sendMessage;
      chrome.runtime.sendMessage = wrapped;
    });

    await popup.getByRole('button', { name: 'Download as .md' }).click();

    await expect
      .poll(async () => (await capturedDownloadMarkdown(popup)).length, {
        timeout: 20_000,
      })
      .toBeGreaterThan(0);

    // The envelope really did leave the popup without a templateId…
    expect(await capturedClipRequestTemplateId(popup)).toBeUndefined();

    // …and the SW backfilled it from the URL, so the output is still
    // AI-chat-shaped. Pre-fix this block is where the spec goes red.
    const markdown = await capturedDownloadMarkdown(popup);
    expect(markdown).toMatch(/^## User$/m);
    expect(markdown).toMatch(/tags:[\s\S]{0,40}ai-chat/);
    expect(markdown).not.toContain('clippings');
  });
});
