// e2e/popup-edit-resave-label-by-destination.spec.ts
//
// V3: the Edit-tab Re-save button must reflect the destination of the
// original clip — D-03 destination-aware Re-save. Plan-15 adds a sibling
// setLastDestination call after each saveLastDest production callsite —
// 7:7 parity in ClipTab.tsx (download×1, copy×2, vault×1, obsidian×3).
// This spec locks D-03 across all 4 destinations.
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// GET_TEMPLATE_LIST / APPLY_TEMPLATE / SAVE_TO_VAULT / OBSIDIAN_OPEN /
// COPY_TO_CLIPBOARD / DOWNLOAD_MARKDOWN). All four destination paths run
// for real against the article tab fixture; the SW-side interceptor
// captures the obsidian:// URI for the obsidian variant.

import { test, expect } from './fixtures/extension';
import type { Page } from '@playwright/test';
import { installFsaStubs, setFsaMock } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';
import { installSwTabsUpdateInterceptor } from './fixtures/sw-intercept';

async function openEditTab(popup: Page): Promise<void> {
  const editTrigger = popup.getByRole('tab', { name: 'Edit' });
  await expect(editTrigger).toBeEnabled({ timeout: 15_000 });
  await editTrigger.click();
}

test.describe('Clipper e2e — Edit tab Re-save label per destination (V3)', () => {
  test('destination=download → Re-save label is "Save new copy"', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    await popup.getByRole('button', { name: 'Download as .md' }).click();
    await openEditTab(popup);

    // Download is the activeKey fallback — even pre-V3 fix this passes
    // because lastDestination=null falls back to 'download'. Included for
    // completeness and to lock the post-fix invariant: an EXPLICIT
    // setLastDestination('download') call now drives the same outcome.
    await expect(
      popup.getByRole('button', { name: 'Save new copy' }),
    ).toBeVisible({ timeout: 5_000 });
  });

  test('destination=copy → Re-save label is "Re-copy"', async ({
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

    await popup.getByRole('button', { name: 'Copy to clipboard' }).click();
    await expect(popup.getByText(/Copied to clipboard/i)).toBeVisible({
      timeout: 15_000,
    });

    await openEditTab(popup);

    await expect(
      popup.getByRole('button', { name: 'Re-copy' }),
    ).toBeVisible({ timeout: 5_000 });
  });

  test('destination=vault → Re-save label is "Re-save to Vault"', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    await setFsaMock(popup, { pickerHandleName: 'TestVault' });

    // Configure vault first (popup-proactive permission dance).
    await popup.getByRole('button', { name: /Choose vault folder/ }).click();
    await expect(
      popup.getByRole('button', { name: /Vault: TestVault/ }),
    ).toBeVisible({ timeout: 5_000 });

    // Re-focus article and save.
    await articlePage.bringToFront();
    await popup.getByRole('button', { name: 'Save to vault' }).click();
    await expect(popup.getByText(/Saved to TestVault\/Clippings\//)).toBeVisible({
      timeout: 15_000,
    });

    await openEditTab(popup);

    await expect(
      popup.getByRole('button', { name: 'Re-save to Vault' }),
    ).toBeVisible({ timeout: 5_000 });
  });

  test('destination=obsidian → Re-save label is "Re-save & open in Obsidian"', async ({
    context,
    extensionId,
    fixturesBaseUrl,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      // Serve fixture HTML over http://127.0.0.1 so the manifest CS auto-
      // injects; file:// requires per-extension "Allow access to file URLs".
      articleUrl: `${fixturesBaseUrl}/sample-page.html`,
    });
    // quick-260524-t0q: handleObsidian now demands a vault upfront when
    // none is configured. Make the mock picker return a handle that passes
    // isObsidianVault() so the ObsidianBridgeAlert does not block.
    await setFsaMock(popup, { pickerCreatesObsidianMarker: true });

    // Re-focus the article tab before CLIP_TAB-triggering clicks (popup
    // clicks can shift focus to the popup tab, making the popup's
    // chrome.tabs.query({active:true}) resolve to itself — no CS).
    await articlePage.bringToFront();

    // Obsidian click now triggers the vault-pick flow first (mock returns a
    // .obsidian-marked handle), then dispatches obsidian://new.
    await popup.getByRole('button', { name: 'Open in Obsidian' }).click();
    await expect(popup.getByText(/Opened in Obsidian/i)).toBeVisible({
      timeout: 15_000,
    });

    await openEditTab(popup);

    await expect(
      popup.getByRole('button', { name: 'Re-save & open in Obsidian' }),
    ).toBeVisible({ timeout: 5_000 });
  });
});
