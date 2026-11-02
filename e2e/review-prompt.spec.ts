// e2e/review-prompt.spec.ts
//
// Phase 7 plan 07-02 — post-clip Chrome Web Store review prompt
// (REQ-REVIEW-01 / D-37..D-42).
//
// Covers the states of the review banner (quick-260928-u9o supersedes D-37's
// 5th clip and D-40's "no remind me later"):
//   1. below threshold (count=9)                     -> hidden
//   2. at/after the 10th clip (count=10)             -> visible, ask 1:
//                                                       Rate + Not now only
//   3. "Not now"                                     -> hidden until +20 clips
//   4. ask 2 onward                                  -> Rate + Not now + Never
//   5. rated or dismissed forever                    -> hidden permanently
//   6. dev/e2e build without the storage override    -> hidden
//
// plus the D-42 URL-shape assertion on the "Rate on Chrome Web Store" click.
//
// Mocking notes (CLAUDE.md §Conventions §Testing):
//   - Counter state is seeded from the SERVICE WORKER context BEFORE the
//     popup page is created. chrome.storage.local is shared across extension
//     contexts, and seeding from the page would race the banner's mount-time
//     read.
//   - The e2e build's extension id is an unpacked id, never the published
//     CWS id, so isProdBuild() is false throughout. Every "visible" case
//     therefore also sets clipper:review:devOverride — which is exactly the
//     D-42 guard under test, not a workaround for it. Test 4 omits the
//     override to prove the guard actually bites.
//   - The "Rate" click is asserted as a URL SHAPE via a chrome.tabs.create
//     wrapper (OS-handoff capture pattern) — we never let a real Web Store
//     tab open.
//   - installFsaStubs + stubResponses keep ClipTab's mount-time CLIP_TAB /
//     GET_LAST_MODE round-trips from hanging: the manifest content script
//     does not inject into chrome-extension:// pages, so the popup-as-tab's
//     "active tab" is itself.

import { test, expect } from './fixtures/extension';
import { installFsaStubs, setFsaMock } from './fixtures/mock-fsa';
import type { BrowserContext, Page } from '@playwright/test';

/** Must stay in sync with PROD_CWS_ID in src/lib/review/counter.ts. */
const PROD_CWS_ID = 'dpkinbemdemheacegfjbbkclcpbfedif';

const COUNT_KEY = 'clipper:review:count';
const DISMISSED_KEY = 'clipper:review:dismissedForever';
const DEV_OVERRIDE_KEY = 'clipper:review:devOverride';
const NEXT_DUE_KEY = 'clipper:review:nextDueAt';
const ASK_KEY = 'clipper:review:askNumber';

interface ReviewMockState {
  capturedTabsCreate: Array<{ url: string }>;
}

/**
 * Wrap chrome.tabs.create in every page of the context so the banner's
 * "Rate on Chrome Web Store" click is captured as a URL instead of opening
 * a real store tab. Scoped to this spec so the review surface takes no
 * dependency on another fixture.
 */
async function installTabsCreateCapture(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const mock: ReviewMockState = { capturedTabsCreate: [] };
    (globalThis as unknown as { __reviewMock: ReviewMockState }).__reviewMock =
      mock;
    if (typeof chrome === 'undefined') return;
    try {
      if (chrome.tabs && typeof chrome.tabs.create === 'function') {
        chrome.tabs.create = ((
          info: chrome.tabs.CreateProperties,
        ): Promise<chrome.tabs.Tab | undefined> => {
          const url = (info?.url as string | undefined) ?? '';
          if (url) mock.capturedTabsCreate.push({ url });
          return Promise.resolve({ id: 997, index: 0 } as unknown as chrome.tabs.Tab);
        }) as typeof chrome.tabs.create;
      }
    } catch {
      /* noop */
    }
  });
}

/**
 * Seed review-counter storage from the service worker so the value is
 * already present when the popup mounts.
 */
