// entrypoints/content.ts
//
// Content script registered on <all_urls>. CONV-02 + SPA-02:
//   - CLIP_TAB / RECAPTURE → waitForDomStable + serializeDom(mode), respond with HTML envelope.
//   - GET_LAST_MODE → return the last-used capture mode for this origin.
//   - GET_SELECTION → lightweight selection-range serialize (used by context menus, plan 07).
//
// Mode persistence is per-origin via chrome.storage.local under key
// `clipper:mode:<origin>` (CONV-02 last-used per origin).
//
// Phase 4 plan-13 (gap closure NEW-01):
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

import { waitForDomStable } from '@/lib/dom/waitForDomStable';
import { serializeDom, type CaptureMode } from '@/lib/dom/serializeDom';
import { loadLastMode, saveLastMode } from '@/lib/dom/captureMode';

export default defineContentScript({
  matches: ['<all_urls>'],
  async main(_ctx) {
    // ALL browser.* calls inside main() — never at module top level (Pitfall 8)
    browser.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      // Async response pattern: handler returns Promise → sendResponse called when promise resolves
      (async () => {
        try {
          if (msg?.type === 'CLIP_TAB' || msg?.type === 'RECAPTURE') {
            const requestedMode: CaptureMode | undefined = msg.mode;
            const mode: CaptureMode = requestedMode ?? (await loadLastMode(location.origin));
            // With option-2 commands.ts (Phase 4 plan-13), shortcut-driven
            // CLIP_TAB envelopes carry the SW-resolved value (loadLastMode
            // result), so this save-back is a no-op overwrite of the same
            // value — preserving the user's just-flipped popup intent.
            // Manual-popup flows (where the popup sends an explicit mode)
            // continue to behave as before.
            if (requestedMode) await saveLastMode(location.origin, requestedMode);

            await waitForDomStable({ quietMs: 600, timeoutMs: 4000 });
            const html = serializeDom(mode);

            sendResponse({
              ok: true,
              html,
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
