// e2e/review-headless-clip.spec.ts
//
// quick-260928-u9o — headless clips count toward the Chrome Web Store review
// ask (LD-1).
//
// THE BUG. Only popup clips reached recordSuccessfulClip(). Keyboard
// shortcuts, the right-click menu and guided AI-chat finalize all run
// runClipPipeline in the service worker, which never counted — so a user who
// clips only by shortcut was never asked.
//
// ─── HARNESS ──────────────────────────────────────────────────────────────
//
// The e2e build has no host permissions, so a real content script cannot be
// injected into an http page. The proven workaround (e2e/guided-app-page-
// clip.spec.ts) loads the REAL `content-scripts/content.js` bundle into an
// extension page (welcome.html). The service worker's
// `chrome.tabs.sendMessage(tabId, msg, {frameId: 0})` reaches that bundle's
// listener, so a GUIDED_CLIP_FINALIZE sent FROM that page drives the REAL
// runClipPipeline end to end:
//
//   page -> SW GUIDED_CLIP_FINALIZE -> CLIP_TAB to the bundle
//        -> offscreen PROCESS_HTML -> destination -> count.
//
// It is the only message-reachable entry into runClipPipeline; keyboard
// commands cannot be fired from Playwright. The destination is 'download',
// and the SW's chrome.downloads.download is patched to record the filename
// and resolve without writing a file.
//
// Review state is seeded and read from the SERVICE WORKER (same idiom as
// e2e/review-prompt.spec.ts).

import { test, expect } from './fixtures/extension';
import type { BrowserContext, Page, Worker } from '@playwright/test';

const REVIEW_KEYS = [
  'clipper:review:count',
  'clipper:review:dismissedForever',
  'clipper:review:devOverride',
  'clipper:review:nextDueAt',
  'clipper:review:askNumber',
];

async function getSw(context: BrowserContext): Promise<Worker> {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  return sw;
}

async function seedReviewState(
  context: BrowserContext,
  values: Record<string, unknown>,
): Promise<void> {
  const sw = await getSw(context);
  await sw.evaluate(
    async ({ keys, v }) => {
      await chrome.storage.local.remove(keys);
      if (Object.keys(v).length > 0) await chrome.storage.local.set(v);
    },
    { keys: REVIEW_KEYS, v: values },
  );
}

async function readReviewState(
  context: BrowserContext,
): Promise<Record<string, unknown>> {
  const sw = await getSw(context);
  return (await sw.evaluate(
    async (keys) => chrome.storage.local.get(keys),
    REVIEW_KEYS,
  )) as Record<string, unknown>;
}

/**
 * Patch the SW's chrome.downloads.download so the pipeline's download is
 * recorded (filename only) and resolved without touching the disk.
 */
async function installSwDownloadCapture(context: BrowserContext): Promise<void> {
  const sw = await getSw(context);
  await sw.evaluate(() => {
    const g = self as unknown as { __reviewDownloads?: Array<{ filename?: string }> };
    g.__reviewDownloads = [];
    chrome.downloads.download = ((opts: chrome.downloads.DownloadOptions) => {
      g.__reviewDownloads!.push({ filename: opts?.filename });
      return Promise.resolve(1);
    }) as unknown as typeof chrome.downloads.download;
  });
}

async function readSwDownloads(
  context: BrowserContext,
): Promise<Array<{ filename?: string }>> {
  const sw = await getSw(context);
  return (await sw.evaluate(
    () =>
      (self as unknown as { __reviewDownloads?: Array<{ filename?: string }> })
        .__reviewDownloads ?? [],
  )) as Array<{ filename?: string }>;
}

/**
 * Load the REAL content-script bundle into an extension page. Copied from
 * e2e/guided-app-page-clip.spec.ts: `main()` runs one microtask after the
 * script finishes evaluating, hence the short wait.
 */
async function evaluateContentScriptBundle(
  page: Page,
  extensionId: string,
): Promise<void> {
  await page.evaluate(async (src) => {
    await new Promise<void>((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.onload = () => resolve();
      el.onerror = () => reject(new Error(`failed to load ${src}`));
      document.head.appendChild(el);
    });
  }, `chrome-extension://${extensionId}/content-scripts/content.js`);
  await page.waitForTimeout(100);
}

