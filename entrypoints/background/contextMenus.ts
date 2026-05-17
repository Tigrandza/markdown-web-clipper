// SPA-03 + SPA-04: page / selection / link / image context menus
//
// Phase 2 extension (plan 02-07):
// - runClipPipeline now takes `destination: Destination` instead of a binary
//   download:boolean. Branches on the 4 destinations from D-05/D-06:
//     'download' → existing chrome.downloads path
//     'copy'     → existing offscreen execCommand path
//     'vault'    → SAVE_TO_VAULT via offscreen (D-03 NEEDS_REPROMPT path
//                  surfaces transparently); falls back to download when no
//                  vault is configured (Chrome 122+ or vault not picked yet)
//     'obsidian' → buildObsidianDispatch (plan 02-06) → tabs.update.
//                  Long-clip + clipboard-fallback (D-08) path: write the
//                  markdown to clipboard via offscreen first, then navigate.
//                  Long-clip + FSA-fallback path: SAVE_TO_VAULT first, then
//                  navigate to obsidian://open?file=<saved>.
// - Context-menu 'clip-page' handler resolves the per-origin last-used
//   destination via loadLastDest (D-06 + D-34), so right-click clips honor
//   the user's most recent choice without spawning a sub-menu.
// - After every successful clip, saveLastDest persists the destination so
//   the next invocation infers the right default.

import { sanitizeFilename } from '../../src/lib/utils/filename';
import { ensureOffscreenDocument } from './offscreen';
import {
  loadLastDest,
  saveLastDest,
  type Destination,
} from '../../src/lib/destinations/lastUsed';
import { buildObsidianDispatch } from '../../src/lib/destinations/obsidian';
import { shouldFallback } from '../../src/lib/destinations/obsidianThreshold';
import { getActiveVault } from '../../src/lib/vault/store';
import { getImageMode } from '../../src/lib/images/modes';
import { sendToTabWithInjection } from '../../src/lib/messages/sendToTabWithInjection';

export function setupContextMenus(): void {
  browser.contextMenus.removeAll(() => {
    browser.contextMenus.create({ id: 'clip-page', title: 'Clip page as Markdown', contexts: ['page'] });
    browser.contextMenus.create({ id: 'copy-selection', title: 'Copy selection as Markdown', contexts: ['selection'] });
    browser.contextMenus.create({ id: 'save-selection', title: 'Save selection as Markdown', contexts: ['selection'] });
    browser.contextMenus.create({ id: 'copy-link', title: 'Copy link as Markdown', contexts: ['link'] });
    browser.contextMenus.create({ id: 'copy-image', title: 'Copy image as Markdown', contexts: ['image'] });
  });
}

export async function handleContextMenuClick(
  info: Browser.contextMenus.OnClickData,
  tab: Browser.tabs.Tab | undefined,
): Promise<void> {
  switch (info.menuItemId) {
    case 'clip-page': {
      // D-34 + D-06: 'Clip page' uses the last-used destination for this
      // origin. Page URL is the canonical source for the origin (info.pageUrl
      // is always the top-frame URL, never the iframe).
      if (tab?.id == null) return;
      const origin = safeOrigin(info.pageUrl ?? tab.url ?? '');
      const dest: Destination = origin
        ? await loadLastDest(origin)
        : 'download';
      await runClipPipeline(tab.id, 'auto', dest);
      return;
    }
    case 'copy-selection':
      // Selection clips: copy is the explicit destination (per the menu
      // label); D-34 only governs the 'clip-page' default.
      if (tab?.id != null) await runClipPipeline(tab.id, 'selection', 'copy');
      return;
    case 'save-selection':
      // Selection clips: save uses Phase 1 download path (Phase 2 vault
      // save for selection clips is out of scope; selection mode bypasses
      // the image pipeline per Reframing 3 anyway).
      if (tab?.id != null) await runClipPipeline(tab.id, 'selection', 'download');
      return;
    case 'copy-link': {
      // SPA-04: link → [text](url) directly without offscreen pipeline
      const text = info.linkUrl ?? '';
      const md = `[${(info.selectionText || info.linkUrl || '').replace(/]/g, '\\]')}](${text})`;
      await copyToClipboardViaOffscreen(md);
      return;
    }
    case 'copy-image': {
      // SPA-04: image → ![alt](url)
      const md = `![image](${info.srcUrl ?? ''})`;
      await copyToClipboardViaOffscreen(md);
      return;
    }
  }
}

/**
 * Run the capture → process → dispatch pipeline. `destination` selects the
 * final action; the capture + offscreen-process steps are identical across
 * destinations.
 *
 * Re-exported for keyboard-shortcut handler (commands.ts) which performs the
 * same destination-resolution dance for `clip_default` (D-06 / D-34).
 */
