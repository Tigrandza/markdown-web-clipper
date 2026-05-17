// e2e/popup-edit-resave-obsidian.spec.ts
//
// UI-01 + D-03: Edit-tab Re-save → Obsidian URI flow.
//
// V3: ClipTab destination handlers call setLastDestination('obsidian')
// alongside saveLastDest. EditTab reads lastDestination and renders the
// "Re-open in Obsidian" label/icon (D-03).
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// GET_TEMPLATE_LIST / APPLY_TEMPLATE / OBSIDIAN_OPEN). The popup's
// runtime.sendMessage capture in mock-fsa records the OBSIDIAN_OPEN
// envelope before the SW relays it to chrome.tabs.update; the SW-side
// interceptor then captures the obsidian:// URI without OS-handler
// navigation.

import { test, expect } from './fixtures/extension';
import { installFsaStubs, readFsaMock } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';
import { installSwTabsUpdateInterceptor } from './fixtures/sw-intercept';

test.describe('Clipper e2e — Edit-tab Re-save Obsidian flow (UI-01 + D-03)', () => {
  test('Clip-tab Obsidian dispatch fires OBSIDIAN_OPEN with obsidian:// URI; Edit tab activates', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    await popup.getByRole('button', { name: /Open in Obsidian/i }).click();
    await expect(popup.getByText(/Opened in Obsidian/i)).toBeVisible({
      timeout: 15_000,
    });

    // OBSIDIAN_OPEN dispatched with a valid URI (popup-side capture).
    const obsidianCalls = (await readFsaMock(popup)).capturedMessages.filter(
      (m) => (m as { type?: string })?.type === 'OBSIDIAN_OPEN',
    );
    expect(obsidianCalls.length).toBeGreaterThanOrEqual(1);
    const lastCall = obsidianCalls[obsidianCalls.length - 1] as {
      type: string;
      uri: string;
    };
    expect(lastCall.uri).toMatch(/^obsidian:\/\//);

    // Edit tab activated.
    await expect(popup.getByRole('tab', { name: 'Edit' })).toBeEnabled();
  });

  test('V3: Re-save button reads "Re-open in Obsidian" when lastDestination=obsidian', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    await popup.getByRole('button', { name: /Open in Obsidian/i }).click();
    await expect(popup.getByText(/Opened in Obsidian/i)).toBeVisible({
      timeout: 15_000,
    });

    await popup.getByRole('tab', { name: 'Edit' }).click();
    await expect(
      popup.getByRole('button', { name: /Re-open in Obsidian/i }),
    ).toBeVisible({ timeout: 5_000 });
  });
});
