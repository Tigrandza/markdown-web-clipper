// UI-03: keyboard shortcuts router
// Command IDs match wxt.config.ts manifest.commands keys.
//
// Phase 2 extension (plan 02-07): clip_default now resolves the per-origin
// last-used destination via loadLastDest (D-06 + D-34) instead of
// hard-coding download. The clip_selection shortcut continues to use
// download (selection clips are explicit one-shot saves, not destination
// inference; matches the menu copy of "Save selection as Markdown").
//
// Phase 4 plan-13 (gap closure NEW-01):
// clip_default and copy_default now resolve the per-origin LAST-USED CAPTURE
// MODE via loadLastMode(origin) and forward the resolved value in the
// CLIP_TAB / runClipPipeline envelope (option 2 — resolve-and-forward). The
// previous shape hardcoded the auto mode here, which broke the post-toast
// Full-Page-mode → keyboard-shortcut → empty-.md flow on low-content pages.
// content.ts's existing save-back path becomes a no-op overwrite of the
// same value, preserving the user's just-flipped popup intent.
// clip_selection is unchanged (selection clips are mode-locked to selection).
//
// quick-260928-u9o: copy_default counts toward the review ask itself (it does
// not use runClipPipeline); clip_default / clip_selection count inside
// runClipPipeline, so they must add no count here.

import { runClipPipeline, copyToClipboardViaOffscreen } from './contextMenus';
import { recordHeadlessClipSuccess } from './reviewPrompt';
import { ensureOffscreenDocument, sendToOffscreen } from './offscreen';
import { appendLog } from '@/lib/debug/ringBuffer';
import { loadLastDest, type Destination } from '../../src/lib/destinations/lastUsed';
import { getImageMode } from '../../src/lib/images/modes';
import { sendToTabWithInjection } from '../../src/lib/messages/sendToTabWithInjection';
import { loadLastMode } from '@/lib/dom/captureMode';
import { resolveTemplateForDispatch } from '@/lib/templates/dispatch';
import { resolveSiteRuleForDispatch } from '@/lib/site-rules/dispatch';

export async function handleCommand(command: string): Promise<void> {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;

    switch (command) {
      case 'clip_default': {
        // Alt+Shift+C: clip with the per-origin last-used destination (D-06)
        // AND the per-origin last-used capture mode (Phase 4 plan-13 NEW-01
        // fix). Both helpers fall back to a sensible default for missing
        // origins / unset storage, so the unconditional call shape is safe.
        const origin = safeOrigin(tab.url ?? '');
        const dest: Destination = origin ? await loadLastDest(origin) : 'download';
        const mode = await loadLastMode(origin);
        await runClipPipeline(tab.id, mode, dest);
        return;
      }
      case 'copy_default': {
        // Alt+Shift+M: copy MD to clipboard via offscreen execCommand (DEST-02
        // keyboard path). Phase 4 plan-13 NEW-01 fix — same per-origin mode
        // resolution as clip_default; pre-fix the mode was hardcoded on both
        // the CLIP_TAB and PROCESS_HTML envelopes.
        const origin = safeOrigin(tab.url ?? '');
        const mode = await loadLastMode(origin);
        const capture: any = await sendToTabWithInjection(tab.id, { type: 'CLIP_TAB', mode });
        if (!capture?.ok) return;
        // quick-260915-d2v: PROCESS_HTML is answered only by the offscreen
        // document. On a cold service worker, or any time after Chrome's 60s
        // idle close, no offscreen document is alive and the send below
        // rejects with "Could not establish connection". index.ts dispatches
        // this handler with `void handleCommand(command)`, so that rejection
        // was swallowed and Alt+Shift+M silently did nothing. runClipPipeline
        // has always created the document at this exact point; the copy path
        // was the one dispatch site that never did.
        await ensureOffscreenDocument();
        const imageMode = await getImageMode();
        // Phase 07.1 plan-03 — copy_default is the fourth PROCESS_HTML dispatch
        // site and, like the context-menu one, sent no templateId at all. Same
        // fix: auto-pick from the capture url so an Alt+Shift+M copy of a
        // conversation is AI-chat-shaped rather than silently Article-shaped.
        const dispatchTemplate = await resolveTemplateForDispatch(capture.url);
        const processed: any = await sendToOffscreen({
          type: 'PROCESS_HTML',
          html: capture.html,
          url: capture.url,
          mode,
          imageMode,
          templateId: dispatchTemplate.templateId,
          ...(dispatchTemplate.template
            ? { template: dispatchTemplate.template }
            : {}),
          // quick-261102-2ew — site rule for the capture url (see site-rules/dispatch.ts).
          ...(await resolveSiteRuleForDispatch(capture.url)),
        });
        if (!processed?.ok) return;
        const copied = await copyToClipboardViaOffscreen(processed.markdown);
        if (!copied) return;
        // quick-260928-u9o — this path does not go through runClipPipeline,
        // so it counts here, and only after the offscreen copy was confirmed.
        await recordHeadlessClipSuccess(tab.id);
        return;
      }
      case 'clip_selection':
        // Alt+Shift+X: clip current selection. Selection clips are explicit
        // one-shot saves; don't honor last-used destination (matches the
        // 'save-selection' context-menu item which always downloads). Mode is
        // locked to selection — Phase 4 plan-13 fix does NOT touch this path.
        await runClipPipeline(tab.id, 'selection', 'download');
        return;
      // _execute_action is handled by Chrome itself (opens the popup)
    }
  } catch (err) {
    // quick-260915-d2v: index.ts dispatches this handler with
    // `void handleCommand(command)`, so anything thrown here used to vanish
    // without a trace — the shortcut just did nothing. The ring-buffer entry
    // is the signal now; it surfaces in Settings -> Advanced. Structural
    // metadata only: the buffer is user-readable and user-copyable, so no
    // page-derived value (captured html, page url, markdown) may enter it.
    try {
      await appendLog({
        level: 'error',
        message: 'keyboard command handler failed',
        context: {
          command,
          error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
        },
      });
    } catch {
      // Writing the log itself hits chrome.storage.local and can fail. It must
      // never become the unhandled rejection this catch exists to eliminate.
    }
  }
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}
