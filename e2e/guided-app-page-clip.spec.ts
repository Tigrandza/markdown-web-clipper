// e2e/guided-app-page-clip.spec.ts
//
// Phase 07.1 plan-02 — guided completion on paginating AI-chat app pages
// (D-07.1-5; success criterion 2).
//
// ─── WHAT THIS FILE COVERS, AND WHAT IT DELIBERATELY DOES NOT ──────────────
//
// The <how-to-verify> block of 07.1-02-PLAN.md has five scenarios. Per the
// CLAUDE.md convention ("UAT scenarios are e2e tests by default"), each is
// covered here at its automatable BOUNDARY:
//
//   Scenario 2 — popup pending state  → Group A below. Fully automated: the
//     CS's GUIDED_PENDING envelope is stubbed on the tab channel and the real
//     popup renders the real branch.
//
//   Scenario 3 — GUIDED_CLIP_FINALIZE reaches the SW → Group B below. The
//     message is dispatched against the REAL service worker, and we assert two
//     things that together pin the contract: a well-formed message reaches the
//     handler (proven by the handler's own reply, which no other branch and no
//     schema rejection could produce), and a malformed one does not.
//
//   Scenario 4 — banner stripped from serialized clips → covered by vitest, in
//     src/lib/site-rules/capture/__tests__/guided.test.ts ("carries
//     data-clipper-ui, so serializeDom strips it from EVERY mode"). Boundary-
//     scoped per CLAUDE.md: the assertion is about `serializeDom`'s output for
//     a document containing the banner, which happy-dom answers exactly and a
//     browser adds nothing to.
//
//   Scenarios 1 and 5 — the full 24/24 guided round trip on a live, signed-in
//     chatgpt.com/c/ and claude.ai/chat/ session — are MANUAL UAT, and are the
//     one genuinely non-automatable item here. The reason is measured, not
//     assumed: those pages mount conversation turns ONLY in response to
//     genuinely trusted user input (.planning/debug/aichat-app-page-clip-
//     broken.md, kill-chain rows 1-8 — every programmatic scroll method moves
//     the offset and mounts zero turns). A headless Chromium cannot produce
//     trusted input without chrome.debugger, which D-07.1-2 rules out. Their
//     upstream behaviors are covered: the completeness predicate and the
//     controller state machine against the paginating fixture (vitest), the
//     popup's half of the contract (Group A), and the SW's half (Group B).
//
// ─── HARNESS ──────────────────────────────────────────────────────────────
//
// Popup-as-tab + installFsaStubs, mirroring e2e/popup-selection-empty-guard
// .spec.ts — the closest prior art, since GUIDED_PENDING rides the same
// `{ok:false, error:{code}}` envelope that NO_SELECTION does. Per the CLAUDE.md
// IPC-stubbing convention, popup-driven specs MUST stub the tab channel: the
// manifest CS does not inject on chrome-extension:// and sendToTabWithInjection's
// executeScript recovery fails there too.

import { test, expect } from './fixtures/extension';
import {
  installFsaStubs,
  setFsaMock,
  resetFsaCaptures,
  readFsaMock,
  seedTabStubResponses,
} from './fixtures/mock-fsa';
import type { BrowserContext, Page } from '@playwright/test';

const GUIDED_PENDING_STATUS =
  'Collecting the conversation — follow the banner on the page';
const GUIDED_PENDING_TOAST =
  'Scroll to the top of the conversation to finish this clip';
const GENERIC_CLIP_TOAST = "Couldn't clip this page";
const DEBUG_LOG_ACTION = 'Copy debug log';

const GUIDED_PENDING_ENVELOPE = {
  ok: false,
  error: {
    code: 'GUIDED_PENDING',
    message:
      'Collecting the conversation — scroll to the top of the thread to finish.',
  },
};

// ---------------------------------------------------------------------------
// Group A — the popup's half of the contract
// ---------------------------------------------------------------------------

/**
 * Popup as a tab, with CLIP_TAB serving the guided-pending envelope. Auto mode
 * (the default, and the only mode a guided clip is ever held in — selection
 * mode is never guided).
 */
