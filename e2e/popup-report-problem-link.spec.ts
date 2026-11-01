// e2e/popup-report-problem-link.spec.ts
//
// quick-261028-kyp (D-2 / D-3 / D-4) — the generic "Couldn't clip this page"
// toast carries a second button, "Report this problem". Clicking it opens ONE
// new tab at the Tally FEEDBACK form, prefilled with:
//   version = manifest version
//   error   = the error code, else the error message with every URL replaced
//             by "[url]" (max 200 chars)
//   site    = the active tab's hostname only (http/https only)
// The report URL must never carry the page path, query, fragment, full URL,
// or the error stack. Nothing is built or sent before the click.
//
// Boundary-assertion posture (CLAUDE.md §Testing): chrome.tabs.create is
// wrapped via context.addInitScript and the URL payload is captured into
// window.__tabsCreated — no real tab opens and nothing reaches tally.so.
// The active tab is faked by wrapping chrome.tabs.query on the popup page
// (same shape as e2e/kbd-shortcut-fullpage-mode.spec.ts), and CLIP_TAB /
// GET_LAST_MODE are stubbed on the tab channel before load (same as
// e2e/popup-selection-empty-guard.spec.ts).
//
// Layout: the popup is 300px wide, so the toast is ~268px. Both buttons must
// sit fully inside the toast and the viewport in every LAYOUT_LOCALES entry,
// and the title must keep at least half the toast width.

import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from './fixtures/extension';
import { installFsaStubs, setFsaMock, seedTabStubResponses } from './fixtures/mock-fsa';
import { stubLocale, getMessageText, SHIPPED_LOCALES } from './fixtures/locale-stub';

const LAYOUT_LOCALES: readonly string[] = SHIPPED_LOCALES;

const TALLY_REPORT_URL = /^https:\/\/tally\.so\/r\/[A-Za-z0-9_]+\?/;

const SECRET_TAB_URL = 'https://news.example.com/private/path?token=SECRET123#frag';

const MESSAGE_ENVELOPE = {
  ok: false,
  error: {
    message: 'Capture failed at https://news.example.com/private/path?token=SECRET123',
    stack: 'Error: Capture failed\n    at leakyFn (content.js:1:1)',
  },
};

const CODE_ENVELOPE = {
  ok: false,
  error: { code: 'NETWORK', message: 'fetch failed for https://news.example.com/x?y=1' },
};

const NO_SELECTION_ENVELOPE = {
  ok: false,
  error: { code: 'NO_SELECTION', message: 'No text selected' },
};

/** Wrap chrome.tabs.create on every page so the click is captured, not run. */
async function captureTabsCreate(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    if (typeof chrome === 'undefined' || !chrome.tabs?.create) return;
    const w = window as unknown as { __tabsCreated: Array<{ url?: string }> };
    w.__tabsCreated = [];
    const wrapped = (async (props: chrome.tabs.CreateProperties) => {
      w.__tabsCreated.push({ url: props?.url });
      // Never open a real tab — return a minimal Tab shape.
      return { id: -1, url: props?.url } as unknown as chrome.tabs.Tab;
    }) as typeof chrome.tabs.create;
    try {
      chrome.tabs.create = wrapped;
    } catch {
      /* noop */
    }
  });
}

/** Fake the {active, currentWindow} tab with a per-test URL. */
async function fakeActiveTab(popup: Page, url: string): Promise<void> {
  await popup.addInitScript((tabUrl: string) => {
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
    const original = chrome.tabs.query.bind(chrome.tabs) as typeof chrome.tabs.query;
    const wrapped = ((...args: unknown[]) => {
      const q = (args[0] ?? {}) as chrome.tabs.QueryInfo;
      if (q.active && q.currentWindow) {
        return Promise.resolve([
          {
            id: 1,
            url: tabUrl,
            title: 'Fake article',
            active: true,
            windowId: 1,
            index: 0,
            pinned: false,
            highlighted: true,
            incognito: false,
            selected: true,
            discarded: false,
            autoDiscardable: true,
            groupId: -1,
          },
        ] as unknown as chrome.tabs.Tab[]);
      }
      return (original as (...a: unknown[]) => Promise<chrome.tabs.Tab[]>)(...args);
    }) as typeof chrome.tabs.query;
    try {
      chrome.tabs.query = wrapped;
    } catch {
      /* noop */
    }
  }, url);
}

