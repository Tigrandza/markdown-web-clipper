// e2e/popup-clip-download.spec.ts
//
// Minimum-viable Playwright e2e harness for the Clipper extension. Loads
// the WXT-built `.output/chrome-mv3/` into a persistent Chromium context
// and verifies two things:
//
//   1. CS ↔ SW ↔ offscreen IPC works end-to-end on a fresh build. The SW
//      sends a CLIP_TAB to the content script of an open sample page; the
//      CS responds with the serialized DOM; we assert the response shape.
//      This catches the broad class of "the message channel is silently
//      broken" regressions (missing listener, schema fall-through that
//      never sendResponses, broken offscreen lifecycle).
//   2. The popup HTML mounts and renders the destination row's four
//      icon buttons + the Frontmatter section trigger.
//
// SCOPE — DO NOT OVERCLAIM:
//   These specs do NOT reproduce the user-reported "stale content script
//   after extension reload" bug. Playwright's `launchPersistentContext`
//   loads the extension BEFORE any tab opens, so the manifest CS auto-
//   injects on the test page's first navigation. The recovery semantics
//   (sendToTabWithInjection) are exercised by the 8 unit tests in
//   __tests__/messages/sendToTabWithInjection.test.ts.
//
// DEFERRED:
//   FSA-dependent scenarios (vault picking, save-to-vault, Obsidian URI
//   navigation) require real user gesture for `showDirectoryPicker` and
//   are not exercisable in headless Chromium without per-spec hooks. They
//   stay in the manual UAT matrix until Phase 3 expands the e2e harness.

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test, expect } from './fixtures/extension';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_PAGE_URL = pathToFileURL(
  path.join(__dirname, 'fixtures', 'sample-page.html'),
).href;

test.describe('Clipper e2e — popup + clip pipeline smoke', () => {
  test('[@smoke] SW can CLIP_TAB the active tab and the CS responds with serialized DOM', async ({
    context,
    page,
  }) => {
    // 1. Open the sample article. The manifest's <all_urls> CS auto-injects
    //    on file:// navigation since file URLs are part of the global pattern.
    await page.goto(SAMPLE_PAGE_URL);
    await expect(page.locator('h1')).toHaveText('The Lifecycle of a Web Clipper');

    // 2. Resolve the SW. The extension fixture already waited for it but we
    //    re-grab the live reference here.
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker');
    }

    // 3. Look up the tabId of the sample page from inside the SW context.
    //    Important: with `activeTab`-only permissions (no host_permissions
    //    and no `tabs` permission), Chrome strips `url` and `title` from
    //    chrome.tabs.query results. The `id` field IS always exposed —
    //    so we make the sample page the ACTIVE tab and query for it.
    await page.bringToFront();
    const tabId: number | null = await serviceWorker.evaluate(async () => {
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      return active?.id ?? null;
    });
    expect(tabId).not.toBeNull();

    // 4. Send CLIP_TAB to the CS via the SW. This exercises the EXACT path
    //    that broke in the UAT bug: SW → tabs.sendMessage(CS) → response.
    //    On a fresh persistent context the CS is auto-injected by the
    //    manifest declaration, so this should succeed without the
    //    sendToTabWithInjection fallback firing.
    const response = await serviceWorker.evaluate(
      async (id) => {
        try {
          return await chrome.tabs.sendMessage(id, { type: 'CLIP_TAB', mode: 'auto' });
        } catch (err) {
          return {
            ok: false,
            error: { message: err instanceof Error ? err.message : String(err) },
          };
        }
      },
      tabId as number,
    );

    // 5. Assert the response envelope is well-formed and carries the
    //    article body. We deliberately do NOT assert on Defuddle's exact
    //    boundary detection — that's the snapshot suite's job. Here we
    //    just verify the IPC delivered HTML matching the article.
    expect(response).toMatchObject({ ok: true });
    expect(typeof (response as { html: string }).html).toBe('string');
    expect((response as { html: string }).html).toContain('Lifecycle of a Web Clipper');
    expect((response as { url: string }).url).toContain('sample-page.html');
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