/**
 * Dispatch a raw message at the real SW from an extension page and return the
 * settled outcome. Copied from e2e/guided-app-page-clip.spec.ts. The finalize
 * runs the whole pipeline (offscreen creation included), so the race window is
 * wider than that file's 3s.
 */
async function dispatchToSw(
  page: Page,
  message: unknown,
  timeoutMs = 15_000,
): Promise<{ settled: boolean; response?: unknown; error?: string }> {
  return await page.evaluate(
    async ({ msg, ms }) => {
      const timeout = new Promise<{ settled: false }>((resolve) => {
        setTimeout(() => resolve({ settled: false }), ms);
      });
      const call = (async () => {
        try {
          const response = await chrome.runtime.sendMessage(msg);
          return { settled: true as const, response };
        } catch (err) {
          return {
            settled: true as const,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      })();
      return await Promise.race([call, timeout]);
    },
    { msg: message, ms: timeoutMs },
  );
}

/** Open welcome.html as a tab and (optionally) load the real CS bundle into it. */
async function openClipPage(
  context: BrowserContext,
  extensionId: string,
  withBundle: boolean,
): Promise<{ page: Page; tabId: number }> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/welcome.html`);
  await page.waitForTimeout(300);
  if (withBundle) await evaluateContentScriptBundle(page, extensionId);
  const tabId = (await page.evaluate(
    async () => (await chrome.tabs.getCurrent())?.id ?? -1,
  )) as number;
  return { page, tabId };
}

const FINALIZE = {
  type: 'GUIDED_CLIP_FINALIZE',
  mode: 'full-page',
  dest: 'download',
} as const;

test.describe('Clipper e2e — headless clips count toward the review ask (LD-1)', () => {
  test('A: a successful headless clip through the real pipeline counts once', async ({
    context,
    extensionId,
  }) => {
    await installSwDownloadCapture(context);
    await seedReviewState(context, { 'clipper:review:count': 4 });
    const { page, tabId } = await openClipPage(context, extensionId, true);
    expect(tabId).toBeGreaterThan(0);

    const out = await dispatchToSw(page, FINALIZE);

    expect(out.settled).toBe(true);
    expect(out.response).toMatchObject({ ok: true, destination: 'download' });
    expect(await readSwDownloads(context)).toHaveLength(1);
    const state = await readReviewState(context);
    expect(state['clipper:review:count']).toBe(5);
  });

  test('B: a failed headless clip does not count', async ({ context, extensionId }) => {
    await installSwDownloadCapture(context);
    await seedReviewState(context, { 'clipper:review:count': 4 });
    // No bundle: nothing in this tab answers CLIP_TAB, and executeScript
    // recovery is forbidden on chrome-extension:// — a real capture failure.
    const { page } = await openClipPage(context, extensionId, false);

    const out = await dispatchToSw(page, FINALIZE);

    expect(out.settled).toBe(true);
    expect(out.response).toMatchObject({ ok: false });
    expect(await readSwDownloads(context)).toHaveLength(0);
    const state = await readReviewState(context);
    expect(state['clipper:review:count']).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// quick-260928-u9o Task 3 — the in-page review card (LD-4)
//
// Every scenario below drives the REAL runClipPipeline through
// GUIDED_CLIP_FINALIZE from welcome.html with the real content-script bundle
// loaded, so the card is shown by the real SW -> SHOW_REVIEW_CARD -> bundle
// path, and its buttons go back through the real REVIEW_CARD_ACTION handler.
//
// The e2e build is unpacked, so isProdBuild() is false: every "due" case sets
// clipper:review:devOverride, and scenario (b) omits it to prove the D-42
// guard still bites for the card.
//
// Playwright's CSS locators pierce OPEN shadow roots, so the buttons are
// reachable by attribute, and Playwright's click is a real (trusted) input
// event. Scenario (h) is the untrusted counterpart.
// ---------------------------------------------------------------------------

const PROD_REVIEW_URL =
  'https://chromewebstore.google.com/detail/dpkinbemdemheacegfjbbkclcpbfedif/reviews';
const CARD = '[data-clipper-ui="review-card"]';
const action = (a: string) => `[data-clipper-review-action="${a}"]`;

/**
 * Patch the SW's chrome.tabs.create so the Rate button's store tab is
 * recorded as a URL and never opened.
 */
async function installSwTabsCreateCapture(context: BrowserContext): Promise<void> {
  const sw = await getSw(context);
  await sw.evaluate(() => {
    const g = self as unknown as { __reviewTabsCreate?: string[] };
    g.__reviewTabsCreate = [];
    chrome.tabs.create = ((props: chrome.tabs.CreateProperties) => {
      g.__reviewTabsCreate!.push(String(props?.url ?? ''));
      return Promise.resolve({ id: 99999, index: 0 } as chrome.tabs.Tab);
    }) as unknown as typeof chrome.tabs.create;
  });
}

async function readSwTabsCreate(context: BrowserContext): Promise<string[]> {
  const sw = await getSw(context);
  return (await sw.evaluate(
    () => (self as unknown as { __reviewTabsCreate?: string[] }).__reviewTabsCreate ?? [],
  )) as string[];
}

/** Common setup: SW intercepts + a welcome.html tab with the real bundle. */
async function setupCardPage(
  context: BrowserContext,
  extensionId: string,
  seed: Record<string, unknown>,
): Promise<{ page: Page; tabId: number }> {
  await installSwDownloadCapture(context);
  await installSwTabsCreateCapture(context);
  await seedReviewState(context, seed);
  return await openClipPage(context, extensionId, true);
}

async function finalizeOk(page: Page): Promise<void> {
  const out = await dispatchToSw(page, FINALIZE);
  expect(out.settled).toBe(true);
  expect(out.response).toMatchObject({ ok: true });
}

test.describe('Clipper e2e — in-page review card after headless clips (LD-4)', () => {
  test('(a) the 10th headless clip shows the card: Rate + Not now, no Never', async ({
    context,
    extensionId,
  }) => {
    const { page } = await setupCardPage(context, extensionId, {
      'clipper:review:count': 9,
      'clipper:review:devOverride': true,
    });

    await finalizeOk(page);

    const card = page.locator(CARD);
    await expect(card).toBeVisible();
    await expect(card).toContainText('10');
    await expect(page.locator(action('rate'))).toBeVisible();
    await expect(page.locator(action('not-now'))).toBeVisible();
    await expect(page.locator(action('never'))).toHaveCount(0);
    expect((await readReviewState(context))['clipper:review:count']).toBe(10);
  });

  test('(b) no card when not due, when dismissed, or on a dev build without the override', async ({
    context,
    extensionId,
  }) => {
    const { page } = await setupCardPage(context, extensionId, {
      'clipper:review:count': 0,
      'clipper:review:devOverride': true,
    });
    await finalizeOk(page);
    await page.waitForTimeout(500);
    await expect(page.locator(CARD)).toHaveCount(0);

    await seedReviewState(context, {
      'clipper:review:count': 50,
      'clipper:review:dismissedForever': true,
      'clipper:review:devOverride': true,
    });
    await finalizeOk(page);
    await page.waitForTimeout(500);
    await expect(page.locator(CARD)).toHaveCount(0);

    // D-42: no override on an unpacked build — never solicit.
    await seedReviewState(context, { 'clipper:review:count': 9 });
    await finalizeOk(page);
    await page.waitForTimeout(500);
    await expect(page.locator(CARD)).toHaveCount(0);
    // It still counted: the guard gates the ASK, not the count.
    expect((await readReviewState(context))['clipper:review:count']).toBe(10);
  });

  test('(c) "Not now" on the card snoozes by 20 clips through the SW', async ({
    context,
    extensionId,
  }) => {
    const { page } = await setupCardPage(context, extensionId, {
      'clipper:review:count': 9,
      'clipper:review:devOverride': true,
    });
    await finalizeOk(page);
    await expect(page.locator(CARD)).toBeVisible();

    await page.locator(action('not-now')).click();

    await expect(page.locator(CARD)).toHaveCount(0);
    await expect
      .poll(async () => (await readReviewState(context))['clipper:review:nextDueAt'])
      .toBe(30);
    const state = await readReviewState(context);
    expect(state['clipper:review:askNumber']).toBe(2);
    expect(state['clipper:review:dismissedForever']).toBeUndefined();
    expect(await readSwTabsCreate(context)).toEqual([]);
  });

  test('(d) at ask 2 the card offers Never, and Rate opens the published reviews URL', async ({
    context,
    extensionId,
  }) => {
    const { page } = await setupCardPage(context, extensionId, {
      'clipper:review:count': 29,
      'clipper:review:nextDueAt': 30,
      'clipper:review:askNumber': 2,
      'clipper:review:devOverride': true,
    });
    await finalizeOk(page);
    await expect(page.locator(CARD)).toBeVisible();
    await expect(page.locator(action('never'))).toBeVisible();

    await page.locator(action('rate')).click();

    await expect(page.locator(CARD)).toHaveCount(0);
    await expect.poll(async () => readSwTabsCreate(context)).toEqual([PROD_REVIEW_URL]);
    expect((await readReviewState(context))['clipper:review:dismissedForever']).toBe(true);
  });

  test('(e) Never on the card dismisses forever and opens nothing', async ({
    context,
    extensionId,
  }) => {
    const { page } = await setupCardPage(context, extensionId, {
      'clipper:review:count': 29,
      'clipper:review:nextDueAt': 30,
      'clipper:review:askNumber': 2,
      'clipper:review:devOverride': true,
    });
    await finalizeOk(page);
    await expect(page.locator(action('never'))).toBeVisible();

    await page.locator(action('never')).click();

    await expect(page.locator(CARD)).toHaveCount(0);
    await expect
      .poll(async () => (await readReviewState(context))['clipper:review:dismissedForever'])
      .toBe(true);
    expect(await readSwTabsCreate(context)).toEqual([]);
  });

  test('(f) two headless clips while due leave exactly one card', async ({
    context,
    extensionId,
  }) => {
    const { page } = await setupCardPage(context, extensionId, {
      'clipper:review:count': 9,
      'clipper:review:devOverride': true,
    });
    await finalizeOk(page);
    await expect(page.locator(CARD)).toBeVisible();
    await finalizeOk(page);
    await page.waitForTimeout(500);

    await expect(page.locator(CARD)).toHaveCount(1);
    await expect(page.locator(CARD)).toContainText('11');
  });

  test('(g) the card never enters a capture, in auto or full-page mode', async ({
    context,
    extensionId,
  }) => {
    const { page, tabId } = await setupCardPage(context, extensionId, {
      'clipper:review:count': 9,
      'clipper:review:devOverride': true,
    });
    await finalizeOk(page);
    const card = page.locator(CARD);
    await expect(card).toBeVisible();
    const bodyText = (await page.evaluate(
      (sel) => document.querySelector(sel)?.shadowRoot?.querySelector('p')?.textContent ?? '',
      CARD,
    )) as string;
    expect(bodyText.length).toBeGreaterThan(0);

    const sw = await getSw(context);
    for (const mode of ['auto', 'full-page'] as const) {
      const reply = (await sw.evaluate(
        async ({ id, m }) =>
          chrome.tabs.sendMessage(id, { type: 'CLIP_TAB', mode: m }, { frameId: 0 }),
        { id: tabId, m: mode },
      )) as { ok?: boolean; html?: string };
      expect(reply.ok, `CLIP_TAB ${mode} must succeed`).toBe(true);
      expect(reply.html!.length).toBeGreaterThan(0);
      expect(reply.html).not.toContain('review-card');
      expect(reply.html).not.toContain(bodyText);
    }
    // The capture did not disturb the live card.
    await expect(card).toBeVisible();
  });

  test('(h) a synthetic click from page script does nothing', async ({
    context,
    extensionId,
  }) => {
    const { page } = await setupCardPage(context, extensionId, {
      'clipper:review:count': 9,
      'clipper:review:devOverride': true,
    });
    await finalizeOk(page);
    await expect(page.locator(CARD)).toBeVisible();
    const before = await readReviewState(context);

    const clicked = await page.evaluate(
      ({ card, btn }) => {
        const el = document
          .querySelector(card)
          ?.shadowRoot?.querySelector(btn) as HTMLButtonElement | null;
        if (!el) return false;
        el.click();
        return true;
      },
      { card: CARD, btn: action('rate') },
    );
    // The click really happened — the "nothing changed" below is not vacuous.
    expect(clicked).toBe(true);
    await page.waitForTimeout(500);

    await expect(page.locator(CARD)).toHaveCount(1);
    expect(await readSwTabsCreate(context)).toEqual([]);
    expect(await readReviewState(context)).toEqual(before);
  });
});
