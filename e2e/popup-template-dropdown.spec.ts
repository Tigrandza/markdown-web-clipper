// e2e/popup-template-dropdown.spec.ts
//
// Phase 07.1 plan-03 Task 3 — success criterion 6: "template dropdown opens
// again", plus the half of it that matters downstream: a manual pick must
// SURVIVE to CLIP_REQUEST.
//
// ── WHAT THE INVESTIGATION FOUND (measured, not assumed) ─────────────────
// The plan listed four candidate axes. On a fresh profile against an ordinary
// article page the dropdown opens perfectly — `GET_TEMPLATE_LIST` returns 3
// templates, the trigger is enabled, nothing overlays it, and clicking flips
// aria-expanded to "true" with 3 rendered options. Axes 1, 3 and 4 disproven.
//
// Axis 2 (`disabled={busy}`) is the real one, and it is SITE-DEPENDENT, which
// is why the dropdown looks fine most of the time:
//   - `busy` is true for status extracting | converting | fetching-images |
//     saving, and `runPipeline` sets `extracting` BEFORE awaiting CLIP_TAB.
//   - On an ordinary page CLIP_TAB returns in milliseconds.
//   - On chatgpt.com / claude.ai / gemini the content script first runs the
//     AI-chat capture helper, whose scroll sweep is budgeted at 10-12s
//     (`timeoutMs` in src/lib/site-rules/capture/{chatgpt,claude,gemini}.ts).
// So on exactly the pages where the regression was reported, every clip
// attempt kills the template dropdown for 10-12 seconds with no visual
// explanation — and the reporter was clipping an AI chat, seeing the wrong
// template, and immediately reaching for the dropdown to correct it.
//
// ── THE FIX ─────────────────────────────────────────────────────────────
// The template Select is a pre-clip INPUT, not an action, so it does not need
// the same lockout as the destination buttons. It is now disabled only from
// `converting` onward — the point at which runPipeline has already READ
// `selectedTemplateId ?? appliedTemplateId` and dispatched CLIP_REQUEST, so a
// later change could no longer affect the in-flight clip and would leave the
// label disagreeing with the produced file. The long `extracting` window,
// where a change is still perfectly safe, stays interactive.
//
// Second defect found here: `reset()` nulled BOTH selectedTemplateId and
// appliedTemplateId, and every destination handler calls `reset()` immediately
// before `runPipeline` reads them — so a manual pick was discarded on the way
// to CLIP_REQUEST. Fixed by treating template selection as popup-session input
// rather than per-clip result state (same reasoning that already exempted
// `editTabActive`).

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';
import {
  openPopupWithArticle,
  SAMPLE_ARTICLE_URL,
} from './fixtures/article-tab';
import type { Page } from '@playwright/test';

const TEMPLATE_TRIGGER = '[aria-label="Template"]';

