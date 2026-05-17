// e2e/options-destinations-subfolder.spec.ts
//
// D-23 + UI-02: subfolder configuration on Destinations page.
//
// What this asserts:
//   - Default Notes subfolder = "Clippings", Attachments subfolder =
//     "attachments" (per loadDestinations defaults).
//   - Editing a subfolder to a valid path persists silently (no inline
//     error, value round-trips).
//   - Editing to "/abs/bad" surfaces inline error "Path may not start with /".
//   - Editing to a path containing ".." surfaces inline error
//     "Path may not contain ..".
//   - Settings persist across page reload (chrome.storage round-trip).

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';

test.describe('Clipper e2e — Options Destinations subfolder validation (D-23)', () => {
  test('defaults: Clippings + attachments are pre-filled', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const options = await context.newPage();
    await options.goto(
      `chrome-extension://${extensionId}/options.html#destinations`,
    );
    await options.waitForTimeout(400);

    await expect(options.locator('#subClippings')).toHaveValue('Clippings');
    await expect(options.locator('#subAttachments')).toHaveValue('attachments');
  });

  test('valid subfolder edit: "Clippings/foo" accepts and persists', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const options = await context.newPage();
    await options.goto(
      `chrome-extension://${extensionId}/options.html#destinations`,
    );

    await options.locator('#subClippings').fill('Clippings/foo');
    await options.waitForTimeout(300);

    // No inline error.
    await expect(options.getByText(/Path may not start with/i)).toHaveCount(0);
    await expect(options.getByText(/Path may not contain/i)).toHaveCount(0);

    // Reload to verify persistence (Destinations.tsx loads from
    // chrome.storage on mount).
    await options.reload();
    await options.waitForTimeout(400);
    await expect(options.locator('#subClippings')).toHaveValue('Clippings/foo');
  });

  test('invalid: leading "/" surfaces inline error', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const options = await context.newPage();
    await options.goto(
      `chrome-extension://${extensionId}/options.html#destinations`,
    );

    await options.locator('#subClippings').fill('/abs/bad');
    await options.waitForTimeout(300);

    await expect(
      options.getByText(/Path may not start with \//i).first(),
    ).toBeVisible();
  });

  test('invalid: ".." substring surfaces inline error', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const options = await context.newPage();
    await options.goto(
      `chrome-extension://${extensionId}/options.html#destinations`,
    );

    await options.locator('#subAttachments').fill('attachments/../../etc');
    await options.waitForTimeout(300);

    await expect(
      options.getByText(/Path may not contain \.\./i).first(),
    ).toBeVisible();
  });
});
