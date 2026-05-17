// e2e/popup-obsidian-bridge-alert.spec.ts
//
// D-24: ObsidianBridgeAlert in the Clip tab. After picking a vault that
// has no `.obsidian/` subdirectory, the popup surfaces an inline alert
// instead of saving. Mutex order with CloudSyncAlert (UI-SPEC §Alert
// mutex zone 3): cloud-sync first, obsidian-bridge second, frontmatter
// fallback. The cascade is implemented in ClipTab.tsx:594-640
// (persistPickedVault) + 1086-1099 (zone 3 conditional render).
//
// REAL-PIPELINE CONVERSION (was: stubbed GET_TEMPLATE_LIST /
// APPLY_TEMPLATE). The picker still uses the OPFS mock (no real
// FileSystemAccess in headless), but everything else runs for real.
// OPFS never has a `.obsidian/` child, so isObsidianVault() returns
// false — exactly the production code path we want to exercise.

import { test, expect } from './fixtures/extension';
import { installFsaStubs, setFsaMock } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';

test.describe('Clipper e2e — ObsidianBridgeAlert (D-24)', () => {
  test('non-Obsidian folder → ObsidianBridgeAlert renders after pick', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    await setFsaMock(popup, { pickerHandleName: 'PlainNotes' });
    await popup.getByRole('button', { name: /Choose vault folder/ }).click();

    // ObsidianBridgeAlert renders.
    await expect(
      popup.getByText(/This folder isn't an Obsidian vault/i),
    ).toBeVisible({ timeout: 5_000 });

    // Click "Use it anyway".
    await popup.getByRole('button', { name: 'Use it anyway' }).click();

    // Bridge alert dismissed; FrontmatterSection toggle is back in zone 3.
    await expect(
      popup.getByText(/This folder isn't an Obsidian vault/i),
    ).toHaveCount(0);
    await expect(
      popup.getByRole('button', { name: /Toggle frontmatter section/i }),
    ).toBeVisible();
  });
});
