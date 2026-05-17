// e2e/popup-edit-tab-survives-failed-second-clip.spec.ts
//
// V2: D-02 ("Edit tab disabled until first successful clip in this popup
// session") is a SESSION-STICKY flag. Once flipped to true after the first
// success, a failed subsequent clip MUST NOT silently re-disable the tab.
// Pre-fix, store.ts:202's reset() included `editTabActive: false` in its
// set payload — destination handlers called reset() BEFORE runPipeline and
// only flipped editTabActive=true on success, so a failure path silently
// disabled the tab.
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// GET_TEMPLATE_LIST / APPLY_TEMPLATE / DOWNLOAD_MARKDOWN). Failure for
// the second clip is induced by navigating the article tab to about:blank
// (no extractable content).

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';

test.describe('Clipper e2e — Edit tab survives failed second clip (V2)', () => {
  test('failed second clip does not silently disable the Edit tab (D-02 sticky)', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });

    const editTrigger = popup.getByRole('tab', { name: 'Edit' });
    await expect(editTrigger).toBeDisabled();

    // First clip — succeeds against the real article fixture.
    await popup.getByRole('button', { name: 'Download as .md' }).click();
    await expect(editTrigger).toBeEnabled({ timeout: 15_000 });

    // Second clip — fails. Navigate the article tab to about:blank so the
    // CS has no body to extract. CLIP_REQUEST returns ok:false; ClipTab's
    // handleDownload calls reset() BEFORE runPipeline; if reset() still
    // cleared editTabActive (the V2 bug), the Edit tab would re-disable
    // here. With the V2 fix, reset() preserves editTabActive=true.
    await articlePage.goto('about:blank');
    await articlePage.bringToFront();

    await popup.getByRole('button', { name: 'Download as .md' }).click();
    // Allow the failure path to settle (toast may render, error logged).
    await popup.waitForTimeout(1500);

    await expect(editTrigger).toBeEnabled();
  });
});