async function openFailingPopup(opts: {
  context: BrowserContext;
  extensionId: string;
  envelope: unknown;
  tabUrl: string;
  locale?: string;
}): Promise<Page> {
  const { context, extensionId, envelope, tabUrl, locale = 'en' } = opts;
  await installFsaStubs(context);
  await captureTabsCreate(context);
  if (locale !== 'en') await stubLocale(context, locale);
  const popup = await context.newPage();
  await fakeActiveTab(popup, tabUrl);
  await seedTabStubResponses(popup, {
    CLIP_TAB: envelope,
    GET_LAST_MODE: { ok: true, mode: 'auto' },
  });
  await popup.setViewportSize({ width: 300, height: 600 });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await setFsaMock(popup, {
    stubResponses: {
      GET_TEMPLATE_LIST: { ok: true, templates: [] },
      APPLY_TEMPLATE: { ok: true, templateId: 'builtin:article' },
    },
  });
  await popup
    .getByRole('button', { name: getMessageText(locale, 'ui_download_as_md') })
    .waitFor({ state: 'visible' });
  // Let mount effects (GET_LAST_MODE / template list) settle.
  await popup.waitForTimeout(300);
  return popup;
}

function failureToast(popup: Page, locale = 'en') {
  return popup
    .locator('[data-sonner-toast]')
    .filter({ hasText: getMessageText(locale, 'toast_couldnt_clip_this_page') });
}

async function clickDownload(popup: Page, locale = 'en'): Promise<void> {
  await popup.getByRole('button', { name: getMessageText(locale, 'ui_download_as_md') }).click();
}

async function readCreated(popup: Page): Promise<Array<{ url?: string }>> {
  return popup.evaluate(
    () => (window as unknown as { __tabsCreated?: Array<{ url?: string }> }).__tabsCreated ?? [],
  );
}

