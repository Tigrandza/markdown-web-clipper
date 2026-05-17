// e2e/fixtures/article-tab.ts
//
// Real-pipeline test helper: opens a fixture article page as a Chrome tab,
// opens the popup as a SECOND tab, then makes the article tab the active
// one so popup `chrome.tabs.query({active:true,currentWindow:true})` returns
// the article — exactly what the popup expects in production.
//
// This is the canonical replacement for the popup-as-tab stub stack
// (CLIP_TAB / CLIP_REQUEST / GET_LAST_MODE) used across most popup specs.
// It exercises the REAL pipeline: manifest CS auto-injection on the article
// tab, SW orchestration of CLIP_REQUEST → offscreen PROCESS_HTML, image
// pre-pass, Defuddle + Turndown, and the popup's per-destination dispatch.
//
// Why we need this:
//   The "popup-as-tab" pattern (open popup.html, click buttons in it)
//   sets the popup tab itself as the active tab. The popup's
//   chrome.tabs.query({active:true,currentWindow:true}) returns its own
//   chrome-extension:// tab — and the manifest content script does NOT
//   inject on chrome-extension:// pages, and sendToTabWithInjection's
//   executeScript recovery also fails there. So the only way the popup-
//   as-tab pattern can work is by stubbing CLIP_TAB at the page level.
//
//   This helper inverts that: open the article first, popup second,
//   bringToFront() the article so it's active. Now the popup's queries
//   resolve to a real http(s)/file:// tab where the CS IS injected.
//
// Usage:
//   const { popup, articlePage } = await openPopupWithArticle({
//     context,
//     extensionId,
//     articleUrl: SAMPLE_PAGE_URL,
//   });
//   await popup.getByRole('button', { name: 'Download as .md' }).click();
//   // popup will run REAL CLIP_TAB → CLIP_REQUEST → DOWNLOAD_MARKDOWN
//
// Notes:
//   - The caller should still installFsaStubs(context) for the popup-side
//     boundary captures (capturedTabUpdates for obsidian://, etc.) and OPFS-
//     backed showDirectoryPicker.
//   - This helper does NOT install fsa stubs itself — keeps it composable.
//   - For specs that need to stub specific outbound destinations (e.g.
//     SAVE_TO_VAULT response), the caller can still setFsaMock with a
//     reduced stubResponses map after this helper returns.
//   - For the popup's "Open in Obsidian" / SAVE_TO_VAULT round-trip to work
//     against the real article tab pipeline, the caller MUST also install
//     installSwTabsUpdateInterceptor (sibling fixture) so the SW-side
//     chrome.tabs.update({url:'obsidian://...'}) does not navigate the
//     article tab away.

import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** File URL of the canned article fixture (no images). */
export const SAMPLE_ARTICLE_URL = pathToFileURL(
  path.join(__dirname, 'sample-page.html'),
).href;

/** File URL of the article-with-images fixture. */
export const SAMPLE_ARTICLE_WITH_IMAGES_URL = pathToFileURL(
  path.join(__dirname, 'sample-page-with-images.html'),
).href;

export interface OpenPopupWithArticleOptions {
  context: BrowserContext;
  extensionId: string;
  /** Article URL — defaults to SAMPLE_ARTICLE_URL. */
  articleUrl?: string;
  /**
   * If true (default), waits for the article's <h1> to be visible before
   * returning so the CS has had time to attach. Set false only if the spec
   * does its own readiness wait.
   */
  waitForArticle?: boolean;
  /**
   * If true (default), wraps the popup's `chrome.tabs.query` so the
   * returned `tab.url` reflects the actual article URL. Without this,
   * activeTab-only permission strips `url` and `title` from query results
   * — autoPickTemplate then sees safeOrigin('') = null and falls through
   * to the Article default, defeating any cache-seed exercise. Set false
   * for tests that specifically verify the URL-redaction code path.
   */
  injectActiveTabUrl?: boolean;
}

export interface PopupWithArticle {
  /** The popup tab. Use this for clicks/locators. */
  popup: Page;
  /** The article tab (active when this returns). */
  articlePage: Page;
}

/**
 * Open the article page first, then the popup, then make the article
 * active. The popup's `chrome.tabs.query({active:true,currentWindow:true})`
 * will resolve to the article tab — which is exactly what production
 * expects.
 */
export async function openPopupWithArticle(
  opts: OpenPopupWithArticleOptions,
): Promise<PopupWithArticle> {
  const url = opts.articleUrl ?? SAMPLE_ARTICLE_URL;
  const articlePage = await opts.context.newPage();
  await articlePage.goto(url);
  if (opts.waitForArticle !== false) {
    // Wait for the <h1> as a proxy for "DOM is parsed and CS has likely
    // attached." We don't need a specific h1 text — just ANY h1.
    await articlePage.locator('h1').first().waitFor({ state: 'visible' });
  }

  const popup = await opts.context.newPage();

  // Optionally inject an active-tab URL/title shim BEFORE the popup loads.
  // In production Chrome grants `tab.url` + `tab.title` to the popup via
  // activeTab when the user clicks the chrome.action; in Playwright we open
  // popup.html
  // as a regular tab so the activeTab gesture never fires and Chrome strips
  // url/title from query results. Wrap chrome.tabs.query on document-start
  // so the production code path still runs unchanged but observes the real
  // article URL.
  if (opts.injectActiveTabUrl !== false) {
    const articleTitle = await articlePage.title();
    await popup.addInitScript(
      ({ url, title }: { url: string; title: string }) => {
        if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
        type ChromeTabsQuery = typeof chrome.tabs.query;
        const real = chrome.tabs.query.bind(chrome.tabs) as ChromeTabsQuery;
        const wrapped = (async (info: chrome.tabs.QueryInfo) => {
          const tabs = await real(info);
          // Only enrich the active tab in the current window — narrow
          // surface so other queries remain unaffected.
          if (info.active === true) {
            return tabs.map((t) => ({
              ...t,
              url: t.url || url,
              title: t.title || title,
            }));
          }
          return tabs;
        }) as ChromeTabsQuery;
        try {
          chrome.tabs.query = wrapped;
        } catch {
          /* noop */
        }
      },
      { url, title: articleTitle },
    );
  }

  await popup.goto(`chrome-extension://${opts.extensionId}/popup.html`);
  await popup.waitForLoadState('domcontentloaded');

  // Critical: bring the article tab back to front. Without this, the
  // popup tab is the active tab and its chrome.tabs.query returns its
  // own chrome-extension:// URL.
  await articlePage.bringToFront();

  return { popup, articlePage };
}

/**
 * Re-activate the article tab after a popup interaction that may have
 * focused the popup. Some click flows in the popup trigger native focus
 * changes that can defocus the article; specs that fire MULTIPLE clicks
 * on the popup with intermediate awaits should call this between clicks.
 */
export async function refocusArticle(articlePage: Page): Promise<void> {
  await articlePage.bringToFront();
}