async function openPendingPopup(
  context: BrowserContext,
  extensionId: string,
): Promise<Page> {
  await installFsaStubs(context);
  const popup = await context.newPage();
  // Seeded through the page-level init script so the stubs exist BEFORE the
  // popup's mount effects fire GET_LAST_MODE.
  await seedTabStubResponses(popup, {
    CLIP_TAB: GUIDED_PENDING_ENVELOPE,
    GET_LAST_MODE: { ok: true, mode: 'auto' },
  });
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await setFsaMock(popup, {
    stubResponses: {
      GET_TEMPLATE_LIST: { ok: true, templates: [] },
      APPLY_TEMPLATE: { ok: true, templateId: 'builtin:ai-chat' },
      DOWNLOAD_MARKDOWN: { ok: true },
    },
  });
  // Let mount effects (GET_LAST_MODE / template list) settle.
  await popup.waitForTimeout(300);
  return popup;
}

test.describe('Clipper e2e — guided app-page clip: popup pending state', () => {
  test('GUIDED_PENDING renders an informational status, NOT the error toast', async ({
    context,
    extensionId,
  }) => {
    const popup = await openPendingPopup(context, extensionId);

    await popup.getByRole('button', { name: 'Download as .md' }).click();

    // The friendly, non-error surfaces.
    await expect(popup.getByText(GUIDED_PENDING_TOAST)).toBeVisible({
      timeout: 5_000,
    });
    await expect(popup.getByText(GUIDED_PENDING_STATUS)).toBeVisible({
      timeout: 5_000,
    });

    // …and NOT the failure surfaces. This is the whole point of the branch:
    // nothing broke, so nothing may look broken. The 'Copy debug log' action in
    // particular is the affordance quick-260610-097 identified as the UX defect
    // — there is nothing for the user to debug.
    await expect(popup.getByText(GENERIC_CLIP_TOAST)).toHaveCount(0);
    await expect(popup.getByText(DEBUG_LOG_ACTION)).toHaveCount(0);
  });

  test('the popup stays usable — a held clip is not a busy popup', async ({
    context,
    extensionId,
  }) => {
    const popup = await openPendingPopup(context, extensionId);
    await popup.getByRole('button', { name: 'Download as .md' }).click();
    await expect(popup.getByText(GUIDED_PENDING_STATUS)).toBeVisible({
      timeout: 5_000,
    });

    // `guided-pending` is deliberately outside the store's `busy` set: the user
    // is about to spend several seconds scrolling the page, and a popup frozen
    // behind a spinner for that whole time would read as a hang.
    //
    // Point-in-time reads (element.evaluate) rather than web-first assertions:
    // toBeEnabled retries for 10s and would report a false green if the button
    // were disabled now and re-enabled later.
    const downloadDisabled = await popup
      .getByRole('button', { name: 'Download as .md' })
      .evaluate((el) => (el as HTMLButtonElement).disabled);
    expect(downloadDisabled).toBe(false);

    const modeToggleDisabled = await popup
      .getByRole('radio', { name: 'Selection' })
      .evaluate((el) => (el as HTMLButtonElement).disabled);
    expect(modeToggleDisabled).toBe(false);
  });

  test('GUIDED_PENDING short-circuits the pipeline — nothing is saved', async ({
    context,
    extensionId,
  }) => {
    const popup = await openPendingPopup(context, extensionId);
    await resetFsaCaptures(popup);

    await popup.getByRole('button', { name: 'Download as .md' }).click();
    await expect(popup.getByText(GUIDED_PENDING_TOAST)).toBeVisible({
      timeout: 5_000,
    });
    // Give any (incorrect) downstream dispatch a chance to appear before we
    // assert its absence.
    await popup.waitForTimeout(500);

    const snapshot = await readFsaMock(popup);
    const types = snapshot.capturedMessages
      .map((m) => (m as { type?: string }).type)
      .filter(Boolean);

    // Success criterion 2, stated as an assertion: a held clip must not write
    // ANYTHING. Pre-phase, this same page state produced a 4-of-24-turn .md.
    expect(types).not.toContain('CLIP_REQUEST');
    expect(types).not.toContain('DOWNLOAD_MARKDOWN');
    expect(types).not.toContain('SAVE_TO_VAULT');
  });
});