async function seedReviewState(
  context: BrowserContext,
  values: Record<string, unknown>,
): Promise<void> {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  await sw.evaluate(async (v: Record<string, unknown>) => {
    // Start from a clean slate so a prior test's flags cannot leak.
    await chrome.storage.local.remove([
      'clipper:review:count',
      'clipper:review:dismissedForever',
      'clipper:review:devOverride',
      'clipper:review:nextDueAt',
      'clipper:review:askNumber',
    ]);
    if (Object.keys(v).length > 0) await chrome.storage.local.set(v);
  }, values);
}

async function readReviewState(
  context: BrowserContext,
): Promise<Record<string, unknown>> {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  return (await sw.evaluate(async () =>
    chrome.storage.local.get([
      'clipper:review:count',
      'clipper:review:dismissedForever',
      'clipper:review:devOverride',
      'clipper:review:nextDueAt',
      'clipper:review:askNumber',
    ]),
  )) as Record<string, unknown>;
}

/** Open the popup as a tab with the IPC stubs ClipTab needs to settle. */
async function openPopup(
  context: BrowserContext,
  extensionId: string,
): Promise<Page> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?e2e=1`);
  await setFsaMock(popup, {
    stubResponses: {
      CLIP_TAB: {
        ok: true,
        html: '<p>x</p>',
        url: 'https://example.com',
        title: 'Example',
        mode: 'auto',
      },
      GET_LAST_MODE: { ok: true, mode: 'auto' },
      GET_TEMPLATE_LIST: { ok: true, templates: [] },
      APPLY_TEMPLATE: { ok: true, templateId: 'builtin:article' },
    },
  });
  await popup.waitForTimeout(400);
  return popup;
}

// ---------------------------------------------------------------------------
// quick-260809-skf — popup geometry probes for the conditional popup height.
// quick-260809-w9a — the expected tall height is no longer a fixed number: it
// is derived from the banner's OWN measured box (base + measured, clamped at
// Chrome's 600px popup ceiling). The banner's body copy wraps to a different
// number of lines across the 16 shipped locales and its two actions are
// stacked, so no single hardcoded number is correct for all of them. Every
// assertion below therefore reads the banner's live rect in the same
// round-trip and compares against min(600, 460 + bannerHeight).
//
// Why bounding rects instead of a scroll check: the Clip TabsContent is
// `flex-1 overflow-hidden`, so when the banner squeezes the tab the token
// footer is CLIPPED, not scrolled. `#root.scrollHeight` therefore stays equal
// to `#root.clientHeight` and a root-level scroll comparison reports a false
// pass while the bug is live. getBoundingClientRect() still reports the true
// (clipped) position, so footer-bottom vs root-bottom is the honest signal,
// alongside the tab panel's own scrollHeight/clientHeight delta.
//
// Why `#root` and not `document.documentElement`: these specs open the popup
// as a full browser tab, where `documentElement.clientHeight` reports the
// ~720px VIEWPORT rather than the element box. `#root` carries the explicit
// CSS height expression in both popup and tab mode.
// ---------------------------------------------------------------------------

/** The at-rest popup height owned by entrypoints/popup/style.css. */
const POPUP_BASE_HEIGHT = 460;
/** Chrome's popup ceiling — the stylesheet clamps the expression here. */
const POPUP_CEILING = 600;

interface PopupGeometry {
  rootHeight: number;
  rootBottom: number;
  rootLeft: number;
  rootRight: number;
  appHeight: number;
  bannerHeight: number;
  footerHeight: number;
  footerBottom: number;
  panelOverflow: number;
}

/**
 * One round-trip snapshot of the popup's laid-out geometry. Any element that
 * is absent yields -1 so a missing node fails loudly instead of silently
 * satisfying a `toBeLessThanOrEqual` comparison.
 */
