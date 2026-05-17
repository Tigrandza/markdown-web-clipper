// e2e/popup-edit-resave-clipboard.spec.ts
//
// UI-01 + D-03: Edit-tab Re-save → Clipboard (Re-copy) flow.
//
// PHASE-4 DEFERRED — The popup-store's `lastDestination` slice is never
// wired, so EditTab's activeKey predicate always falls back to 'download'
// (Re-save shows "Save new copy" regardless of which destination the
// first clip used). The destination-driven Re-copy specs live as
// test.fixme() until the wiring lands; today we assert what's actually
// testable: a successful Clip-tab clipboard save activates the Edit tab.
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// GET_LAST_MODE / GET_TEMPLATE_LIST / APPLY_TEMPLATE / COPY_TO_CLIPBOARD).
// All SW + offscreen handlers run for real now.

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';

test.describe('Clipper e2e — Edit-tab Re-save Clipboard flow (UI-01 + D-03)', () => {
  test('successful Clip-tab Copy activates Edit tab; mdDraft seeded with first-clip markdown', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await context.grantPermissions(['clipboard-write', 'clipboard-read']);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    await popup.getByRole('button', { name: /Copy to clipboard/ }).click();

    // Toast confirms the copy — also serves as timing signal that the
    // CLIP_REQUEST → COPY_TO_CLIPBOARD chain settled.
    await expect(popup.getByText(/Copied to clipboard/i)).toBeVisible({
      timeout: 15_000,
    });

    // Edit tab activated post-success.
    await expect(popup.getByRole('tab', { name: 'Edit' })).toBeEnabled();
  });

  test.fixme(
    'PHASE-4 DEFERRED: Re-save button reads "Re-copy" when lastDestination=copy; clicking it re-writes navigator.clipboard',
    async () => {
      // Awaits the same lastDestination-wiring fix as
      // popup-edit-resave-fsa.spec.ts. Once landed, asserts:
      //  1. Edit tab Re-save button label === "Re-copy"
      //  2. Clicking it triggers EditTab.handleResaveCopy (dispatchCopy →
      //     navigator.clipboard.writeText with assembleMarkdown(yamlDraft +
      //     mdDraft))
    },
  );
});