// ---------------------------------------------------------------------------
// Group B — the service worker's half of the contract
// ---------------------------------------------------------------------------

interface SwCapturedTabMessage {
  tabId: number;
  msg: { type?: string; mode?: string };
}

/**
 * Wrap the SW's own `chrome.tabs.sendMessage` so we can see what
 * `runClipPipeline` dispatches.
 *
 * Page-level `context.addInitScript` does not reach the service worker, so the
 * shared mock-fsa wrapper is no help here — this has to be installed inside the
 * worker itself (same technique as e2e/fixtures/sw-intercept.ts, kept local
 * because it captures a different API). Calls pass through to the real
 * implementation: we want the pipeline's actual outcome, not a stubbed one.
 */
async function installSwTabMessageCapture(
  context: BrowserContext,
): Promise<void> {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  await sw.evaluate(() => {
    const g = self as unknown as { __guidedCapture?: unknown[] };
    if (g.__guidedCapture) {
      g.__guidedCapture = [];
      return;
    }
    g.__guidedCapture = [];
    const real = chrome.tabs.sendMessage.bind(chrome.tabs) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    chrome.tabs.sendMessage = ((...args: unknown[]) => {
      (g.__guidedCapture as unknown[]).push({ tabId: args[0], msg: args[1] });
      return real(...args);
    }) as typeof chrome.tabs.sendMessage;
  });
}

async function readSwTabMessages(
  context: BrowserContext,
): Promise<SwCapturedTabMessage[]> {
  const [sw] = context.serviceWorkers();
  if (!sw) return [];
  return (await sw.evaluate(
    () => (self as unknown as { __guidedCapture?: unknown[] }).__guidedCapture ?? [],
  )) as SwCapturedTabMessage[];
}

/**
 * Dispatch a raw message at the real SW from a SECOND extension page and return
 * the settled outcome.
 *
 * The second page matters (CLAUDE.md routing limit): `chrome.runtime
 * .sendMessage` from inside the SW does NOT trigger the SW's own onMessage
 * listener, so a handler can only be exercised end-to-end from a different
 * extension context.
 *
 * A message that matches NO branch leaves the channel open — the listener
 * returns true unconditionally and never calls sendResponse — so the promise
 * neither resolves nor rejects. That is a MEANINGFUL outcome here (it is
 * exactly what a schema rejection looks like from the sender's side), not a
 * flake, so it is raced against a timer and reported as `{settled:false}`.
 */
