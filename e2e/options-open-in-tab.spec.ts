// e2e/options-open-in-tab.spec.ts
//
// Closes UAT G1 (HIGH severity).
//
// Two tests at two layers:
//
//   1. **Manifest shape (build-output gate)** — reads
//      `.output/chrome-mv3/manifest.json` directly and asserts
//      `options_ui.open_in_tab === true`. This is the FASTEST signal if
//      someone reverts the entrypoint <meta> tag in
//      `entrypoints/options/index.html`.
//
//   2. **Runtime full-tab behavior (browser-level gate)** — invokes
//      `chrome.runtime.openOptionsPage()` from the service-worker context
//      and asserts the resulting URL shape matches the FULL-TAB pattern
//      `chrome-extension://<id>/options.html` (NOT the popup-mode
//      `chrome://extensions/?options=<id>` URL Chrome uses when
//      `open_in_tab: false`). This URL-shape difference is empirically
//      verified — it's the discriminating runtime signal between the
//      two manifest modes.
//
// Why both: Test 1 catches source-level reverts; Test 2 catches the case
// where the manifest looks right but Chrome rejects the value (e.g.,
// because of an upstream WXT API change, a typo migrated through
// build-tooling, or a manifest-version compatibility issue).
//
// Note on viewport size: Playwright's `viewportSize()` returns its own
// configured viewport (1280×720 by default), NOT Chrome's window-mode
// geometry. Empirically, both popup-mode and tab-mode pages report the
// same viewport size under headless Chromium, so a viewport assertion
// would be theater. The URL-shape assertion is the real gate.
//
// References:
//   - WXT entrypoints docs (canonical API for `manifest.open_in_tab`):
//     https://wxt.dev/guide/essentials/entrypoints.html#options
//   - Chrome MV3 options_ui spec:
//     https://developer.chrome.com/docs/extensions/reference/manifest/options-ui

import fs from 'node:fs';
import path from 'node:path';
import { test, expect, EXTENSION_PATH } from './fixtures/extension';

test.describe('Clipper e2e — Options open_in_tab (G1)', () => {
  test('built manifest declares options_ui.open_in_tab=true', async () => {
    const manifestPath = path.join(EXTENSION_PATH, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
    expect(manifest.options_ui).toEqual({
      page: 'options.html',
      open_in_tab: true,
    });
  });

  test('openOptionsPage() opens options.html as a full tab (NOT chrome://extensions/?options=...)', async ({
    context,
    extensionId,
  }) => {
    // Wait for the SW to be registered if it isn't already.
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');

    // Invoke openOptionsPage from the SW context. The MV3 API returns a
    // pending promise — must be awaited inside the SW evaluate, otherwise
    // the evaluate resolves before Chrome processes the call.
    const swResult = await sw.evaluate(async () => {
      try {
        await chrome.runtime.openOptionsPage();
        return { ok: true as const };
      } catch (e) {
        return { ok: false as const, error: String(e) };
      }
    });
    expect(swResult.ok).toBe(true);

    // Empirically verified URL-shape distinction (the discriminating
    // signal):
    //
    //   open_in_tab: true   → page navigates to
    //                         chrome-extension://<id>/options.html
    //   open_in_tab: false  → page navigates to
    //                         chrome://extensions/?options=<id>
    //                         (Chrome's "open as popup" code path)
    //
    // Chrome reuses the existing about:blank tab in this fresh
    // persistent context rather than creating a new page object — so
    // we poll context.pages() for the expected URL rather than
    // listening for a 'page' event (which never fires in the reuse
    // case).
    const expectedUrl = `chrome-extension://${extensionId}/options.html`;
    let foundUrl: string | null = null;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const urls = context.pages().map((p) => p.url());
      if (urls.some((u) => u.startsWith(expectedUrl))) {
        foundUrl =
          urls.find((u) => u.startsWith(expectedUrl)) ?? null;
        break;
      }
      // The popup-mode URL would land here if open_in_tab were false:
      if (urls.some((u) => u.startsWith('chrome://extensions/?options='))) {
        // Fail fast with a clear message so a regression points
        // straight at the manifest-revert root cause.
        throw new Error(
          `Regression: openOptionsPage() opened the popup-mode URL ` +
            `(chrome://extensions/?options=...). The manifest's ` +
            `options_ui.open_in_tab is FALSE — UAT G1 has regressed. ` +
            `Check entrypoints/options/index.html for the ` +
            `<meta name="manifest.open_in_tab" content="true"> tag.`,
        );
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(
      foundUrl,
      `Timed out waiting for ${expectedUrl} after openOptionsPage()`,
    ).not.toBeNull();
    expect(foundUrl).toBe(expectedUrl);

    // Right-column-truncation regression check: navigate to the
    // General section and assert the rightmost form field ("Default
    // note name format" Input — id="noteNameFormat") renders at its
    // natural width. This guards the layout side of G1: even if the
    // manifest were somehow right and Chrome opened the page in a
    // tab, a regression in the page CSS could re-introduce clipping.
    const optionsPage = context
      .pages()
      .find((p) => p.url().startsWith(expectedUrl));
    expect(optionsPage, 'options page must be present').toBeDefined();
    await optionsPage!.goto(
      `chrome-extension://${extensionId}/options.html#general`,
    );
    await optionsPage!.waitForTimeout(150);
    const noteNameFormatInput = optionsPage!.locator('#noteNameFormat');
    await expect(noteNameFormatInput).toBeVisible();
    const box = await noteNameFormatInput.boundingBox();
    expect(box).not.toBeNull();
    // The input occupies w-96 (~384px). Assert the field renders at
    // ≥280px — an early sign of clipping is collapse below natural
    // width.
    expect(box!.width).toBeGreaterThanOrEqual(280);
  });
});