async function measurePopup(page: Page): Promise<PopupGeometry> {
  return (await page.evaluate(() => {
    const r = (n: number) => Math.round(n);
    const root = document.getElementById('root');
    const app = root?.firstElementChild ?? null;
    const footer = document.querySelector('[data-testid="token-footer"]');
    const banner = document.querySelector(
      '[data-testid="review-prompt-banner"]',
    );
    const panel = document.querySelector(
      '[role="tabpanel"][data-state="active"]',
    );
    const rootBox = root?.getBoundingClientRect() ?? null;
    const appBox = app?.getBoundingClientRect() ?? null;
    const footerBox = footer?.getBoundingClientRect() ?? null;
    const bannerBox = banner?.getBoundingClientRect() ?? null;
    return {
      rootHeight: rootBox ? r(rootBox.height) : -1,
      rootBottom: rootBox ? r(rootBox.bottom) : -1,
      rootLeft: rootBox ? r(rootBox.left) : -1,
      rootRight: rootBox ? r(rootBox.right) : -1,
      appHeight: appBox ? r(appBox.height) : -1,
      // Ceil, not round: this is the same rounding the applier uses, so the
      // derived expectation matches the number the popup was actually sized
      // with instead of drifting by a sub-pixel.
      bannerHeight: bannerBox ? Math.ceil(bannerBox.height) : -1,
      footerHeight: footerBox ? r(footerBox.height) : -1,
      footerBottom: footerBox ? r(footerBox.bottom) : -1,
      panelOverflow: panel ? panel.scrollHeight - panel.clientHeight : -1,
    };
  })) as PopupGeometry;
}

/**
 * Poll until `#root` settles at the expected height. The banner's mount gate
 * is an async chrome.storage read and the height effect runs after it, so
 * every measurement is gated on this instead of a fixed sleep.
 */
async function waitForPopupHeight(page: Page, px: number): Promise<void> {
  await page.waitForFunction(
    (expected) => {
      const root = document.getElementById('root');
      if (!root) return false;
      return Math.round(root.getBoundingClientRect().height) === expected;
    },
    px,
    { timeout: 5000 },
  );
}

/**
 * quick-260809-w9a — poll until the popup is sized FROM the banner rather than
 * to a hardcoded number: the banner must exist, must have a real laid-out box,
 * and `#root` must measure min(ceiling, base + that box). This is the wait the
 * fixed-height `waitForPopupHeight(popup, 516)` calls are replaced with, so a
 * copy change in any locale cannot break the spec.
 */
async function waitForBannerSizedPopup(page: Page): Promise<void> {
  await page.waitForFunction(
    ([base, ceiling]: [number, number]) => {
      const root = document.getElementById('root');
      const banner = document.querySelector(
        '[data-testid="review-prompt-banner"]',
      );
      if (!root || !banner) return false;
      const bannerHeight = Math.ceil(banner.getBoundingClientRect().height);
      if (bannerHeight <= 0) return false;
      const expected = Math.min(ceiling, base + bannerHeight);
      return Math.round(root.getBoundingClientRect().height) === expected;
    },
    [POPUP_BASE_HEIGHT, POPUP_CEILING] as [number, number],
    { timeout: 5000 },
  );
}

// ---------------------------------------------------------------------------
// quick-260809-w9a — HORIZONTAL geometry probe.
//
// The second manual UAT round found the opt-out ghost button clipped off the
// popup's right edge. Cause (a layout fact, not a copy-length problem): the
// Button cva base carries `whitespace-nowrap`, so neither action can wrap; the
// Alert's content column is 300 minus p-3 on both sides minus the cva's
// `[&>svg~*]:pl-7` icon indent = 248px; and `flex-1` cannot rescue the primary
// because a flex item's default `min-width: auto` resolves to min-content,
// which for a nowrap button is its full label width. Two labels plus a gap
// exceed 248px in EVERY locale, so shortening a translation would not fix it.
// The fix is to stack the actions; these are the assertions that hold that fix
// in place.
// ---------------------------------------------------------------------------

/** The Alert's horizontal padding (`p-3`), less 1px of sub-pixel slack. */
const ALERT_PADDING_SLACK = 11;

interface ChildBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
}

