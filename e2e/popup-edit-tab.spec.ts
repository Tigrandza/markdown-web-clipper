// e2e/popup-edit-tab.spec.ts
//
// UI-01: Edit tab activation + CodeMirror lazy-load. Closes the largest
// piece of UI-01: the Edit tab is disabled until the first successful clip,
// and CodeMirror 6 only ships once the user actually opens it.
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// GET_TEMPLATE_LIST / APPLY_TEMPLATE / DOWNLOAD_MARKDOWN). The entire
// chain runs for real now: manifest CS injection on the article tab,
// Defuddle + Turndown via offscreen, and chrome.downloads.download via
// the SW. The download lands but is harmless — it streams to a memory
// buffer or test-managed download directory.

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';

test.describe('Clipper e2e — popup Edit tab activation (UI-01)', () => {
  test('[@smoke] Edit TabsTrigger is disabled before first successful clip', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    // App.tsx renders the trigger with aria-label="Edit". When
    // editTabActive=false, the trigger has the `disabled` attribute set.
    const editTrigger = popup.getByRole('tab', { name: 'Edit' });
    await expect(editTrigger).toBeDisabled();
  });

  test('Edit tab becomes enabled after a successful Download clip; lazy-loaded CodeMirror DOM appears on Edit click', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    // Capture chunks/* requests so we can verify CodeMirror chunks ONLY
    // load after the user clicks Edit. CodeMirror chunks have @codemirror
    // in the source path; rolldown emits hashed names, so we look for any
    // new chunk fetches in the post-click window.
    const requestedChunks: string[] = [];
    popup.on('request', (req) => {
      if (req.url().includes('/chunks/')) {
        requestedChunks.push(req.url());
      }
    });

    // Edit tab disabled before clip.
    const editTrigger = popup.getByRole('tab', { name: 'Edit' });
    await expect(editTrigger).toBeDisabled();

    const initialChunkCount = requestedChunks.length;

    // Trigger a real Download clip.
    await popup.getByRole('button', { name: 'Download as .md' }).click();

    // Edit tab enables after the real CLIP_REQUEST → DOWNLOAD_MARKDOWN chain.
    await expect(editTrigger).toBeEnabled({ timeout: 15_000 });

    // Click the Edit tab. The "Loading editor…" placeholder should briefly
    // appear; once the dynamic chunks land, the .cm-editor DOM mounts.
    await editTrigger.click();
    const cmEditor = popup.locator('.cm-editor');
    await expect(cmEditor).toBeVisible({ timeout: 5_000 });

    // CodeMirror chunks fetched only AFTER the click. Sanity-check by
    // confirming new chunks were requested past the snapshot.
    expect(requestedChunks.length).toBeGreaterThan(initialChunkCount);
  });

  test('V2 (plan-15 fix): failed second clip preserves Edit tab enabled — reset() no longer clears editTabActive', async ({
    context,
    extensionId,
  }) => {
    // Plan-15 removed `editTabActive: false` from store.ts reset(). D-02 is
    // session-sticky after first success; reset() preserves it across
    // subsequent clips (including failure paths).
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });

    const editTrigger = popup.getByRole('tab', { name: 'Edit' });

    // First clip — succeeds against the real article.
    await popup.getByRole('button', { name: 'Download as .md' }).click();
    await expect(editTrigger).toBeEnabled({ timeout: 15_000 });

    // Now navigate the article tab to a URL Defuddle can't extract from
    // (about:blank → no <body> content) so the second clip fails. The
    // popup will surface an error toast; the Edit tab MUST stay enabled.
    await articlePage.goto('about:blank');
    await articlePage.bringToFront();

    await popup.getByRole('button', { name: 'Download as .md' }).click();
    // Wait for the failure to settle — toast or error path.
    await popup.waitForTimeout(1_500);

    // Plan-15 V2 fix: editTrigger STAYS enabled across the failed clip.
    await expect(editTrigger).toBeEnabled();
  });
});
