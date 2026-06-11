// e2e/popup-mode-switch.spec.ts
//
// quick-260609-wkl regression spec — the Auto | Full Page | Selection mode
// switch must have an OBSERVABLE effect. Pre-fix, the offscreen PROCESS_HTML
// handler ran Defuddle for BOTH 'auto' AND 'full-page', so the two modes
// produced essentially identical markdown and the toggle was a visual no-op
// (defect present since Phase 1 commit 0fe9fe3; violates CONV-02).
//
// Two test groups:
//
//   Group A — popup toggle WIRING (stubbed IPC, popup-as-tab). Proves the
//     ToggleGroup → flipMode → per-origin chrome.storage.local persistence
//     and that the CLIP_TAB / CLIP_REQUEST envelopes carry the flipped mode.
//     The manifest CS does not inject on chrome-extension:// pages and
//     sendToTabWithInjection's executeScript recovery also fails there, so
//     CLIP_TAB / GET_LAST_MODE MUST be stubbed (CLAUDE.md §Conventions —
//     IPC stubbing pattern via installFsaStubs).
//
//   Group B — conversion DIVERGENCE through the REAL offscreen pipeline.
//     Mirrors e2e/image-pipeline.spec.ts: dispatch CLIP_REQUEST via
//     popup.evaluate(() => chrome.runtime.sendMessage(...)) from a popup-as-
//     tab page (SW self-dispatch limit: the SW's own onMessage doesn't fire
//     for messages sent from inside the SW context). No stubs — real SW →
//     offscreen → Defuddle/Turndown. The exact regression a revert would
//     re-create: auto EXCLUDES the nav boilerplate marker (Defuddle
//     extraction) while full-page INCLUDES it (whole body converted).
//
// imageMode stays at the 'reference' default throughout — no image fetches,
// no network dependency.

import { test, expect } from './fixtures/extension';
import {
  installFsaStubs,
  setFsaMock,
  resetFsaCaptures,
  readFsaMock,
  seedTabStubResponses,
} from './fixtures/mock-fsa';

// ---------------------------------------------------------------------------
// Group B fixture — a full document whose <nav> boilerplate marker is OUTSIDE
// the <article>. Defuddle (auto) must extract the article and drop the nav;
// full-page must keep everything. ~300 words of article body so Defuddle has
// a substantial main-content candidate (and CONV-07's <200-word fallback
// never fires on the auto run).
// ---------------------------------------------------------------------------
const ARTICLE_PARAGRAPHS = Array.from({ length: 6 }, (_, i) =>
  `<p>Paragraph ${i + 1}: The quick brown fox jumps over the lazy dog while ` +
  'researchers carefully document every observable behavior of the clipping ' +
  'pipeline. Markdown conversion fidelity matters for code blocks, tables, ' +
  'and math, and the extraction layer must keep the main article intact ' +
  'without dragging along navigation chrome, sidebars, footers, or other ' +
  'boilerplate that the reader never asked to keep in their notes.</p>',
).join('');

const MODE_TEST_HTML =
  '<html><head><title>Mode Test</title>' +
  '<meta name="description" content="Mode divergence fixture"></head>' +
  '<body><nav><p>BOILERPLATE-NAV-MARKER</p></nav>' +
  `<article><h1>Real Article</h1>${ARTICLE_PARAGRAPHS}</article>` +
  '</body></html>';

const MODE_TEST_HTML_WITH_SCRIPT =
  '<html><head><title>Mode Test</title></head>' +
  '<body><nav><p>BOILERPLATE-NAV-MARKER</p></nav>' +
  '<script>var junk = "SCRIPT-JUNK-MARKER";</script>' +
  `<article><h1>Real Article</h1>${ARTICLE_PARAGRAPHS}</article>` +
  '</body></html>';

interface ProcessedResponse {
  ok: true;
  markdown: string;
  title: string;
  wordCount: number;
  fallbackTriggered: boolean;
}
type ProcessResult =
  | ProcessedResponse
  | { ok: false; error: { message: string } };

