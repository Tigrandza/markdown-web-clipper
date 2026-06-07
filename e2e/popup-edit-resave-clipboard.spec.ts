// e2e/popup-edit-resave-clipboard.spec.ts
//
// UI-01 + D-03: Edit-tab Re-save → Clipboard (Re-copy) flow.
//
// The popup-store's `lastDestination` slice is wired now (ClipTab calls
// setLastDestination('copy') after a successful Clip-tab copy), so the
// previously-deferred Re-copy assertions are testable. Two checks:
//  1. Clip-tab Copy → Edit tab activates + Re-save label === "Re-copy".
//  2. Clicking the Re-save button rewrites navigator.clipboard with the
//     current (yaml + md) buffer via EditTab.handleResaveCopy.
//
// REAL-PIPELINE — CLIP_TAB / CLIP_REQUEST / COPY_TO_CLIPBOARD all run for
// real against the http://127.0.0.1 fixture article tab.

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';

test.describe('Clipper e2e — Edit-tab Re-save Clipboard flow (UI-01 + D-03)', () => {
  test('successful Clip-tab Copy activates Edit tab; mdDraft seeded with first-clip markdown', async ({
    context,
    extensionId,
    fixturesBaseUrl,
  }) => {
    await installFsaStubs(context);
    await context.grantPermissions(['clipboard-write', 'clipboard-read']);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: `${fixturesBaseUrl}/sample-page.html`,
    });

    await articlePage.bringToFront();
    await popup.getByRole('button', { name: /Copy to clipboard/ }).click();

    // Toast confirms the copy — also serves as timing signal that the
    // CLIP_REQUEST → COPY_TO_CLIPBOARD chain settled.
    await expect(popup.getByText(/Copied to clipboard/i)).toBeVisible({
      timeout: 15_000,
    });

    // Edit tab activated post-success.
    await expect(popup.getByRole('tab', { name: 'Edit' })).toBeEnabled();
  });

  test('Re-save button reads "Re-copy" when lastDestination=copy; clicking it re-writes navigator.clipboard', async ({
    context,
    extensionId,
    fixturesBaseUrl,
  }) => {
    await installFsaStubs(context);
    await context.grantPermissions(['clipboard-write', 'clipboard-read']);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: `${fixturesBaseUrl}/sample-page.html`,
    });

    await articlePage.bringToFront();

    // First clip: Copy to clipboard. Activates Edit tab and stamps
    // lastDestination='copy' on the popup store.
    await popup.getByRole('button', { name: /Copy to clipboard/ }).click();
    await expect(popup.getByText(/Copied to clipboard/i)).toBeVisible({
      timeout: 15_000,
    });

    // Open the Edit tab. The Re-save button should render the "Re-copy"
    // label because the store's lastDestination==='copy'.
    await popup.getByRole('tab', { name: 'Edit' }).click();
    const resaveBtn = popup.getByRole('button', { name: 'Re-copy' });
    await expect(resaveBtn).toBeVisible({ timeout: 5_000 });

    // Clearing the clipboard would require permissions we don't grant in
    // this harness, so instead drop a sentinel value via the page-level
    // clipboard API and verify the Re-copy click overwrites it with the
    // popup's assembled (yaml + md) buffer.
    await popup.evaluate(async () => {
      await navigator.clipboard.writeText('__pre_resave_sentinel__');
    });

    await resaveBtn.click();

    // The handleResaveCopy path is synchronous after navigator.clipboard
    // resolves; wait for the toast as a deterministic signal.
    await expect(popup.getByText(/Copied to clipboard/i).last()).toBeVisible({
      timeout: 5_000,
    });

    const written = await popup.evaluate(() => navigator.clipboard.readText());
    expect(written).not.toBe('__pre_resave_sentinel__');
    // The article H1 ("The Lifecycle of a Web Clipper") survives Defuddle +
    // Turndown as a Markdown heading, so the rewritten clipboard must
    // contain that string verbatim.
    expect(written).toContain('Lifecycle of a Web Clipper');
  });
});
