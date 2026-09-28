// e2e/fixtures/article-tab.ts
//
// Real-DOWNSTREAM-pipeline test helper: opens a fixture article page as a
// Chrome tab, opens the popup as a SECOND tab, then makes the article tab
// the active one so popup `chrome.tabs.query({active:true,currentWindow:true})`
// returns the article — exactly what the popup expects in production.
//
// quick-260604-hyh — STUBBED CLIP_TAB, REAL EVERYTHING DOWNSTREAM:
//   Before this change the helper relied on the manifest's static
//   <all_urls> content-script registration auto-injecting the CS on the
//   article tab, so the popup's real CLIP_TAB reached a real CS. That
//   static registration was REMOVED (CWS F1 / activeTab-only at install):
//   the CS is now runtime-registered and injected ON-DEMAND on the user's
//   clip gesture (activeTab grant). Playwright cannot fire that gesture and
//   the build ships no host_permissions, so `chrome.scripting.executeScript`
//   is rejected in-harness and a real CLIP_TAB would fail with
//   "Could not establish connection."
//
//   So this helper now STUBS the popup's CLIP_TAB (and GET_LAST_MODE) step
//   ONLY — seeding `__fsaMock.tabStubResponses` (a tab-channel-only map the
//   mock-fsa chrome.tabs.sendMessage wrapper consults first) with an
//   { ok:true, html, url, title, mode } envelope built from the LIVE
//   article tab's own serialized DOM (document.documentElement.outerHTML —
//   exactly what the CS's serializeDom('auto') would have produced). The
//   DOWNSTREAM pipeline is UNCHANGED and runs for real: the popup forwards
//   capture.html to CLIP_REQUEST → SW → offscreen PROCESS_HTML → Defuddle +
//   Turndown + image pre-pass → per-destination dispatch. Only the CS
//   serialize step is short-circuited.
//
//   The seed is installed via a page-level addInitScript so it survives
//   popup.reload() (several specs reload mid-test), and it lives in a
//   SEPARATE map from `stubResponses` so a spec's later
//   setFsaMock({stubResponses:{SAVE_TO_VAULT:…}}) (which replaces the whole
//   shared map) cannot wipe the injection seed. Real on-demand CS injection
//   is verified manually — see e2e/MANUAL-UAT-activetab-injection.md.
//
// Why the article-tab arrangement still matters:
//   The "popup-as-tab" pattern (open popup.html, click buttons in it)
//   sets the popup tab itself as the active tab. The popup's
//   chrome.tabs.query({active:true,currentWindow:true}) returns its own
//   chrome-extension:// tab. This helper inverts that: open the article
//   first, popup second, bringToFront() the article so it's active — so the
//   popup's queries resolve to the real article tab (correct url/title/id),
//   and tab.url drives autoPickTemplate, origin-scoped mode, etc.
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
import { seedTabStubResponses } from './mock-fsa';

export type CaptureMode = 'auto' | 'full-page' | 'selection';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** File URL of the canned article fixture (no images). */
export const SAMPLE_ARTICLE_URL = pathToFileURL(
  path.join(__dirname, 'sample-page.html'),
).href;

/** File URL of the article-with-images fixture. */
export const SAMPLE_ARTICLE_WITH_IMAGES_URL = pathToFileURL(
  path.join(__dirname, 'sample-page-with-images.html'),
).href;

/**
 * File URL of the ChatGPT-conversation fixture (Phase 07.1 plan-03).
 * Structurally shaped for Defuddle's ChatGPTExtractor — see the comment
 * inside the file. Pair it with `reportedTabUrl: CHATGPT_CONVERSATION_URL`
 * so the whole pipeline sees a conversation URL rather than a file:// one.
 */
export const SAMPLE_CHATGPT_CONVERSATION_URL = pathToFileURL(
  path.join(__dirname, 'sample-chatgpt-conversation.html'),
).href;

/**
 * The URL every layer of the extension should BELIEVE the conversation
 * fixture lives at. `https://chatgpt.com/c/…` is the app-page shape from the
 * 2026-08-26 diagnosis, and the one `autoPickTemplate` must resolve to
 * `builtin:ai-chat`.
 */
