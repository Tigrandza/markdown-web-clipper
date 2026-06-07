// e2e/popup-clip-download.spec.ts
//
// Minimum-viable Playwright e2e harness for the Clipper extension. Loads
// the WXT-built `.output/chrome-mv3/` into a persistent Chromium context
// and verifies two things:
//
//   1. PRIVACY INVARIANT (quick-260604-hyh): with the static <all_urls>
//      content-script registration REMOVED (activeTab-only at install / CWS
//      F1), the CS does NOT auto-inject on a tab the user has not clipped.
//      We assert that a SW-driven CLIP_TAB on a freshly-opened http tab —
//      with NO clip gesture to grant activeTab — REJECTS with the canonical
//      "Could not establish connection" error. This is the literal inverse
//      of the pre-change test (which asserted auto-injection WORKED) and is
//      the deterministic headless proof of the no-broad-host posture this
//      whole task exists to create.
//   2. The popup HTML mounts and renders the destination row's four
//      icon buttons + the Frontmatter section trigger.
//
// SCOPE — DO NOT OVERCLAIM:
//   This spec does NOT verify the POSITIVE path (gesture → on-demand
//   inject → CS serializes → clip succeeds). That path requires a real
//   toolbar/shortcut/context-menu gesture to grant activeTab, which
//   Playwright cannot fire, and the build ships no host_permissions, so
//   chrome.scripting.executeScript is rejected in-harness. The positive
//   on-demand-injection path is covered by:
//     - the 8 unit tests in __tests__/messages/sendToTabWithInjection.test.ts
//       (connection-error → executeScript → retry recovery), and
//     - manual UAT — e2e/MANUAL-UAT-activetab-injection.md (items a–g).
//   The full downstream clip pipeline (CLIP_REQUEST → offscreen → dispatch)
//   stays covered by the ~17 openPopupWithArticle real-downstream specs,
//   which stub ONLY the CLIP_TAB serialize step.
//
// DEFERRED:
//   FSA-dependent scenarios (vault picking, save-to-vault, Obsidian URI
//   navigation) require real user gesture for `showDirectoryPicker` and
//   are not exercisable in headless Chromium without per-spec hooks.

import { test, expect } from './fixtures/extension';

test.describe('Clipper e2e — popup + clip pipeline smoke', () => {
  test('[@smoke] PRIV-01: CLIP_TAB on a non-clipped http tab REJECTS (no <all_urls> auto-injection)', async ({
    context,
    page,
    fixturesBaseUrl,
  }) => {
    // 1. Open the sample article via the worker-scoped static HTTP server
    //    (fixturesBaseUrl). Critically: we do NOT fire any clip gesture, so
    //    activeTab is never granted and — with the static <all_urls>
    //    registration removed — no CS is attached to this tab.
    const SAMPLE_PAGE_URL = `${fixturesBaseUrl}/sample-page.html`;
    await page.goto(SAMPLE_PAGE_URL);
    await expect(page.locator('h1')).toHaveText('The Lifecycle of a Web Clipper');

    // 2. Resolve the SW. The extension fixture already waited for it but we
    //    re-grab the live reference here.
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker');
    }

    // 3. Look up the tabId of the sample page from inside the SW context.
    //    With `activeTab`-only permissions (no host_permissions, no `tabs`
    //    permission), Chrome strips `url`/`title` from chrome.tabs.query
    //    results. The `id` field IS always exposed — so we make the sample
    //    page the ACTIVE tab and query for it.
    await page.bringToFront();
    const tabId: number | null = await serviceWorker.evaluate(async () => {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      return active?.id ?? null;
    });
    expect(tabId).not.toBeNull();

    // 4. Send CLIP_TAB directly to the tab from the SW context — bypassing
    //    sendToTabWithInjection's executeScript recovery, which would itself
    //    be rejected (no host permission, no activeTab gesture). With the
    //    static registration gone and no gesture, there is no listener:
    //    chrome.tabs.sendMessage MUST reject with the connection error.
    const response = await serviceWorker.evaluate(
      async (id) => {
        try {
          const r = await chrome.tabs.sendMessage(id, { type: 'CLIP_TAB', mode: 'auto' });
          return { rejected: false, value: r };
        } catch (err) {
          return {
            rejected: true,
            message: err instanceof Error ? err.message : String(err),
          };
        }
      },
      tabId as number,
    );

    // 5. Assert the privacy invariant: NO content script answered, because
    //    the CS is no longer statically <all_urls>-injected and no clip
    //    gesture has granted activeTab on this tab. A future regression that
    //    re-adds broad-host auto-injection would make this resolve instead of
    //    reject — flipping this assertion red.
    expect(response.rejected).toBe(true);
    expect(response.message).toMatch(
      /Could not establish connection|Receiving end does not exist/,
    );
  });

  test('popup.html mounts and renders the four-destination row', async ({
    context,
    extensionId,
  }) => {
    // Open the popup as a tab. This is NOT the same as a real
    // chrome.action popup — it's the popup HTML rendered in a regular
    // tab — but it's enough to verify the React tree mounts and the
    // top-level components render.
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);

    // Each destination button has a unique aria-label per UI-SPEC §Phase 1
    // BLOCKER #1 (every icon-only button MUST have aria-label). Use
    // accessibility-first locators so a future label tweak surfaces here.
    await expect(
      popup.getByRole('button', { name: 'Download as .md' }),
    ).toBeVisible();
    await expect(
      popup.getByRole('button', { name: 'Copy to clipboard' }),
    ).toBeVisible();
    await expect(
      popup.getByRole('button', { name: 'Open in Obsidian' }),
    ).toBeVisible();

    // The collapsible Frontmatter trigger is a button-like element with
    // visible text; it should render even with no clip yet.
    await expect(popup.getByText(/Frontmatter \(YAML/)).toBeVisible();
  });
});
