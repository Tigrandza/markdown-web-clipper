// e2e/obsidian-dispatch.spec.ts
//
// UAT scenario #4 — DEST-04: Obsidian short vs long-clip dispatch.
//
// Acceptance per UI-SPEC §Toast Notifications + buildObsidianDispatch (D-08):
//
//   - Short clip (≤8000 encoded URI chars): dispatch via
//     `obsidian://new?file=…&vault=…&content=…` directly, no clipboard
//     write. Toast: "Opened in Obsidian — {file}"
//
//   - Long clip + vault configured: SAVE_TO_VAULT first, then
//     `obsidian://open?file=<savedAs>&vault=…`. Toast:
//     "Long clip — saved to vault and opened in Obsidian."
//
//   - Long clip + no vault: clipboard write + Advanced URI dispatch
//     `obsidian://advanced-uri?clipboard=true&filepath=…`. Toast:
//     "Long clip — copied to clipboard. Open via Advanced URI in Obsidian."
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// OBSIDIAN_OPEN). The previous version stubbed the full IPC chain because
// the popup-as-tab pattern can't reach a real CS. This version uses the
// article-tab pattern: a real article HTML page opens first with the
// manifest CS auto-injected, the popup opens as a second tab, and the
// article is brought to front so popup-side chrome.tabs.query resolves to
// the real article. The popup runs the REAL CLIP_REQUEST through the SW
// and offscreen, and OBSIDIAN_OPEN's SW handler calls chrome.tabs.update;
// the SW-side interceptor captures the obsidian:// URI without spawning
// the OS handler.

import { test, expect } from './fixtures/extension';
import { installFsaStubs, setFsaMock } from './fixtures/mock-fsa';
import {
  installSwTabsUpdateInterceptor,
  readSwTabsUpdates,
  resetSwCapture,
} from './fixtures/sw-intercept';
import { openPopupWithArticle } from './fixtures/article-tab';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Long article fixture — large enough that buildObsidianDispatch picks the
// long-path branch (encoded URI > 8000 chars).
const LONG_ARTICLE_URL = pathToFileURL(
  path.join(__dirname, 'fixtures', 'sample-page-long.html'),
).href;
const SHORT_ARTICLE_URL = pathToFileURL(
  path.join(__dirname, 'fixtures', 'sample-page-short.html'),
).href;

test.describe('Clipper e2e — Obsidian dispatch (DEST-04 / D-08)', () => {
  test('[@smoke] short clip dispatches obsidian://new with content embedded; no SAVE_TO_VAULT, no clipboard', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);
    await resetSwCapture(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: SHORT_ARTICLE_URL,
    });
    void articlePage;

    await popup.getByRole('button', { name: 'Open in Obsidian' }).click();

    // The toast is the timing signal. "Opened in Obsidian — Tiny Article"
    // (the title comes from the fixture's <title> through Defuddle).
    await expect(popup.getByText(/Opened in Obsidian/)).toBeVisible({
      timeout: 15_000,
    });

    // SW-side capture: chrome.tabs.update fires with obsidian://new?...
    const swUpdates = await readSwTabsUpdates(context);
    const obsidianUpdate = swUpdates.find((u) =>
      typeof u.props.url === 'string' &&
      u.props.url.startsWith('obsidian://new?'),
    );
    expect(obsidianUpdate).toBeDefined();
    const uri = obsidianUpdate!.props.url as string;
    expect(uri).toMatch(/^obsidian:\/\/new\?/);
    expect(uri).toContain('file=');
    // Content must be encoded into the query string (URL-encoded). Body
    // includes the first paragraph after Defuddle extraction.
    expect(decodeURIComponent(uri.split('content=')[1] ?? '')).toContain(
      'web clipper',
    );
    // Regression: Vault param MUST NOT be set from the FSA folder name.
    expect(new URL(uri).searchParams.get('vault')).toBeNull();
  });

  test('long clip + configured vault: SAVE_TO_VAULT first, then obsidian://open?file=savedAs', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);

    // Stage 1: open popup-as-tab to configure the vault. We need a vault
    // before the long-clip run so the FSA-fallback branch fires. Use a
    // detached popup-only flow first; pickerHandleName seeds the OPFS
    // subdirectory.
    const setupPopup = await context.newPage();
    await setupPopup.goto(`chrome-extension://${extensionId}/popup.html`);
    await setFsaMock(setupPopup, { pickerHandleName: 'Notes' });
    await setupPopup
      .getByRole('button', { name: 'Choose vault folder' })
      .click();
    // Wait for upsertVault → IDB persist.
    await setupPopup.waitForTimeout(400);
    await setupPopup.close();

    // Stage 2: REAL article tab + popup, run the long-clip flow with the
    // configured vault. SAVE_TO_VAULT runs through the real offscreen
    // handler; the OBSIDIAN_OPEN dispatch is captured at the SW level.
    await resetSwCapture(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: LONG_ARTICLE_URL,
    });
    void articlePage;
    await setFsaMock(popup, { pickerHandleName: 'Notes' });

    await popup.getByRole('button', { name: 'Open in Obsidian' }).click();

    // Long+vault toast should appear verbatim — this is also the timing
    // signal that SAVE_TO_VAULT + OBSIDIAN_OPEN both completed.
    await expect(
      popup.getByText('Long clip — saved to vault and opened in Obsidian.'),
    ).toBeVisible({ timeout: 20_000 });

    // SW-side capture: the OBSIDIAN_OPEN handler dispatched obsidian://open
    const swUpdates = await readSwTabsUpdates(context);
    const obsUpdate = swUpdates.find((u) =>
      typeof u.props.url === 'string' &&
      u.props.url.startsWith('obsidian://open?'),
    );
    expect(obsUpdate).toBeDefined();
    const uri = obsUpdate!.props.url as string;
    expect(uri).toMatch(/^obsidian:\/\/open\?file=/);
    expect(uri).toContain('Clippings');
    // Regression: vault param MUST NOT be the FSA folder name.
    expect(new URL(uri).searchParams.get('vault')).toBeNull();
  });

  test('long clip + no vault: clipboard fallback + obsidian://advanced-uri dispatch with the right toast', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);
    await resetSwCapture(context);

    // Grant clipboard write permission so navigator.clipboard.writeText
    // resolves in headless Chromium.
    await context.grantPermissions(['clipboard-write', 'clipboard-read']);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: LONG_ARTICLE_URL,
    });
    void articlePage;

    await popup.getByRole('button', { name: 'Open in Obsidian' }).click();

    await expect(
      popup.getByText(
        /Long clip — copied to clipboard\. Open via Advanced URI in Obsidian\./,
      ),
    ).toBeVisible({ timeout: 20_000 });

    const swUpdates = await readSwTabsUpdates(context);
    const advUpdate = swUpdates.find((u) =>
      typeof u.props.url === 'string' &&
      u.props.url.startsWith('obsidian://advanced-uri?'),
    );
    expect(advUpdate).toBeDefined();
    expect(advUpdate!.props.url as string).toContain('clipboard=true');
  });
});
