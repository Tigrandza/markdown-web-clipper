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

import { runClipPipeline, copyToClipboardViaOffscreen } from './contextMenus';
import { loadLastDest, type Destination } from '../../src/lib/destinations/lastUsed';
import { getImageMode } from '../../src/lib/images/modes';
import { sendToTabWithInjection } from '../../src/lib/messages/sendToTabWithInjection';
import { loadLastMode } from '@/lib/dom/captureMode';

export async function handleCommand(command: string): Promise<void> {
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
      const imageMode = await getImageMode();
      const processed: any = await browser.runtime.sendMessage({
        type: 'PROCESS_HTML',
        html: capture.html,
        url: capture.url,
        mode,
        imageMode,
      });
      if (!processed?.ok) return;
      await copyToClipboardViaOffscreen(processed.markdown);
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
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}