test.describe('Clipper e2e — popup "Report this problem" link (quick-261028-kyp)', () => {
  test('message path: one tab at Tally with version, cleaned error, hostname only — no secrets', async ({
    context,
    extensionId,
  }) => {
    const popup = await openFailingPopup({
      context,
      extensionId,
      envelope: MESSAGE_ENVELOPE,
      tabUrl: SECRET_TAB_URL,
    });

    await clickDownload(popup);
    const toast = failureToast(popup);
    await expect(toast).toBeVisible({ timeout: 5_000 });
    await expect(toast.getByRole('button', { name: 'Copy debug log' })).toBeVisible();
    const report = toast.getByRole('button', { name: 'Report this problem' });
    await expect(report).toBeVisible();

    // Nothing is sent before the click.
    expect(await readCreated(popup)).toEqual([]);

    // The generic error toast stays up longer than the 4s Toaster default so
    // there is time to read it and click "Report this problem". Move the
    // pointer off the toaster first — sonner pauses its timer on hover.
    await popup.mouse.move(0, 0);
    await popup.waitForTimeout(5_500);
    await expect(toast).toBeVisible();

    await report.click();
    await expect.poll(async () => (await readCreated(popup)).length).toBe(1);
    const url = (await readCreated(popup))[0]?.url;
    expect(url).toMatch(TALLY_REPORT_URL);
    const params = new URL(url!).searchParams;
    const version = await popup.evaluate(() => chrome.runtime.getManifest().version);
    expect(params.get('version')).toBe(version);
    expect(params.get('error')).toBe('Capture failed at [url]');
    expect(params.get('site')).toBe('news.example.com');
    expect(url).not.toContain('SECRET123');
    expect(url).not.toContain('/private/path');
    expect(url).not.toContain(encodeURIComponent('/private/path'));
    expect(url).not.toContain('frag');
    expect(url).not.toContain('leakyFn');
  });

  test('code path: error param is the error code', async ({ context, extensionId }) => {
    const popup = await openFailingPopup({
      context,
      extensionId,
      envelope: CODE_ENVELOPE,
      tabUrl: SECRET_TAB_URL,
    });
    await clickDownload(popup);
    const toast = failureToast(popup);
    await expect(toast).toBeVisible({ timeout: 5_000 });
    await toast.getByRole('button', { name: 'Report this problem' }).click();
    await expect.poll(async () => (await readCreated(popup)).length).toBe(1);
    const url = (await readCreated(popup))[0]?.url;
    const params = new URL(url!).searchParams;
    expect(params.get('error')).toBe('NETWORK');
    expect(params.get('site')).toBe('news.example.com');
  });

  test('non-http active tab: the site param is absent', async ({ context, extensionId }) => {
    const popup = await openFailingPopup({
      context,
      extensionId,
      envelope: MESSAGE_ENVELOPE,
      tabUrl: 'chrome://newtab/',
    });
    await clickDownload(popup);
    const toast = failureToast(popup);
    await expect(toast).toBeVisible({ timeout: 5_000 });
    await toast.getByRole('button', { name: 'Report this problem' }).click();
    await expect.poll(async () => (await readCreated(popup)).length).toBe(1);
    const url = (await readCreated(popup))[0]?.url;
    const params = new URL(url!).searchParams;
    expect(params.has('site')).toBe(false);
    expect(params.get('version')).toBeTruthy();
  });

  test('boundary: NO_SELECTION toast has no report button and keeps the default duration', async ({
    context,
    extensionId,
  }) => {
    const popup = await openFailingPopup({
      context,
      extensionId,
      envelope: NO_SELECTION_ENVELOPE,
      tabUrl: SECRET_TAB_URL,
    });
    await clickDownload(popup);
    const friendly = popup
      .locator('[data-sonner-toast]')
      .filter({ hasText: getMessageText('en', 'toast_no_text_selected') });
    await expect(friendly).toBeVisible({ timeout: 5_000 });
    await expect(popup.getByRole('button', { name: 'Report this problem' })).toHaveCount(0);
    await expect(failureToast(popup)).toHaveCount(0);
    // Control for the duration check in the message-path test: with the
    // pointer off the toaster, a default-duration (4s) toast IS gone by
    // ~5.5s, so that test's "still visible" is not a paused-timer artifact.
    await popup.mouse.move(0, 0);
    await expect(friendly).toHaveCount(0, { timeout: 7_000 });
    expect(await readCreated(popup)).toEqual([]);
  });

  for (const locale of LAYOUT_LOCALES) {
    test(`layout [${locale}]: both buttons fit inside the toast and the 300px popup`, async ({
      context,
      extensionId,
    }) => {
      const popup = await openFailingPopup({
        context,
        extensionId,
        envelope: MESSAGE_ENVELOPE,
        tabUrl: SECRET_TAB_URL,
        locale,
      });
      await clickDownload(popup, locale);
      const toast = failureToast(popup, locale);
      await expect(toast).toBeVisible({ timeout: 5_000 });

      const copyBtn = toast.getByRole('button', {
        name: getMessageText(locale, 'toast_action_copy_debug_log'),
      });
      const reportBtn = toast.getByRole('button', {
        name: getMessageText(locale, 'toast_action_report_problem'),
      });
      await expect(copyBtn).toBeVisible();
      await expect(reportBtn).toBeVisible();

      // Wait for sonner's enter animation to finish so boxes are final.
      await popup.waitForTimeout(500);
      const toastBox = (await toast.boundingBox())!;
      const titleBox = (await toast.locator('[data-title]').boundingBox())!;
      const tol = 0.5;
      for (const [name, btn] of [
        ['copy', copyBtn],
        ['report', reportBtn],
      ] as const) {
        const b = (await btn.boundingBox())!;
        const ctx = `${locale}/${name}: btn=${JSON.stringify(b)} toast=${JSON.stringify(toastBox)}`;
        expect(b.x, ctx).toBeGreaterThanOrEqual(toastBox.x - tol);
        expect(b.y, ctx).toBeGreaterThanOrEqual(toastBox.y - tol);
        expect(b.x + b.width, ctx).toBeLessThanOrEqual(toastBox.x + toastBox.width + tol);
        expect(b.y + b.height, ctx).toBeLessThanOrEqual(toastBox.y + toastBox.height + tol);
        expect(b.x, ctx).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, ctx).toBeLessThanOrEqual(300);
        // Buttons wrap onto their own row under the title.
        expect(b.y, `${ctx} title=${JSON.stringify(titleBox)}`).toBeGreaterThanOrEqual(
          titleBox.y + titleBox.height - tol,
        );
      }
      expect(
        titleBox.width,
        `${locale}: title=${JSON.stringify(titleBox)} toast=${JSON.stringify(toastBox)}`,
      ).toBeGreaterThanOrEqual(toastBox.width / 2);
    });
  }
});
