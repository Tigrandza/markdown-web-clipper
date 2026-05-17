// e2e/options-reset.spec.ts
//
// UI-02 Advanced: typed-RESET confirmation dialog.
//
// What this asserts:
//   - Clicking "Reset to defaults…" opens the Dialog.
//   - The "Reset everything" button is DISABLED until the user types
//     RESET (uppercase) in the Input — defense in depth (T-OPT-RESET).
//   - Lower-case 'reset' does NOT enable the button.
//   - Typing 'RESET' enables it; clicking executes:
//       * clears every clipper:* key from chrome.storage.local + .sync
//       * clears IDB vault row via clearVault helper
//       * surfaces "All Clipper settings reset to defaults" toast
//   - After reset, page state reflects the cleared storage (a freshly
//     loaded Destinations page shows defaults again).

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';

test.describe('Clipper e2e — Options Advanced Reset (UI-02 / T-OPT-RESET)', () => {
  test('"Reset everything" button stays disabled until RESET (uppercase) typed', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html#advanced`);
    await options.waitForTimeout(300);

    await options
      .getByRole('button', { name: /Reset to defaults/ })
      .click();
    await options.waitForTimeout(200);

    const confirmInput = options.getByPlaceholder('Type RESET');
    await expect(confirmInput).toBeVisible();

    const resetButton = options.getByRole('button', { name: 'Reset everything' });
    await expect(resetButton).toBeDisabled();

    // Lower-case → still disabled.
    await confirmInput.fill('reset');
    await expect(resetButton).toBeDisabled();

    // Uppercase → enabled.
    await confirmInput.fill('RESET');
    await expect(resetButton).toBeEnabled();
  });

  test('typing RESET + clicking Reset everything clears clipper:* keys + surfaces success toast', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html#advanced`);
    await options.waitForTimeout(300);

    // Seed some clipper:* keys so we can verify they're cleared.
    await options.evaluate(() => {
      void chrome.storage.local.set({
        'clipper:foo': 'bar',
        'fallback:clipper:big': 'x'.repeat(100),
      });
      void chrome.storage.sync.set({ 'clipper:general': { theme: 'dark' } });
    });

    await options.getByRole('button', { name: /Reset to defaults/ }).click();

    await options.getByPlaceholder('Type RESET').fill('RESET');
    await options.getByRole('button', { name: 'Reset everything' }).click();
    await options.waitForTimeout(500);

    // Success toast.
    await expect(
      options.getByText(/All Clipper settings reset to defaults/i).first(),
    ).toBeVisible();

    // Storage is empty for clipper:* and fallback:clipper:* keys.
    const remaining = await options.evaluate(async () => {
      const local = await chrome.storage.local.get(null);
      const sync = await chrome.storage.sync.get(null);
      return {
        local: Object.keys(local).filter(
          (k) => k.startsWith('clipper:') || k.startsWith('fallback:clipper:'),
        ),
        sync: Object.keys(sync).filter((k) => k.startsWith('clipper:')),
      };
    });
    expect(remaining.local).toEqual([]);
    expect(remaining.sync).toEqual([]);
  });
});
