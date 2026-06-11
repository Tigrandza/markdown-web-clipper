// e2e/popup-selection-empty-guard.spec.ts
//
// quick-260610-097 regression spec — the popup must surface a FRIENDLY
// localized toast when a Selection-mode clip finds no selected text
// (CS responds ok:false code:'NO_SELECTION'), and the pipeline must
// short-circuit at the capture failure so no junk frontmatter-only .md can
// ever be produced.
//
// Pre-fix behavior this spec defends against:
//   - CLIP_TAB responded ok:true / html:'' on an empty selection, so the
//     pipeline dispatched CLIP_REQUEST + DOWNLOAD_MARKDOWN and silently wrote
//     a frontmatter-only .md.
//   - Any failure surfaced the generic "Couldn't clip this page" toast with a
//     raw-JSON 'Copy debug log' affordance — the exact UX defect fixed here.
//
// Harness shape mirrors e2e/popup-mode-switch.spec.ts Group A: popup-as-tab +
// installFsaStubs. Per CLAUDE.md IPC-stubbing convention, popup-driven specs
// MUST stub the tab channel (the manifest CS doesn't inject on
// chrome-extension:// and sendToTabWithInjection's executeScript recovery
// also fails there) — CLIP_TAB + GET_LAST_MODE are seeded before load.

import { test, expect } from './fixtures/extension';
import {
  installFsaStubs,
  setFsaMock,
  resetFsaCaptures,
  readFsaMock,
  seedTabStubResponses,
} from './fixtures/mock-fsa';

const NO_SELECTION_TOAST =
  'No text selected — select text on the page, then clip.';
const GENERIC_CLIP_TOAST = "Couldn't clip this page";

const NO_SELECTION_ENVELOPE = {
  ok: false,
  error: { code: 'NO_SELECTION', message: 'No text selected' },
};

const OK_SELECTION_ENVELOPE = {
  ok: true,
  html: '<p>selected fragment</p>',
  url: 'https://example.com/',
  title: 'X',
  mode: 'selection',
};

test.describe('Clipper e2e — selection empty guard (quick-260610-097)', () => {
  /**
   * Open popup.html as a tab with the IPC stub set installed. GET_LAST_MODE
   * pre-selects Selection mode; CLIP_TAB serves the NO_SELECTION failure
   * envelope (per-test override via re-seeding __fsaMock.tabStubResponses).
   */
  async function openStubbedPopup(
    context: import('@playwright/test').BrowserContext,
    extensionId: string,
  ): Promise<import('@playwright/test').Page> {
    await installFsaStubs(context);
    const popup = await context.newPage();
    // Tab-channel stubs must be seeded via the page-level init script so
    // they exist BEFORE the popup's mount effects fire GET_LAST_MODE.
    await seedTabStubResponses(popup, {
      CLIP_TAB: NO_SELECTION_ENVELOPE,
      GET_LAST_MODE: { ok: true, mode: 'selection' },
    });
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await setFsaMock(popup, {
      stubResponses: {
        GET_TEMPLATE_LIST: { ok: true, templates: [] },
        APPLY_TEMPLATE: { ok: true, templateId: 'builtin:article' },
        CLIP_REQUEST: {
          ok: true,
          markdown: 'selected fragment',
          title: 'X',
          wordCount: 2,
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
    // Stubbed GET_LAST_MODE pre-selects Selection; click it if the mount
    // effect lost the race for any reason (belt-and-braces per plan).
    const selectionToggle = popup.getByRole('radio', { name: 'Selection' });
    await expect(selectionToggle).toBeVisible();
    if ((await selectionToggle.getAttribute('data-state')) !== 'on') {
      await selectionToggle.click();
    }
    await expect(selectionToggle).toHaveAttribute('data-state', 'on');
    return popup;
  }

  test('NO_SELECTION → friendly localized toast, NOT the generic debug toast', async ({
    context,
    extensionId,
  }) => {
    const popup = await openStubbedPopup(context, extensionId);

    await popup.getByRole('button', { name: 'Download as .md' }).click();

    // Sonner renders role=status/alert regions — match by text, not CSS,
    // per the existing toast-assertion convention.
    await expect(popup.getByText(NO_SELECTION_TOAST)).toBeVisible({
      timeout: 5_000,
    });
    // The generic "couldn't clip" + raw-JSON debug toast must NOT appear.
    await expect(popup.getByText(GENERIC_CLIP_TOAST)).toHaveCount(0);
  });

  test('NO_SELECTION → no downstream dispatch (zero CLIP_REQUEST / DOWNLOAD_MARKDOWN envelopes)', async ({
    context,
    extensionId,
  }) => {
    const popup = await openStubbedPopup(context, extensionId);

    await resetFsaCaptures(popup);
    await popup.getByRole('button', { name: 'Download as .md' }).click();

    // Wait for the failure toast — proves the pipeline run has completed.
    await expect(popup.getByText(NO_SELECTION_TOAST)).toBeVisible({
      timeout: 5_000,
    });

    const mock = await readFsaMock(popup);
    const types = mock.capturedMessages.map(
      (m) =>
        (m as { type?: string }).type ??
        (m as { msg?: { type?: string } }).msg?.type,
    );
    // The pipeline short-circuits at the capture failure — no junk .md path.
    expect(types).not.toContain('CLIP_REQUEST');
    expect(types).not.toContain('DOWNLOAD_MARKDOWN');
  });

  test('control: ok CLIP_TAB envelope still dispatches CLIP_REQUEST with mode=selection', async ({
    context,
    extensionId,
  }) => {
    const popup = await openStubbedPopup(context, extensionId);

    // Re-seed the tab-channel stub IN-PLACE (seedTabStubResponses only
    // applies on the next document load — mutate __fsaMock directly for a
    // same-document override).
    await popup.evaluate((envelope) => {
      const w = window as unknown as {
        __fsaMock: { tabStubResponses: Record<string, unknown> };
      };
      w.__fsaMock.tabStubResponses.CLIP_TAB = envelope;
    }, OK_SELECTION_ENVELOPE);

    await resetFsaCaptures(popup);
    await popup.getByRole('button', { name: 'Download as .md' }).click();

    // The fully-stubbed pipeline runs to completion; envelopes land in
    // capturedMessages (boundary-assertion posture — same as
    // popup-mode-switch Group A).
    await expect
      .poll(
        async () => {
          const mock = await readFsaMock(popup);
          return mock.capturedMessages.some(
            (m) => (m as { type?: string }).type === 'CLIP_REQUEST',
          );
        },
        { timeout: 5_000 },
      )
      .toBe(true);

    const mock = await readFsaMock(popup);
    const clipRequestMsg = mock.capturedMessages.find(
      (m) => (m as { type?: string }).type === 'CLIP_REQUEST',
    ) as { type: string; mode: string } | undefined;
    expect(clipRequestMsg).toBeDefined();
    // Proves the guard fires only on the NO_SELECTION error code — not on
    // selection mode generally.
    expect(clipRequestMsg!.mode).toBe('selection');
    // And the friendly failure toast did NOT fire on the happy path.
    await expect(popup.getByText(NO_SELECTION_TOAST)).toHaveCount(0);
  });
});