/** Dispatch CLIP_REQUEST through the REAL SW → offscreen pipeline. */
async function clipRequest(
  popup: import('@playwright/test').Page,
  html: string,
  mode: 'auto' | 'full-page' | 'selection',
): Promise<ProcessResult> {
  return (await popup.evaluate(
    async ({ html, mode }) => {
      return (await chrome.runtime.sendMessage({
        type: 'CLIP_REQUEST',
        html,
        url: 'https://example.com/mode-test',
        mode,
      })) as unknown;
    },
    { html, mode },
  )) as ProcessResult;
}

// ---------------------------------------------------------------------------
// Group A — popup toggle wiring (stubbed IPC)
// ---------------------------------------------------------------------------
test.describe('Clipper e2e — mode switch wiring (quick-260609-wkl Group A)', () => {
  /** Open popup.html as a tab with the full IPC stub set installed. */
  async function openStubbedPopup(
    context: import('@playwright/test').BrowserContext,
    extensionId: string,
  ): Promise<import('@playwright/test').Page> {
    await installFsaStubs(context);
    const popup = await context.newPage();
    // Stub chrome.tabs.query — flipMode's origin resolution queries the
    // active tab, but with activeTab-only permissions (no `tabs` permission)
    // Chrome STRIPS `url` from query results, so the popup-as-tab resolves
    // an empty origin and saveLastMode no-ops. Same workaround as
    // e2e/kbd-shortcut-fullpage-mode.spec.ts: synthesize a stable
    // production-shape active tab so the per-origin bridge key is
    // deterministic ('clipper:mode:https://example.com').
    await popup.addInitScript(() => {
      if (typeof chrome === 'undefined' || !chrome.tabs?.query) return;
      const original = chrome.tabs.query.bind(chrome.tabs) as typeof chrome.tabs.query;
      const wrapped = ((...args: unknown[]) => {
        const q = (args[0] ?? {}) as chrome.tabs.QueryInfo;
        if (q.active && q.currentWindow) {
          return Promise.resolve([
            {
              id: 1,
              url: 'https://example.com/article',
              title: 'Example',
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
    });
    // Tab-channel stubs (CLIP_TAB / GET_LAST_MODE) must be seeded via the
    // page-level init script so they exist BEFORE the popup's mount effects
    // fire GET_LAST_MODE.
    await seedTabStubResponses(popup, {
      CLIP_TAB: {
        ok: true,
        html: '<p>x</p>',
        url: 'https://example.com',
        title: 'Example',
        mode: 'auto',
      },
      GET_LAST_MODE: { ok: true, mode: 'auto' },
    });
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await setFsaMock(popup, {
      stubResponses: {
        GET_TEMPLATE_LIST: { ok: true, templates: [] },
        APPLY_TEMPLATE: { ok: true, templateId: 'builtin:article' },
        CLIP_REQUEST: {
          ok: true,
          markdown: 'x',
          title: 'x',
          wordCount: 1,
          fallbackTriggered: false,
          metadata: { author: '', published: '', description: '', domain: 'example.com' },
          imageStats: { fetched: 0, failed: 0, capped: 0, filtered: 0 },
          imageMap: {},
        },
        DOWNLOAD_MARKDOWN: { ok: true },
      },
    });
    // Let mount effects (GET_LAST_MODE / template list) settle.
    await popup.waitForTimeout(300);
    return popup;
  }

  test('clicking "Full Page" flips the toggle on AND persists clipper:mode:<origin>', async ({
    context,
    extensionId,
  }) => {
    const popup = await openStubbedPopup(context, extensionId);

    const fullPageToggle = popup.getByRole('radio', { name: 'Full Page' });
    await expect(fullPageToggle).toBeVisible();
    await fullPageToggle.click();
    await expect(fullPageToggle).toHaveAttribute('data-state', 'on');

    // flipMode resolves the ACTIVE tab's origin — the stubbed
    // chrome.tabs.query returns the synthetic https://example.com/article
    // tab (the real API strips `url` without the `tabs` permission, which
    // would make saveLastMode no-op on an empty origin).
    const expectedKey = 'clipper:mode:https://example.com';
    await expect
      .poll(
        async () =>
          await popup.evaluate(async (key) => {
            const out = await chrome.storage.local.get(key);
            return out[key];
          }, expectedKey),
        { timeout: 3_000 },
      )
      .toBe('full-page');
  });

  test('with "Full Page" selected, Download dispatches CLIP_TAB + CLIP_REQUEST with mode=full-page', async ({
    context,
    extensionId,
  }) => {
    const popup = await openStubbedPopup(context, extensionId);

    await popup.getByRole('radio', { name: 'Full Page' }).click();
    await expect(
      popup.getByRole('radio', { name: 'Full Page' }),
    ).toHaveAttribute('data-state', 'on');

    await resetFsaCaptures(popup);
    await popup.getByRole('button', { name: 'Download as .md' }).click();

    // The pipeline is fully stubbed; envelopes land in capturedMessages.
    await expect
      .poll(
        async () => {
          const mock = await readFsaMock(popup);
          return mock.capturedMessages.some(
            (m) => (m as { type?: string }).type === 'DOWNLOAD_MARKDOWN',
          );
        },
        { timeout: 5_000 },
      )
      .toBe(true);

    const mock = await readFsaMock(popup);
    // CLIP_TAB goes over the tabs channel — captured as {channel:'tabs', msg}.
    const clipTab = mock.capturedMessages.find(
      (m) =>
        (m as { channel?: string }).channel === 'tabs' &&
        ((m as { msg?: { type?: string } }).msg?.type === 'CLIP_TAB'),
    ) as { msg: { type: string; mode: string } } | undefined;
    expect(clipTab).toBeDefined();
    expect(clipTab!.msg.mode).toBe('full-page');

    // CLIP_REQUEST goes over the runtime channel — captured raw.
    const clipRequestMsg = mock.capturedMessages.find(
      (m) => (m as { type?: string }).type === 'CLIP_REQUEST',
    ) as { type: string; mode: string } | undefined;
    expect(clipRequestMsg).toBeDefined();
    expect(clipRequestMsg!.mode).toBe('full-page');
  });

  test('with "Selection" selected, Download dispatches CLIP_TAB + CLIP_REQUEST with mode=selection', async ({
    context,
    extensionId,
  }) => {
    const popup = await openStubbedPopup(context, extensionId);

    await popup.getByRole('radio', { name: 'Selection' }).click();
    await expect(
      popup.getByRole('radio', { name: 'Selection' }),
    ).toHaveAttribute('data-state', 'on');

    await resetFsaCaptures(popup);
    await popup.getByRole('button', { name: 'Download as .md' }).click();

    await expect
      .poll(
        async () => {
          const mock = await readFsaMock(popup);
          return mock.capturedMessages.some(
            (m) => (m as { type?: string }).type === 'DOWNLOAD_MARKDOWN',
          );
        },
        { timeout: 5_000 },
      )
      .toBe(true);

    const mock = await readFsaMock(popup);
    const clipTab = mock.capturedMessages.find(
      (m) =>
        (m as { channel?: string }).channel === 'tabs' &&
        ((m as { msg?: { type?: string } }).msg?.type === 'CLIP_TAB'),
    ) as { msg: { type: string; mode: string } } | undefined;
    expect(clipTab).toBeDefined();
    expect(clipTab!.msg.mode).toBe('selection');

    const clipRequestMsg = mock.capturedMessages.find(
      (m) => (m as { type?: string }).type === 'CLIP_REQUEST',
    ) as { type: string; mode: string } | undefined;
    expect(clipRequestMsg).toBeDefined();
    expect(clipRequestMsg!.mode).toBe('selection');
  });

  // quick-260610-i3n — the three mode segments carry explanatory tooltips
  // (comprehension fix via microcopy; renames were explicitly rejected).
  // Asserts the locked copy appears on hover and that the visible labels
  // stayed EXACTLY Auto / Full Page / Selection.
  test('mode segments show explanatory tooltips on hover', async ({
    context,
    extensionId,
  }) => {
    const popup = await openStubbedPopup(context, extensionId);

    // Labels did NOT change — exactly 3 radios named Auto/Full Page/Selection.
    await expect(popup.getByRole('radio', { name: 'Auto' })).toHaveCount(1);
    await expect(popup.getByRole('radio', { name: 'Full Page' })).toHaveCount(1);
    await expect(popup.getByRole('radio', { name: 'Selection' })).toHaveCount(1);

    // Hover Auto → tooltip with the locked copy (em-dash, byte-exact).
    // TooltipProvider delayDuration=500ms — Playwright auto-wait covers it.
    // Radix portals the visible content + a duplicated aria announce node,
    // so scope by visible-text filter + .first().
    await popup.getByRole('radio', { name: 'Auto' }).hover();
    await expect(
      popup
        .getByRole('tooltip')
        .filter({ hasText: 'Main content only' })
        .first(),
    ).toHaveText('Main content only — recommended');

    // Close via Escape (Radix DismissableLayer) — moving the pointer toward
    // the title input lands INSIDE the tooltip's hoverable-content grace
    // polygon (content renders side="top", between segment and input), which
    // keeps the tooltip open indefinitely after a teleporting hover.
    await popup.keyboard.press('Escape');
    await expect(popup.getByRole('tooltip')).toHaveCount(0);

    // Hover Full Page → its tooltip copy appears.
    await popup.getByRole('radio', { name: 'Full Page' }).hover();
    await expect(
      popup
        .getByRole('tooltip')
        .filter({ hasText: 'The entire page' })
        .first(),
    ).toHaveText('The entire page, as-is');
  });
});

// ---------------------------------------------------------------------------
// Group B — conversion divergence through the REAL offscreen pipeline
// ---------------------------------------------------------------------------
test.describe('Clipper e2e — auto vs full-page vs selection output divergence (quick-260609-wkl Group B)', () => {
  test('auto: Defuddle extracts the article — nav boilerplate marker is EXCLUDED', async ({
    context,
    extensionId,
  }) => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);

    const res = await clipRequest(popup, MODE_TEST_HTML, 'auto');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.markdown).toContain('Real Article');
    expect(res.markdown).toContain('Paragraph 1:');
    // The whole point of auto: Defuddle drops the nav chrome.
    expect(res.markdown).not.toContain('BOILERPLATE-NAV-MARKER');
  });

  test('full-page: whole body converted — nav marker INCLUDED, head title survives the Defuddle bypass', async ({
    context,
    extensionId,
  }) => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);

    const res = await clipRequest(popup, MODE_TEST_HTML, 'full-page');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // Full Page = entire document.body minus extension UI (CONV-02). The
    // pre-fix behavior (Defuddle ran on full-page too) would drop the nav
    // marker here — the exact regression a revert would re-create.
    expect(res.markdown).toContain('BOILERPLATE-NAV-MARKER');
    expect(res.markdown).toContain('Real Article');
    expect(res.markdown).toContain('Paragraph 1:');
    // The synthetic DefuddleResult reads doc.title — the <head> survives.
    expect(res.title).toBe('Mode Test');
  });

  test('full-page: <script> content is stripped before Turndown (T-wkl-01)', async ({
    context,
    extensionId,
  }) => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);

    const res = await clipRequest(popup, MODE_TEST_HTML_WITH_SCRIPT, 'full-page');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    // Unlike the auto path, full-page content is not Defuddle-cleaned;
    // without the branch-scoped strip Turndown would emit the script text.
    expect(res.markdown).not.toContain('SCRIPT-JUNK-MARKER');
    // Sanity: the rest of the body still converted.
    expect(res.markdown).toContain('BOILERPLATE-NAV-MARKER');
    expect(res.markdown).toContain('Real Article');
  });

  test('selection: fragment-only markdown (no Defuddle, no boilerplate expectations)', async ({
    context,
    extensionId,
  }) => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);

    const res = await clipRequest(
      popup,
      '<p>Only this <strong>fragment</strong></p>',
      'selection',
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.markdown).toContain('Only this **fragment**');
    // Fragment only — nothing else leaked in.
    expect(res.markdown).not.toContain('BOILERPLATE-NAV-MARKER');
  });
});
