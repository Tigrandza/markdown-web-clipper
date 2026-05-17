// e2e/offscreen-idle-close-reopen.spec.ts
//
// Plan 04-06 Task 3 — D-22 offscreen-document idle close + race-safe reopen.
//
// Tagged @slow: this test waits ~70s real wall-clock for the offscreen idle
// timer (plan-04-03 OFFSCREEN_IDLE_MS = 60_000) to fire. Excluded from the
// fast verify path; runs in nightly CI per plan-08 audit decision.
//
// What it verifies:
//   1. After triggering one CLIP_REQUEST, the offscreen document exists in
//      the SW context list (chrome.runtime.getContexts).
//   2. After 70s of idle (10s pad over the 60s threshold), the offscreen
//      document is closed (getContexts returns 0 entries).
//   3. Triggering another CLIP_REQUEST recreates the offscreen via the
//      plan-04-01 race-safe ensureOffscreenDocument helper, so the next
//      clip succeeds without dropping the pipeline.
//
// Limitations:
//   - We can't easily drive a real CLIP_REQUEST end-to-end (would require
//     a fixture page + content script + valid HTML). Instead we use
//     chrome.runtime.sendMessage with the actual CLIP_REQUEST schema —
//     even a minimal payload exercises the SW's CLIP_REQUEST branch which
//     calls resetIdleTimer + ensureOffscreenDocument (plan-04-03
//     dispatcher line 4 of the branch).

import { test, expect } from './fixtures/extension';

// 180s worker-level cap so two 70s waits + slack fit comfortably.
test.setTimeout(180_000);

test.describe('Clipper e2e — D-22 offscreen idle-close + race-safe reopen [slow]', () => {
  test('offscreen closes after 60s idle and reopens cleanly on next clip', async ({
    context,
    extensionId,
  }) => {
    const driver = await context.newPage();
    // Use the extension's own options.html as the host page — chrome.runtime
    // (incl. getContexts) is available on any MV3 extension page, and we
    // don't need its UI. (Was batch.html; the multi-tab batch surface was
    // removed in the free-only strip — options.html is an equivalent host.)
    await driver.goto(`chrome-extension://${extensionId}/options.html`);
    await driver.waitForTimeout(200);

    // Helper to query the offscreen-document context count via the SW.
    const countOffscreen = async (): Promise<number> => {
      // We invoke chrome.runtime.getContexts from the page; it queries the
      // SW's view of the extension's running contexts including offscreen.
      return (await driver.evaluate(async () => {
        // chrome.runtime.getContexts is exposed on extension pages in MV3.
        const api = (chrome.runtime as unknown as {
          getContexts?: (filter: {
            contextTypes?: string[];
          }) => Promise<unknown[]>;
        }).getContexts;
        if (!api) return -1; // API unavailable; spec will skip
        const contexts = await api({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
        return contexts.length;
      })) as number;
    };

    // Skip if the harness Chrome is too old to expose getContexts.
    const initial = await countOffscreen();
    test.skip(initial < 0, 'chrome.runtime.getContexts unavailable in this Chrome');

    // Drive a CLIP_REQUEST through the SW → SW calls ensureOffscreenDocument.
    // Minimal payload that passes the schema's z.string() fields.
    await driver.evaluate(async () => {
      try {
        await chrome.runtime.sendMessage({
          type: 'CLIP_REQUEST',
          html: '<html><body><p>seed</p></body></html>',
          url: 'https://example.com/seed',
          mode: 'auto',
        });
      } catch {
        /* SW may reject for other reasons; we only care about the offscreen
           ensure side-effect, not the response */
      }
    });
    await driver.waitForTimeout(1_000);

    // Offscreen should now exist.
    const afterClip = await countOffscreen();
    expect(afterClip).toBeGreaterThanOrEqual(1);

    // Wait past the 60s idle threshold (+10s pad for execution slop).
    await driver.waitForTimeout(70_000);

    const afterIdle = await countOffscreen();
    expect(afterIdle).toBe(0);

    // Drive another CLIP_REQUEST — the race-safe ensureOffscreenDocument
    // (plan-04-01) recreates the document.
    await driver.evaluate(async () => {
      try {
        await chrome.runtime.sendMessage({
          type: 'CLIP_REQUEST',
          html: '<html><body><p>second</p></body></html>',
          url: 'https://example.com/second',
          mode: 'auto',
        });
      } catch {
        /* same as above */
      }
    });
    await driver.waitForTimeout(1_000);

    const reopened = await countOffscreen();
    expect(reopened).toBeGreaterThanOrEqual(1);
  });
});