interface BannerRowGeometry {
  rootLeft: number;
  rootRight: number;
  body: ChildBox;
  rate: ChildBox;
  notNow: ChildBox;
  dismiss: ChildBox;
  /** scrollWidth - clientWidth on the banner box: >0 means content escapes it. */
  bannerOverflowX: number;
}

/**
 * One round-trip snapshot of the banner's horizontal layout. Absent nodes
 * yield -1 on every field, which the `width > 0` assertion in Test 8 turns
 * into a loud failure instead of a silently-satisfied bound.
 */
async function measureBannerRow(page: Page): Promise<BannerRowGeometry> {
  return (await page.evaluate(() => {
    const r = (n: number) => Math.round(n);
    const absent: ChildBox = {
      left: -1,
      right: -1,
      top: -1,
      bottom: -1,
      width: -1,
    };
    const box = (testid: string): ChildBox => {
      const el = document.querySelector(`[data-testid="${testid}"]`);
      if (!el) return absent;
      const b = el.getBoundingClientRect();
      return {
        left: r(b.left),
        right: r(b.right),
        top: r(b.top),
        bottom: r(b.bottom),
        width: r(b.width),
      };
    };
    const root = document.getElementById('root');
    const rootBox = root?.getBoundingClientRect() ?? null;
    const banner = document.querySelector(
      '[data-testid="review-prompt-banner"]',
    );
    return {
      rootLeft: rootBox ? r(rootBox.left) : -1,
      rootRight: rootBox ? r(rootBox.right) : -1,
      body: box('review-prompt-body'),
      rate: box('review-prompt-rate'),
      notNow: box('review-prompt-not-now'),
      dismiss: box('review-prompt-dismiss'),
      bannerOverflowX: banner
        ? banner.scrollWidth - banner.clientWidth
        : -1,
    };
  })) as BannerRowGeometry;
}

