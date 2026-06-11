// entrypoints/content.ts
//
// Content script — RUNTIME-REGISTERED (registration: 'runtime', NO `matches`).
// quick-260604-hyh / CWS F1 Option B: the CS is NOT statically registered in
// the manifest's content_scripts array (so no `<all_urls>` install warning).
// WXT still BUNDLES this code to `content-scripts/content.js`; every clip
// entry point injects it ON-DEMAND via chrome.scripting.executeScript on the
// user's clip gesture (activeTab grant), through sendToTabWithInjection's
// connection-error recovery. The CS therefore runs ONLY on tabs the user has
// explicitly chosen to clip — restoring the activeTab-only / no-broad-host
// privacy posture PRIVACY.md + the landing page already claim.
//
// SPA-02 lifecycle: a runtime-injected isolated-world CS stays attached across
// SOFT navigations (history.pushState/replaceState — same Document, listener
// survives). A HARD navigation destroys the Document and the CS with it; the
// next clip gesture re-injects via sendToTabWithInjection's connection-error
// recovery. (Identical to pre-change behavior except the FIRST injection is now
// gesture-driven rather than at page load.)
//
// IMPORTANT (WXT trap): do NOT add a `matches` key here. Under
// registration:'runtime', WXT moves any `matches` patterns into
// host_permissions (manifest.mjs runtime branch), which re-creates the broad-
// host install warning and re-fails PRIV-01. `matches` MUST be omitted.
//
// CONV-02 + SPA-02 message contract:
//   - CLIP_TAB / RECAPTURE → captureForClip(mode), respond with HTML envelope.
//     quick-260610-097: selection mode serializes IMMEDIATELY (no DOM-stability
//     wait — the up-to-4s wait gave blur-driven SPA re-renders time to destroy
//     the selection); auto/full-page keep the wait-then-serialize order. An
//     empty selection responds ok:false code:'NO_SELECTION' instead of an
//     ok:true / html:'' envelope (which produced junk frontmatter-only .md).
//   - GET_LAST_MODE → return the last-used capture mode for this origin.
//   - GET_SELECTION → lightweight selection-range serialize (used by context menus, plan 07).
//
// Mode persistence is per-origin via chrome.storage.local under key
// `clipper:mode:<origin>` (CONV-02 last-used per origin).
//
// Phase 4 plan-13 (gap closure NEW-01 per
// .planning/debug/kbd-shortcut-empty-download-after-fullpage-fallback.md):
// the per-origin mode helpers live in src/lib/dom/captureMode.ts so the SW
// commands.ts handler and the popup ClipTab.tsx can read/write the same
// chrome.storage.local key — single source of truth across popup ⇄ SW ⇄ CS.
// Helpers MUST NOT be redefined here; import from the shared module.
//
// CRITICAL anti-patterns avoided here:
//   - Pitfall 3 (RESEARCH.md 678-684): defuddle is NEVER imported in this file.
//     The full Defuddle bundle stays in the offscreen document.
//   - Pitfall 8 (RESEARCH.md 713-718): all `browser.*` calls live inside main()
//     (or inside helper functions invoked from main()), never at module top
//     level. The shared captureMode helpers consult chrome.storage.local but
//     are only INVOKED from inside main(), so the listener wiring obeys the
//     rule.

import { captureForClip } from '@/lib/dom/captureForClip';
import { serializeDom, type CaptureMode } from '@/lib/dom/serializeDom';
import { loadLastMode, saveLastMode } from '@/lib/dom/captureMode';

export default defineContentScript({
  registration: 'runtime',
  async main(_ctx) {
    // ALL browser.* calls inside main() — never at module top level (Pitfall 8)
    browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      // Async response pattern: handler returns Promise → sendResponse called when promise resolves
      (async () => {
        try {
          if (msg?.type === 'CLIP_TAB' || msg?.type === 'RECAPTURE') {
            const requestedMode: CaptureMode | undefined = msg.mode;
            const mode: CaptureMode = requestedMode ?? (await loadLastMode(location.origin));

            // Capture FIRST (quick-260610-097): in selection mode,
            // captureForClip serializes synchronously on receipt — no awaits
            // (saveLastMode included) may run before it, or SPA re-renders
            // get a tick to destroy the selection. Auto/full-page still
            // wait for DOM stability inside captureForClip.
            const capture = await captureForClip(mode);
            if (!capture.ok) {
              sendResponse({ ok: false, error: capture.error });
              return;
            }

            // With option-2 commands.ts (Phase 4 plan-13), shortcut-driven
            // CLIP_TAB envelopes carry the SW-resolved value (loadLastMode
            // result), so this save-back is a no-op overwrite of the same
            // value — preserving the user's just-flipped popup intent.
            // Manual-popup flows (where the popup sends an explicit mode)
            // continue to behave as before. (Moved AFTER capture in
            // quick-260610-097 to remove one more await from the selection
            // window; persistence semantics unchanged.)
            if (requestedMode) await saveLastMode(location.origin, requestedMode);

            sendResponse({
              ok: true,
              html: capture.html,
              url: location.href,
              title: document.title,
              mode,
            });
            return;
          }
          if (msg?.type === 'GET_LAST_MODE') {
            sendResponse({ ok: true, mode: await loadLastMode(location.origin) });
            return;
          }
          if (msg?.type === 'GET_SELECTION') {
            // Lightweight read for context-menu selection capture (no waitForDomStable).
            // When the user invokes the selection-clip shortcut/menu with no text
            // selected, serializeDom('selection') returns '' — pre-fix, the empty
            // string flowed all the way through PROCESS_HTML and produced a 0-byte
            // .md download. Short-circuit here so runClipPipeline's existing
            // !capture?.ok early-return (contextMenus.ts:107) silently no-ops.
            // We can't surface a toast from the SW (chrome.notifications would
            // require a permission expansion PRIV-01 forbids), so a silent
            // no-op + absent-download is the user-visible signal.
            const html = serializeDom('selection');
            if (!html) {
              sendResponse({
                ok: false,
                error: { code: 'PICKER_CANCELLED', message: 'No text selected' },
              });
              return;
            }
            sendResponse({ ok: true, html, url: location.href, title: document.title });
            return;
          }
        } catch (err) {
          sendResponse({
            ok: false,
            error: {
              message: err instanceof Error ? err.message : String(err),
              stack: err instanceof Error ? err.stack : undefined,
            },
          });
        }
      })();
      return true; // keep the message channel open for async sendResponse
    });
  },
});