export const CHATGPT_CONVERSATION_URL = 'https://chatgpt.com/c/e2e-test';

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
  /**
   * If true (default), seeds the popup's CLIP_TAB + GET_LAST_MODE step via
   * `__fsaMock.tabStubResponses` from the live article's serialized DOM, so
   * the popup's clip does NOT depend on real on-demand CS injection (which
   * the harness cannot drive post-quick-260604-hyh). The downstream
   * CLIP_REQUEST → offscreen pipeline still runs for real. Set false only
   * for a spec that specifically asserts the real-injection failure shape
   * (it must then provide its own CLIP_TAB handling).
   */
  stubClipTab?: boolean;
  /**
   * Capture mode echoed back in the stubbed CLIP_TAB envelope's `mode`
   * field. Defaults to 'auto'. The popup forwards `capture.mode` only in
   * limited paths; the downstream CLIP_REQUEST uses the popup-resolved
   * captureMode regardless, so this rarely matters.
   */
  stubMode?: CaptureMode;
  /**
   * Phase 07.1 plan-03 — pretend the article tab lives at THIS url instead of
   * the real `articleUrl`. Both the `chrome.tabs.query` shim and the stubbed
   * CLIP_TAB envelope report it, so every URL-driven decision downstream
   * (autoPickTemplate in the SW, `{{url}}` interpolation in offscreen, site-
   * rule resolution in the popup) sees a production-shaped URL while the DOM
   * still comes from a local fixture.
   *
   * Needed because template auto-pick is URL-driven and no local fixture can
   * be served from `https://chatgpt.com/c/…`. Leaving it unset preserves the
   * historical behavior exactly (report the real fixture URL).
   */
  reportedTabUrl?: string;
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

  // Seed the popup's CLIP_TAB / GET_LAST_MODE step from the LIVE article's
  // serialized DOM, so the clip does not depend on real on-demand CS
  // injection (un-driveable in the harness post-quick-260604-hyh). The
  // downstream CLIP_REQUEST → offscreen pipeline is left untouched and runs
  // for real. Installed via addInitScript (on `popup`) so it survives
  // popup.reload() and lands in a SEPARATE map from `stubResponses` so a
  // spec's later setFsaMock({stubResponses:…}) cannot wipe it.
  if (opts.stubClipTab !== false) {
    const mode = opts.stubMode ?? 'auto';
    // serializeDom('auto') === document.documentElement.outerHTML (verified
    // in src/lib/dom/serializeDom.ts — no <img src> rewriting), so the live
    // page's outerHTML is a faithful CLIP_TAB substitute for the offscreen
    // pipeline (Defuddle/Turndown + image pre-pass) to consume.
    const html = await articlePage.evaluate(
      () => document.documentElement.outerHTML,
    );
    const articleHref =
      opts.reportedTabUrl ??
      (await articlePage.evaluate(() => location.href));
    const articleTitleForStub = await articlePage.title();
    await seedTabStubResponses(popup, {
      CLIP_TAB: {
        ok: true,
        html,
        url: articleHref,
        title: articleTitleForStub,
        mode,
      },
      GET_LAST_MODE: { ok: true, mode },
    });
  }

  // Optionally inject an active-tab URL/title shim BEFORE the popup loads.
  // Production grants `tab.url` + `tab.title` to the popup via activeTab
  // when the user clicks the chrome.action; in Playwright we open popup.html
  // as a regular tab so the activeTab gesture never fires and Chrome strips
  // url/title from query results. Wrap chrome.tabs.query on document-start
  // so the production code path still runs unchanged but observes the real
  // article URL.
  if (opts.injectActiveTabUrl !== false) {
    const articleTitle = await articlePage.title();
    const reportedUrl = opts.reportedTabUrl ?? url;
    await popup.addInitScript(
      ({
        url,
        title,
        force,
      }: {
        url: string;
        title: string;
        force: boolean;
      }) => {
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
              // `force` (reportedTabUrl) OVERRIDES a present t.url rather
              // than filling a blank one: the caller is deliberately
              // relabelling a local fixture tab as a production URL, and a
              // Chromium build that does expose file:// urls to
              // chrome.tabs.query would otherwise silently defeat that.
              url: force ? url : t.url || url,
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
      {
        url: reportedUrl,
        title: articleTitle,
        force: opts.reportedTabUrl !== undefined,
      },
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