test.describe('Clipper e2e — post-clip review prompt (REQ-REVIEW-01)', () => {
  test(
    'Test 1 (threshold, first ask): banner renders at the 10th successful clip with Rate + Not now and no Never',
    async ({ context, extensionId }) => {
      await installFsaStubs(context);
      await installTabsCreateCapture(context);
      await seedReviewState(context, {
        [COUNT_KEY]: 10,
        [DEV_OVERRIDE_KEY]: true,
      });

      const popup = await openPopup(context, extensionId);

      const banner = popup.getByTestId('review-prompt-banner');
      await expect(banner).toBeVisible();
      // D-41 copy anchor — warm + concrete local count.
      await expect(banner).toContainText(/you've clipped 10 pages/i);
      await expect(popup.getByTestId('review-prompt-rate')).toBeVisible();
      await expect(popup.getByTestId('review-prompt-not-now')).toBeVisible();
      // quick-260928-u9o (LD-3): "Never ask again" is not offered on ask 1.
      await expect(popup.getByTestId('review-prompt-dismiss')).toHaveCount(0);

      // Pitfall 3 / D-39 — no satisfaction fork. The banner must offer the
      // single honest ask plus "Not now", and nothing that routes users
      // down different paths based on how they feel.
      await expect(banner).not.toContainText(/enjoying|how.*like|satisfied/i);
    },
  );

  test(
    'Test 2 (below threshold): banner is hidden at 9 clips',
    async ({ context, extensionId }) => {
      await installFsaStubs(context);
      await installTabsCreateCapture(context);
      await seedReviewState(context, {
        [COUNT_KEY]: 9,
        [DEV_OVERRIDE_KEY]: true,
      });

      const popup = await openPopup(context, extensionId);
      await expect(popup.getByTestId('review-prompt-banner')).toHaveCount(0);
    },
  );

  test(
    'Test 3 (ask 2 opt-out): all three actions show, and "Never ask again" hides the banner for good',
    async ({ context, extensionId }) => {
      await installFsaStubs(context);
      await installTabsCreateCapture(context);
      // quick-260928-u9o: "Never" is only offered from the second ask on.
      await seedReviewState(context, {
        [COUNT_KEY]: 30,
        [NEXT_DUE_KEY]: 30,
        [ASK_KEY]: 2,
        [DEV_OVERRIDE_KEY]: true,
      });

      const popup = await openPopup(context, extensionId);
      await expect(popup.getByTestId('review-prompt-banner')).toBeVisible();
      await expect(popup.getByTestId('review-prompt-rate')).toBeVisible();
      await expect(popup.getByTestId('review-prompt-not-now')).toBeVisible();
      await expect(popup.getByTestId('review-prompt-dismiss')).toBeVisible();
      // quick-260809-skf: the banner is up, so the popup is grown.
      // quick-260809-w9a: grown BY the banner's own measured box, not to a
      // fixed number.
      await waitForBannerSizedPopup(popup);

      await popup.getByTestId('review-prompt-dismiss').click();
      await expect(popup.getByTestId('review-prompt-banner')).toHaveCount(0);
      // quick-260809-skf: opting out shrinks the popup back on the spot —
      // no permanent tall-but-empty state.
      await waitForPopupHeight(popup, 460);

      // The flag is persisted, not just local component state.
      const stored = await readReviewState(context);
      expect(stored[DISMISSED_KEY]).toBe(true);
      // The count is preserved — dismissing is not a reset.
      expect(stored[COUNT_KEY]).toBe(30);

      // A fresh popup open (the D-40 persistence surface) stays hidden.
      await popup.close();
      const reopened = await openPopup(context, extensionId);
      await expect(reopened.getByTestId('review-prompt-banner')).toHaveCount(0);
      // …and it opens at the at-rest height, not the grown one.
      await waitForPopupHeight(reopened, 460);
    },
  );

  test(
    'Test 4 (D-42 dev guard): banner is hidden past threshold when the storage override is absent',
    async ({ context, extensionId }) => {
      await installFsaStubs(context);
      await installTabsCreateCapture(context);
      // No devOverride key — the running extension is an unpacked build, so
      // isProdBuild() is false and the banner must not solicit.
      await seedReviewState(context, { [COUNT_KEY]: 99 });

      const popup = await openPopup(context, extensionId);
      await expect(popup.getByTestId('review-prompt-banner')).toHaveCount(0);
    },
  );

  test(
    'Test 5 (D-42 URL shape): "Rate on Chrome Web Store" opens the published listing reviews page',
    async ({ context, extensionId }) => {
      await installFsaStubs(context);
      await installTabsCreateCapture(context);
      await seedReviewState(context, {
        [COUNT_KEY]: 10,
        [DEV_OVERRIDE_KEY]: true,
      });

      const popup = await openPopup(context, extensionId);
      await expect(popup.getByTestId('review-prompt-banner')).toBeVisible();
      // quick-261030-f39 (P1 Edge): an id that is not the Edge Add-ons id gets
      // the Chrome Web Store wording, matching the URL asserted below.
      await expect(popup.getByTestId('review-prompt-rate')).toHaveText(
        'Rate on Chrome Web Store',
      );

      await popup.getByTestId('review-prompt-rate').click();
      await popup.waitForTimeout(250);

      const captured = (await popup.evaluate(
        () =>
          (globalThis as unknown as { __reviewMock: ReviewMockState })
            .__reviewMock.capturedTabsCreate,
      )) as Array<{ url: string }>;

      expect(captured.length).toBeGreaterThan(0);
      const url = captured[captured.length - 1]!.url;
      // Hardcoded prod id — NEVER chrome.runtime.id (a dev build must not
      // deep-link to a store page for itself).
      expect(url).toContain(PROD_CWS_ID);
      expect(url).toContain('/reviews');
      expect(url).toBe(
        `https://chromewebstore.google.com/detail/${PROD_CWS_ID}/reviews`,
      );

      // Rating is terminal (D-39): the banner does not come back.
      await expect(popup.getByTestId('review-prompt-banner')).toHaveCount(0);
      const stored = await readReviewState(context);
      expect(stored[DISMISSED_KEY]).toBe(true);
    },
  );

  test(
    'Test 5b (quick-261030-f39): the shipped build carries the Edge Add-ons label in every locale',
    async ({ context, extensionId }) => {
      // Boundary check on the packaged catalogs: the Edge build swaps the
      // Rate label to review_banner_rate_edge (unit-tested in listing.test.ts),
      // so every _locales catalog in the build must define it. The loaded
      // build has an unpacked id, so the Edge label itself cannot render here.
      await installFsaStubs(context);
      const popup = await openPopup(context, extensionId);
      expect(await popup.evaluate(() => chrome.i18n.getMessage('review_banner_rate_edge'))).toBe(
        'Rate on Edge Add-ons',
      );
      const missing = await popup.evaluate(async (locales) => {
        const out: string[] = [];
        for (const l of locales) {
          const r = await fetch(chrome.runtime.getURL(`_locales/${l}/messages.json`));
          const m = (await r.json()) as Record<string, { message?: string }>;
          if (!m.review_banner_rate_edge?.message) out.push(l);
        }
        return out;
      }, ['en', 'de', 'es', 'fr', 'id', 'it', 'ja', 'ko', 'nl', 'pl', 'pt_BR', 'ru', 'tr', 'vi', 'zh_CN', 'zh_TW']);
      expect(missing).toEqual([]);
    },
  );

  test(
    'Test 6 (quick-260809-skf/w9a): banner visible — the popup grows by the banner\'s own measured height and the Clip-tab footer stays inside the fold',
    async ({ context, extensionId }) => {
      await installFsaStubs(context);
      await installTabsCreateCapture(context);
      await seedReviewState(context, {
        [COUNT_KEY]: 10,
        [DEV_OVERRIDE_KEY]: true,
      });

      const popup = await openPopup(context, extensionId);
      await expect(popup.getByTestId('review-prompt-banner')).toBeVisible();
      await waitForBannerSizedPopup(popup);

      const g = await measurePopup(popup);
      // quick-260809-w9a: the expectation is DERIVED from the banner's live
      // box in the same round-trip. A locale whose copy wraps to a third line
      // grows the banner and the popup together, so this holds in all 16.
      expect(g.bannerHeight).toBeGreaterThan(0);
      const expectedHeight = Math.min(
        POPUP_CEILING,
        POPUP_BASE_HEIGHT + g.bannerHeight,
      );
      expect(g.rootHeight).toBe(expectedHeight);
      // The React root div must follow #root. A leftover fixed height class on
      // it would leave the app box at 460 inside a taller shell — the exact
      // half-wired failure this second measurement exists to catch.
      expect(g.appHeight).toBe(expectedHeight);
      // The footer must actually exist and have been laid out.
      expect(g.footerHeight).toBeGreaterThan(0);
      // The UAT bug: the footer's bottom edge pushed past the popup's bottom.
      expect(g.footerBottom).toBeLessThanOrEqual(g.rootBottom);
      // And the Clip tab is not swallowing content of its own (1px slack for
      // sub-pixel layout rounding).
      expect(g.panelOverflow).toBeLessThanOrEqual(1);
      expect(g.panelOverflow).toBeGreaterThanOrEqual(0);
    },
  );

  test(
    'Test 7 (quick-260809-skf): banner hidden below threshold — the popup stays at the at-rest 460',
    async ({ context, extensionId }) => {
      await installFsaStubs(context);
      await installTabsCreateCapture(context);
      await seedReviewState(context, {
        [COUNT_KEY]: 9,
        [DEV_OVERRIDE_KEY]: true,
      });

      const popup = await openPopup(context, extensionId);
      await expect(popup.getByTestId('review-prompt-banner')).toHaveCount(0);
      await waitForPopupHeight(popup, 460);

      const g = await measurePopup(popup);
      expect(g.rootHeight).toBe(460);
      expect(g.appHeight).toBe(460);
      expect(g.footerHeight).toBeGreaterThan(0);
      expect(g.footerBottom).toBeLessThanOrEqual(g.rootBottom);
    },
  );

  test(
    'Test 8 (quick-260809-w9a): every banner child sits inside the popup and the three actions are stacked',
    async ({ context, extensionId }) => {
      await installFsaStubs(context);
      await installTabsCreateCapture(context);
      // quick-260928-u9o: measured at ask 2 so all three stacked actions
      // (Rate, Not now, Never) are on screen.
      await seedReviewState(context, {
        [COUNT_KEY]: 30,
        [NEXT_DUE_KEY]: 30,
        [ASK_KEY]: 2,
        [DEV_OVERRIDE_KEY]: true,
      });

      const popup = await openPopup(context, extensionId);
      await expect(popup.getByTestId('review-prompt-banner')).toBeVisible();
      await waitForBannerSizedPopup(popup);

      const g = await measureBannerRow(popup);
      expect(g.rootRight).toBeGreaterThan(0);

      // The UAT screenshot, reproduced: nothing may cross the popup's right
      // edge. `width > 0` first, so an absent testid fails as a missing node
      // rather than sliding under the bounds check as -1.
      // Actions first, body last: on the pre-fix side-by-side layout this
      // makes the RED failure the UAT bug itself ("dismiss is clipped off the
      // popup's right edge") rather than the not-yet-added body testid.
      for (const [name, child] of Object.entries({
        rate: g.rate,
        notNow: g.notNow,
        dismiss: g.dismiss,
        body: g.body,
      })) {
        expect(child.width, `${name} must be laid out`).toBeGreaterThan(0);
        expect(
          child.right,
          `${name} is clipped off the popup's right edge`,
        ).toBeLessThanOrEqual(g.rootRight - ALERT_PADDING_SLACK);
        expect(
          child.left,
          `${name} starts left of the popup`,
        ).toBeGreaterThanOrEqual(g.rootLeft);
      }

      // Stacked, not side-by-side: each action's bottom edge is at or above
      // the next one's top edge, so no two can be sharing a row.
      expect(g.rate.bottom).toBeLessThanOrEqual(g.notNow.top + 1);
      expect(g.notNow.bottom).toBeLessThanOrEqual(g.dismiss.top + 1);

      // …and the primary is a real full-width row in the 248px content column,
      // not a shrunk-to-fit button that merely happens to clear the edge.
      expect(g.rate.width).toBeGreaterThan(200);

      // Nothing escapes the banner's own box either.
      expect(g.bannerOverflowX).toBeLessThanOrEqual(1);
      expect(g.bannerOverflowX).toBeGreaterThanOrEqual(0);
    },
  );

  test(
    'Test 9 (quick-260928-u9o LD-3): "Not now" hides the banner, snoozes it by 20 clips, and is not an opt-out',
    async ({ context, extensionId }) => {
      await installFsaStubs(context);
      await installTabsCreateCapture(context);
      await seedReviewState(context, {
        [COUNT_KEY]: 10,
        [DEV_OVERRIDE_KEY]: true,
      });

      const popup = await openPopup(context, extensionId);
      await expect(popup.getByTestId('review-prompt-banner')).toBeVisible();

      await popup.getByTestId('review-prompt-not-now').click();
      await expect(popup.getByTestId('review-prompt-banner')).toHaveCount(0);
      await waitForPopupHeight(popup, 460);

      await expect
        .poll(async () => (await readReviewState(context))[NEXT_DUE_KEY])
        .toBe(30);
      const stored = await readReviewState(context);
      expect(stored[ASK_KEY]).toBe(2);
      expect(stored[DISMISSED_KEY]).toBeUndefined();
      expect(stored[COUNT_KEY]).toBe(10);

      // No store tab was opened.
      const captured = (await popup.evaluate(
        () =>
          (globalThis as unknown as { __reviewMock: ReviewMockState })
            .__reviewMock.capturedTabsCreate,
      )) as Array<{ url: string }>;
      expect(captured).toHaveLength(0);

      // A fresh popup open stays hidden until 20 more clips.
      await popup.close();
      const reopened = await openPopup(context, extensionId);
      await expect(reopened.getByTestId('review-prompt-banner')).toHaveCount(0);
    },
  );
});