/** `templateId` on the last CLIP_REQUEST the popup dispatched. */
async function lastClipRequestTemplateId(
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

test.describe('Clipper e2e — popup template dropdown (07.1 success criterion 6)', () => {
  test('[@smoke] the dropdown opens and lists the built-in templates', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    const trigger = popup.locator(TEMPLATE_TRIGGER).first();
    await expect(trigger).toHaveText(/Article/i, { timeout: 10_000 });
    await expect(trigger).toBeEnabled();

    await trigger.click();

    // The listbox must actually appear — an empty portal (zero SelectItems)
    // also flips aria-expanded, so assert on the OPTIONS, not just the state.
    const options = popup.getByRole('option');
    await expect(options).toHaveCount(3);
    await expect(popup.getByRole('option', { name: /Article/i })).toBeVisible();
    await expect(popup.getByRole('option', { name: /AI chat/i })).toBeVisible();
    await expect(popup.getByRole('option', { name: /arxiv/i })).toBeVisible();
  });

  test('selecting "AI chat" updates the trigger label', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    const trigger = popup.locator(TEMPLATE_TRIGGER).first();
    await expect(trigger).toHaveText(/Article/i, { timeout: 10_000 });

    await trigger.click();
    await popup.getByRole('option', { name: /AI chat/i }).click();

    await expect(trigger).toHaveText(/AI chat/i);
  });

  test('a manual pick SURVIVES to CLIP_REQUEST (reset() no longer discards it)', async ({
    context,
    extensionId,
  }) => {
    // The load-bearing half of criterion 6. Pre-fix this failed: every
    // destination handler calls reset() right before runPipeline, and reset()
    // nulled selectedTemplateId, so the envelope went out with NO templateId
    // and offscreen silently fell back to Article — the user's explicit
    // choice discarded between click and dispatch.
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: SAMPLE_ARTICLE_URL,
    });
    void articlePage;

    const trigger = popup.locator(TEMPLATE_TRIGGER).first();
    await expect(trigger).toHaveText(/Article/i, { timeout: 10_000 });

    await trigger.click();
    await popup.getByRole('option', { name: /AI chat/i }).click();
    await expect(trigger).toHaveText(/AI chat/i);

    await popup.getByRole('button', { name: 'Download as .md' }).click();

    await expect
      .poll(async () => await lastClipRequestTemplateId(popup), {
        timeout: 20_000,
      })
      .toBe('builtin:ai-chat');

    // …and the label still reflects the user's choice after the clip, rather
    // than snapping back to Article (the reported "UI switches to Article on
    // clicking download" half of symptom 1).
    await expect(trigger).toHaveText(/AI chat/i);
  });

  test('the dropdown stays usable during the capture phase (the AI-chat 10-12s window)', async ({
    context,
    extensionId,
  }) => {
    // THE REGRESSION GUARD for the measured cause. We simulate the AI-chat
    // capture helper's scroll-sweep budget with a slow CLIP_TAB. Pre-fix the
    // trigger carried `disabled` for this entire window and clicking it did
    // nothing — on chatgpt.com that is 10-12 seconds per clip attempt.
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    const trigger = popup.locator(TEMPLATE_TRIGGER).first();
    await expect(trigger).toHaveText(/Article/i, { timeout: 10_000 });

    await popup.evaluate(() => {
      const w = window as unknown as {
        __fsaMock: { tabStubResponses: Record<string, unknown> };
      };
      const original = w.__fsaMock.tabStubResponses.CLIP_TAB;
      const realSend = chrome.tabs.sendMessage.bind(chrome.tabs) as (
        id: number,
        m: unknown,
      ) => Promise<unknown>;
      (chrome.tabs as unknown as Record<string, unknown>).sendMessage = async (
        id: number,
        m: unknown,
      ) => {
        if ((m as { type?: string })?.type === 'CLIP_TAB') {
          await new Promise((r) => setTimeout(r, 4000));
          return original;
        }
        return realSend(id, m);
      };
    });

    // Start a clip and DO NOT await it — we want to poke the UI mid-capture.
    void popup.getByRole('button', { name: 'Download as .md' }).click();
    await popup.waitForTimeout(1200);

    // POINT-IN-TIME reads only. Web-first assertions (toBeEnabled,
    // toHaveCount) RETRY for up to 10s, which outlives the 4s stub and turns
    // this guard into a false green that passes even when the control is
    // disabled for the whole capture. These one-shot reads cannot.
    const disabledMidCapture = await trigger.evaluate((el) =>
      el.hasAttribute('disabled'),
    );
    expect(disabledMidCapture).toBe(false);

    await trigger.click({ timeout: 2000 });
    const optionsMidCapture = await popup.evaluate(
      () => document.querySelectorAll('[role="option"]').length,
    );
    expect(optionsMidCapture).toBe(3);

    // Sanity-check that the capture really was still in flight, so a future
    // change to the stub timing cannot silently move this test off the
    // window it exists to cover.
    const stillCapturing = await popup.evaluate(() => {
      const w = window as unknown as {
        __fsaMock: { capturedMessages: Array<{ type?: string }> };
      };
      return !w.__fsaMock.capturedMessages.some(
        (m) => m.type === 'DOWNLOAD_MARKDOWN',
      );
    });
    expect(stillCapturing).toBe(true);
  });
});