export async function runClipPipeline(
  tabId: number,
  mode: 'auto' | 'full-page' | 'selection',
  destination: Destination,
): Promise<void> {
  const captureMsgType = mode === 'selection' ? 'GET_SELECTION' : 'CLIP_TAB';
  // Use sendToTabWithInjection so the SW-initiated path (right-click /
  // keyboard) recovers from "extension reloaded with tab already open"
  // by programmatically injecting the CS and retrying once.
  const capture: any = await sendToTabWithInjection(tabId, { type: captureMsgType, mode });
  if (!capture?.ok) return; // error already returned to caller via envelope
  await ensureOffscreenDocument();
  const imageMode = await getImageMode();
  const processed: any = await browser.runtime.sendMessage({
    type: 'PROCESS_HTML',
    html: capture.html,
    url: capture.url,
    mode,
    imageMode,
  });
  if (!processed?.ok) return;

  const title = capture.title || processed.title || 'clipped-page';
  const origin = safeOrigin(capture.url);

  switch (destination) {
    case 'download':
      await downloadMarkdown(processed.markdown, title);
      break;

    case 'copy':
      await copyToClipboardViaOffscreen(processed.markdown);
      break;

    case 'vault': {
      // No vault → fall back to download. The popup-driven vault flow can
      // pick a folder mid-flight via showDirectoryPicker (gesture-bound);
      // SW-initiated flows (keyboard / context menu) cannot, so we degrade
      // gracefully rather than failing silently.
      const vault = await getActiveVault();
      if (!vault) {
        await downloadMarkdown(processed.markdown, title);
        // TODO(02-08): surface a toast via chrome.notifications when popup is
        // closed — D-04 / D-07 path. Not implementable here without a
        // notifications permission expansion (PRIV-01 preserved per plan).
        break;
      }
      await ensureOffscreenDocument();
      // Free edition: co-located image-on-disk mode removed, so no
      // per-image filenames are produced — images is always empty here.
      await browser.runtime.sendMessage({
        type: 'SAVE_TO_VAULT',
        markdown: processed.markdown,
        title,
        vaultId: vault.id,
        // imageMode is a placeholder for SW-initiated paths — the offscreen
        // handler embeds image data inline during PROCESS_HTML.
        imageMode: 'reference',
        images: [],
      });
      break;
    }

    case 'obsidian': {
      const vault = await getActiveVault();

      // Pre-flight the size probe so we can decide whether to SAVE first.
      // Per buildObsidianDispatch's defensive fall-through, calling it
      // without a fsaSavedPath returns 'clipboard-fallback' even when
      // fsaConfigured=true — which made the SW-initiated long+FSA path
      // unreachable in plan 02-07. Fix (02-08): pre-flight the threshold,
      // and if a vault is configured AND content needs to fall back, do
      // SAVE_TO_VAULT FIRST so we can hand the saved path back into
      // buildObsidianDispatch.
      const needsFallback = shouldFallback(processed.markdown, vault?.name, title);
      if (vault && needsFallback) {
        await ensureOffscreenDocument();
        // Free edition: co-located removed — no per-image filenames.
        const saved: any = await browser.runtime.sendMessage({
          type: 'SAVE_TO_VAULT',
          markdown: processed.markdown,
          title,
          vaultId: vault.id,
          imageMode: 'reference',
          images: [],
        });
        if (!saved?.ok) break;
        const finalDispatch = buildObsidianDispatch({
          content: processed.markdown,
          file: title,
          // vault param omitted — FSA handle.name is NOT the Obsidian vault
          // name; passing it produces "Vault not found" when the names
          // differ. Without vault=, Obsidian uses the active vault.
          fsaConfigured: true,
          fsaSavedPath: saved.savedAs,
        });
        await browser.tabs.update({ url: finalDispatch.uri });
        break;
      }

      // No vault, OR short clip — let buildObsidianDispatch pick between
      // 'short' (≤8k chars) and 'clipboard-fallback' (long + no vault).
      // vault param omitted — see note in the FSA branch above.
      const dispatch = buildObsidianDispatch({
        content: processed.markdown,
        file: title,
        fsaConfigured: !!vault,
      });
      if (dispatch.needsClipboardWrite) {
        // Long-clip + no FSA: clipboard handoff to Obsidian Advanced URI.
        await copyToClipboardViaOffscreen(processed.markdown);
      }
      await browser.tabs.update({ url: dispatch.uri });
      break;
    }
  }

  // Persist the destination (D-06) so the next clip from this origin uses
  // it as the default. Only persists for the destinations the user actually
  // exercises through this code path — link/image context-menu items are
  // explicit one-off actions that don't update the inferred default.
  if (origin) await saveLastDest(origin, destination);
}

export async function copyToClipboardViaOffscreen(text: string): Promise<void> {
  await ensureOffscreenDocument();
  await browser.runtime.sendMessage({ type: 'COPY_TO_CLIPBOARD', text });
}

export async function downloadMarkdown(markdown: string, rawTitle: string): Promise<void> {
  // DEST-01: data: URL approach — blob URLs created in a SW context are not
  // accessible by chrome.downloads (SW context isolation in MV3), so we
  // encode the content directly as a base64 data URL which always works.
  const filename = (sanitizeFilename(rawTitle) || 'clipped-page') + '.md';
  const base64 = btoa(unescape(encodeURIComponent(markdown)));
  await browser.downloads.download({
    url: `data:text/markdown;base64,${base64}`,
    filename,
    conflictAction: 'uniquify',
  });
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}