async function dispatchToSw(
  page: Page,
  message: unknown,
): Promise<{ settled: boolean; response?: unknown; error?: string }> {
  return await page.evaluate(async (msg) => {
    const timeout = new Promise<{ settled: false }>((resolve) => {
      setTimeout(() => resolve({ settled: false }), 3000);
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
  }, message);
}

test.describe('Clipper e2e — GUIDED_CLIP_FINALIZE reaches the service worker', () => {
  test('a well-formed finalize routes into the headless clip pipeline', async ({
    context,
    extensionId,
  }) => {
    await installSwTabMessageCapture(context);
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await page.waitForTimeout(300);

    const out = await dispatchToSw(page, {
      type: 'GUIDED_CLIP_FINALIZE',
      mode: 'auto',
    });

    // It settled, which already means a branch owned it: an unmatched message
    // leaves the channel open forever (see the malformed cases below).
    expect(out.settled).toBe(true);

    // CR-04 — THE ANSWER IS THE REAL OUTCOME.
    //
    // The dispatching tab is a chrome-extension:// page, where the content
    // script is not injected and `executeScript` recovery is forbidden, so the
    // pipeline genuinely CANNOT capture. Pre-fix this replied `{ok:true}` all
    // the same: `runClipPipeline` was `Promise<void>` and early-returned on the
    // capture failure, so the envelope had no way to say otherwise. The banner
    // read that as "saved" and vanished.
    //
    // This is therefore not a synthetic failure — it is the harness's real
    // limitation, turned into the regression guard for the defect.
    const failed = out.response as {
      ok?: boolean;
      error?: { code?: string; message?: string };
    };
    expect(failed.ok).toBe(false);
    expect(failed.error?.code).toBe('GUIDED_FINALIZE_FAILED');

    // THE boundary assertion. The SW's OWN tabs.sendMessage was called with a
    // CLIP_TAB carrying our mode, against the sender's tab — which is only
    // reachable through runClipPipeline. So in one observation:
    //   - GuidedClipFinalizeSchema.safeParse accepted the message;
    //   - the sender.tab guard passed and supplied the tab id (T-07.1-04: the
    //     pipeline can only ever clip the tab the finalize came from);
    //   - the per-origin destination dance completed (it is awaited BEFORE the
    //     capture, so a throw there would mean no CLIP_TAB at all);
    //   - the mode survived the crossing rather than being defaulted.
    //
    // What CANNOT be asserted here, per the CLAUDE.md convention: the capture
    // itself. The dispatching tab is a chrome-extension:// page, where the CS
    // is not injected and executeScript recovery is forbidden — so the pipeline
    // stops at the capture, exactly as the convention predicts. The saved-file
    // half of the round trip is covered by e2e/template-roundtrip-aichat.spec.ts
    // against the same runClipPipeline dispatch shape.
    const captured = await readSwTabMessages(context);
    const clipTabs = captured.filter((c) => c.msg?.type === 'CLIP_TAB');
    expect(clipTabs.length).toBeGreaterThanOrEqual(1);
    expect(clipTabs[clipTabs.length - 1]!.msg.mode).toBe('auto');
    expect(typeof clipTabs[clipTabs.length - 1]!.tabId).toBe('number');
  });

  test('a malformed finalize is REJECTED by the schema — no pipeline, no coercion', async ({
    context,
    extensionId,
  }) => {
    await installSwTabMessageCapture(context);
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await page.waitForTimeout(300);

    // `selection` is not a guided mode — a selection clip is never held, and
    // the guided path must not become a way to launch one headlessly.
    const badMode = await dispatchToSw(page, {
      type: 'GUIDED_CLIP_FINALIZE',
      mode: 'selection',
    });
    expect(badMode.settled).toBe(false);

    // And a payload smuggling markup. The message is `.strict()`, so an extra
    // field is a parse FAILURE rather than a field the SW quietly ignores while
    // a reader assumes it was used. No page-supplied HTML enters the pipeline
    // through this door — the SW re-captures via its own CLIP_TAB (T-07.1-04).
    const withHtml = await dispatchToSw(page, {
      type: 'GUIDED_CLIP_FINALIZE',
      mode: 'auto',
      html: '<p>page-supplied markup</p>',
    });
    expect(withHtml.settled).toBe(false);

    // Neither reached the pipeline. This is the assertion that makes the two
    // above discriminating rather than merely quiet.
    const captured = await readSwTabMessages(context);
    expect(captured.filter((c) => c.msg?.type === 'CLIP_TAB')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Group B2 — DIV-07.1-10: the popup's exit from `guided-pending`
// ---------------------------------------------------------------------------
//
// `guided-pending` had no exit transition. The finalize travels content script
// → SW and back, bypassing the popup entirely, so the status cleared only via
// `reset()` on the NEXT clip attempt. In the normal popup that is invisible —
// it closes the moment the user clicks the page to scroll — but in
// popup-as-tab, which is exactly the mode this harness runs and a real user
// path via "open in tab", the line read "Collecting the conversation…"
// indefinitely, including long after the clip had saved.
//
// CR-04 gave the SW a real outcome; it now broadcasts one. Both directions are
// asserted here against the REAL popup, the real store and the real listener.

const GUIDED_SAVED_TOAST = 'Clip saved';
const GUIDED_FAILED_TOAST = "Couldn't save this clip";

/**
 * Fire a `GUIDED_CLIP_RESULT` broadcast from a SECOND extension page.
 *
 * It has to be a different context (CLAUDE.md routing limit): a page's own
 * `chrome.runtime.sendMessage` does not trigger its own `onMessage` listener,
 * so sending from the popup would prove nothing. `installFsaStubs` hijacks
 * `sendMessage` for CAPTURE, but only serves a stub for types present in
 * `stubResponses` — this type is not, so it reaches the real channel.
 */
async function broadcastGuidedResult(
  context: BrowserContext,
  extensionId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const sender = await context.newPage();
  await sender.goto(`chrome-extension://${extensionId}/welcome.html`);
  await sender.waitForTimeout(200);
  await sender.evaluate((msg) => {
    try {
      void Promise.resolve(chrome.runtime.sendMessage(msg)).then(
        () => {},
        () => {},
      );
    } catch {
      /* no receiver is the ordinary case */
    }
  }, payload);
  await sender.close();
}

test.describe('Clipper e2e — guided-pending resolves when the SW reports', () => {
  test('a SUCCESS result clears the pending status and says the clip saved', async ({
    context,
    extensionId,
  }) => {
    const popup = await openPendingPopup(context, extensionId);
    await popup.getByRole('button', { name: 'Download as .md' }).click();
    await expect(popup.getByText(GUIDED_PENDING_STATUS)).toBeVisible({
      timeout: 5_000,
    });

    await broadcastGuidedResult(context, extensionId, {
      type: 'GUIDED_CLIP_RESULT',
      ok: true,
      destination: 'download',
      savedAs: 'Clippings/my-conversation.md',
    });

    await expect(popup.getByText(GUIDED_SAVED_TOAST)).toBeVisible({
      timeout: 5_000,
    });
    // THE assertion: the status line is no longer claiming to be collecting a
    // conversation that finished saving several seconds ago.
    await expect(popup.getByText(GUIDED_PENDING_STATUS)).toHaveCount(0);
  });

  test('a FAILURE result clears the pending status and says so', async ({
    context,
    extensionId,
  }) => {
    const popup = await openPendingPopup(context, extensionId);
    await popup.getByRole('button', { name: 'Download as .md' }).click();
    await expect(popup.getByText(GUIDED_PENDING_STATUS)).toBeVisible({
      timeout: 5_000,
    });

    await broadcastGuidedResult(context, extensionId, {
      type: 'GUIDED_CLIP_RESULT',
      ok: false,
      error: { code: 'GUIDED_FINALIZE_FAILED', message: 'capture' },
    });

    await expect(popup.getByText(GUIDED_FAILED_TOAST)).toBeVisible({
      timeout: 5_000,
    });
    await expect(popup.getByText(GUIDED_PENDING_STATUS)).toHaveCount(0);
    // A failed save must not be dressed as a successful one.
    await expect(popup.getByText(GUIDED_SAVED_TOAST)).toHaveCount(0);
  });

  test('the REAL service worker drives that transition end to end', async ({
    context,
    extensionId,
  }) => {
    // No broadcast stub: the popup sits in `guided-pending`, a second extension
    // page dispatches a genuine GUIDED_CLIP_FINALIZE, the real SW runs the real
    // pipeline (which cannot capture from an extension page), and the real
    // failure has to travel back out to this popup on its own.
    const popup = await openPendingPopup(context, extensionId);
    await popup.getByRole('button', { name: 'Download as .md' }).click();
    await expect(popup.getByText(GUIDED_PENDING_STATUS)).toBeVisible({
      timeout: 5_000,
    });

    const sender = await context.newPage();
    await sender.goto(`chrome-extension://${extensionId}/welcome.html`);
    await sender.waitForTimeout(300);
    await dispatchToSw(sender, { type: 'GUIDED_CLIP_FINALIZE', mode: 'auto' });

    await expect(popup.getByText(GUIDED_FAILED_TOAST)).toBeVisible({
      timeout: 10_000,
    });
    await expect(popup.getByText(GUIDED_PENDING_STATUS)).toHaveCount(0);
    await sender.close();
  });
});

// ---------------------------------------------------------------------------
// Group C — CR-05: two injections, one instance
// ---------------------------------------------------------------------------
//
// Phase 07.1 plan 06. The defect: the double-injection guard deduped the
// accumulator but not the `onMessage` listener or the guided controller, so a
// second copy of the content script answered the same CLIP_TAB from a fresh
// completeness state — turning a HELD clip into a silent partial one.
//
// WHAT THE HARNESS PERMITS, AND WHAT IT DOES NOT.
//
// The production double-injection path (registered CS at document_idle +
// `executeScript` recovery on the clip gesture) cannot be reproduced here: the
// build ships no host_permissions and Playwright cannot fire the user gesture
// that grants activeTab, so `chrome.scripting.executeScript` is rejected
// in-harness (see e2e/fixtures/article-tab.ts for the same limitation).
//
// What IS reproducible is the thing the guard is actually about: evaluating the
// REAL built `content-scripts/content.js` bundle twice in one document. An
// extension page runs extension code in its own world with a live
// `browser.runtime`, so two `<script src>` tags reproduce two injections
// faithfully — including WXT's `stopOldScripts()`, which invalidates the older
// `ContentScriptContext` the moment the newer copy starts. That invalidation is
// exactly why the fix cannot be a bare boolean guard: WXT does NOT remove the
// old `onMessage` listener, so the successor has to remove it explicitly.
//
// The page is chrome-extension://, so `resolveObserveSite` misses on the first
// gate and no observe-from-load work runs — this probe measures the install
// guard and nothing else.

const CS_SLOT = '__clipperContentScript';

interface CsRecordProbe {
  installs: number;
  owners: number;
  listeners: number;
  alive: boolean;
}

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
  // `main()` runs inside the wrapper's async IIFE — one microtask after the
  // script finishes evaluating.
  await page.waitForTimeout(100);
}

async function readCsRecord(page: Page): Promise<CsRecordProbe | null> {
  return (await page.evaluate((slot) => {
    const r = (window as unknown as Record<string, CsRecordProbe | undefined>)[
      slot
    ];
    if (!r) return null;
    return {
      installs: r.installs,
      owners: r.owners,
      listeners: r.listeners,
      alive: r.alive,
    };
  }, CS_SLOT)) as CsRecordProbe | null;
}

test.describe('Clipper e2e — two injections produce one content-script instance', () => {
  test('the real bundle, evaluated twice, leaves exactly one message listener', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/welcome.html`);
    await page.waitForTimeout(300);

    await evaluateContentScriptBundle(page, extensionId);
    const afterFirst = await readCsRecord(page);
    expect(afterFirst).not.toBeNull();
    expect(afterFirst!.installs).toBe(1);
    expect(afterFirst!.listeners).toBe(1);
    expect(afterFirst!.alive).toBe(true);

    await evaluateContentScriptBundle(page, extensionId);
    const afterSecond = await readCsRecord(page);

    // Both copies ran…
    expect(afterSecond!.installs).toBe(2);
    // …and exactly one of them is answering messages. THIS is the assertion:
    // two listeners is the race that turns a held clip into a partial one.
    expect(afterSecond!.listeners).toBe(1);
    expect(afterSecond!.alive).toBe(true);
    // `owners` is 2 when WXT's stopOldScripts invalidated the first context
    // before the second installed (today's behaviour) and 1 if a future WXT
    // stops doing that. Either is correct; more than one LIVE listener is not.
    expect([1, 2]).toContain(afterSecond!.owners);
  });

  test('a third injection still leaves one listener', async ({
    context,
    extensionId,
  }) => {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/welcome.html`);
    await page.waitForTimeout(300);

    await evaluateContentScriptBundle(page, extensionId);
    await evaluateContentScriptBundle(page, extensionId);
    await evaluateContentScriptBundle(page, extensionId);

    const record = await readCsRecord(page);
    expect(record!.installs).toBe(3);
    expect(record!.listeners).toBe(1);
    expect(record!.alive).toBe(true);
  });
});
