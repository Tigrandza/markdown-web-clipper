// entrypoints/popup/components/useResaveDispatchers.ts
//
// Quick-260526-1ck Task 4b — Re-save dispatcher hook extracted from
// SharedEditorCore so the new edit-page rail's SaveRailCard (Task 4b)
// shares the same handler chain. This is a refactor extraction, NOT a
// behavior change: SharedEditorCore consumes this hook AND the
// SaveRailCard consumes it; both render the same handler against the
// same store (via useClipperStore).
//
// Free edition: the Gist destination is Pro and is absent here, and the
// Pro-only colocated image mode is absent — so the Re-save set is
// vault / download / copy / obsidian only.
//
// Rationale (advisor): copy-pasting handleResaveVault/Copy/Download/Obsidian
// into the rail would create a divergence trap (vault permission dance, the
// `Clippings/` prefix preservation, the post-success toast labels — all
// duplicated). A hook keeps the single source of truth.
//
// What the hook returns:
//   - busy: boolean — true while ANY of the 4 Re-save flows is in-flight
//   - resave: () => Promise<void> — routes to the right handler based on
//             the store's current lastDestination (download by default)
//   - isYamlValid: () => boolean — gate predicate (same as the prior
//             closure in SharedEditorCore)
//   - resaveLabel: localized button label ("Re-save to Vault" / "Re-copy" /
//             "Save new copy" / "Re-open in Obsidian")
//   - resaveIcon: typeof lucide icon component to render alongside the label
//   - disabled: boolean — busy || !isYamlValid() || !mdDraft

import { useState } from 'react';
import {
  Copy,
  Download,
  FolderOpen,
  Gem,
} from 'lucide-react';
import { toast } from 'sonner';
import { useClipperStore } from '../storeContext';
import { parseAndValidate } from '@/lib/yaml/parse';
import {
  dispatchCopy,
  dispatchDownload,
  dispatchObsidian,
  dispatchVaultSave,
} from '@/lib/destinations/dispatch';
import {
  buildObsidianClipboardUri,
  buildObsidianDispatch,
} from '@/lib/destinations/obsidian';
import { isFsaPersistentSupported } from '@/lib/vault/featureCheck';
import { shouldFallback } from '@/lib/destinations/obsidianThreshold';
import { delay } from '@/lib/utils/delay';
import { getActiveVault } from '@/lib/vault/store';
import { sanitizeFilename } from '@/lib/utils/filename';
// Phase 7 plan 07-02 (D-38) — count a Re-save as a successful clip. Wired
// ONLY on the paths the service worker cannot see: vault (SAVE_TO_VAULT is
// handled by the offscreen document) and clipboard (writeText happens right
// here in the page). Download routes through the SW's DOWNLOAD_MARKDOWN
// handler, which already increments — adding a call here too would
// double-count it.
import { recordSuccessfulClip } from '@/lib/review/counter';
import type { Destination } from '@/lib/destinations/lastUsed';
import type { ImageRef } from '@/lib/messages/types';
import { safariSaveToast } from '@/lib/utils/safariSaveToast';

type ResaveKey = Destination;

const LABELS: Record<ResaveKey, { icon: typeof FolderOpen; labelKey: string }> = {
  vault: { icon: FolderOpen, labelKey: 'ui_re_save_to_vault' },
  copy: { icon: Copy, labelKey: 'ui_re_copy' },
  obsidian: { icon: Gem, labelKey: 'ui_re_open_in_obsidian' },
  download: { icon: Download, labelKey: 'ui_save_new_copy' },
};

export interface ResaveDispatchers {
  busy: boolean;
  disabled: boolean;
  resave: () => Promise<void>;
  resaveLabel: string;
  resaveIcon: typeof FolderOpen;
  activeKey: ResaveKey;
}

export function useResaveDispatchers(): ResaveDispatchers {
  const [busy, setBusy] = useState(false);

  const mdDraft = useClipperStore((s) => s.mdDraft);
  const yamlDraft = useClipperStore((s) => s.yamlDraft);
  const includeFrontmatter = useClipperStore((s) => s.includeFrontmatter);
  const lastDestination = useClipperStore((s) => s.lastDestination);
  const originalSavedFilename = useClipperStore(
    (s) => s.originalSavedFilename,
  );
  const vault = useClipperStore((s) => s.vault);
  const imageMode = useClipperStore((s) => s.imageMode);
  const setStatus = useClipperStore((s) => s.setStatus);

  function isYamlValid(): boolean {
    if (!includeFrontmatter) return true;
    if (yamlDraft.trim() === '') return true;
    return parseAndValidate(yamlDraft).ok;
  }

  function assembleMarkdown(body: string): string {
    if (!includeFrontmatter || yamlDraft.trim() === '') return body;
    return `${yamlDraft}\n${body}`;
  }

  async function handleResaveVault() {
    if (!isYamlValid() || !mdDraft) return;
    if (!vault.configured || !originalSavedFilename) {
      toast.error(chrome.i18n.getMessage('toast_original_fsa_save_not_found'));
      return;
    }
    setBusy(true);
    setStatus({ kind: 'saving' });
    try {
      const row = await getActiveVault();
      if (!row) {
        toast.error(chrome.i18n.getMessage('toast_vault_not_configured'));
        return;
      }
      const state = await row.handle.queryPermission({ mode: 'readwrite' });
      if (state !== 'granted') {
        const result = await row.handle.requestPermission({
          mode: 'readwrite',
        });
        if (result !== 'granted') {
          toast.error(chrome.i18n.getMessage('toast_vault_access_denied'));
          return;
        }
      }

      const md = assembleMarkdown(mdDraft);
      const res = await dispatchVaultSave({
        markdown: md,
        title: '',
        filename: originalSavedFilename,
        vaultId: row.id,
        imageMode,
        images: [] as ImageRef[],
      });
      if (!res.ok) {
        toast.error(
          res.error?.message ?? chrome.i18n.getMessage('toast_re_save_failed'),
        );
        return;
      }
      setStatus({ kind: 'success' });
      // D-38 — confirmed vault write. After the !res.ok early-return above,
      // so a failed save never increments.
      await recordSuccessfulClip();
      toast.success(
        chrome.i18n.getMessage('toast_re_saved_as', [
          res.filename ?? originalSavedFilename,
        ]),
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : chrome.i18n.getMessage('toast_re_save_failed'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleResaveCopy() {
    if (!isYamlValid() || !mdDraft) return;
    setBusy(true);
    setStatus({ kind: 'saving' });
    try {
      const md = assembleMarkdown(mdDraft);
      const res = await dispatchCopy(md);
      if (!res.ok) {
        toast.error(
          res.error?.message ?? chrome.i18n.getMessage('toast_copy_failed'),
        );
        return;
      }
      setStatus({ kind: 'success' });
      // D-38 — clipboard write confirmed (dispatchCopy resolved ok).
      await recordSuccessfulClip();
      toast.success(chrome.i18n.getMessage('toast_re_copied_to_clipboard'));
    } finally {
      setBusy(false);
    }
  }

  async function handleResaveDownload() {
    if (!isYamlValid() || !mdDraft) return;
    setBusy(true);
    setStatus({ kind: 'saving' });
    try {
      const md = assembleMarkdown(mdDraft);
      // D-03 "Save new copy": Chrome's conflictAction:'uniquify' will
      // append -2/-3 if the original filename collides on disk. The
      // background DOWNLOAD_MARKDOWN handler accepts a raw stem; strip
      // the .md extension if originalSavedFilename happens to be a
      // vault-relative path with the suffix.
      let stem = originalSavedFilename ?? 'clipped-page';
      if (stem.startsWith('Clippings/')) stem = stem.slice('Clippings/'.length);
      if (stem.endsWith('.md')) stem = stem.slice(0, -3);
      stem = sanitizeFilename(stem);
      const res = await dispatchDownload({ markdown: md, filename: stem });
      if (!res.ok) {
        toast.error(
          res.error?.message ?? chrome.i18n.getMessage('toast_download_failed'),
        );
        return;
      }
      setStatus({ kind: 'success' });
      const safariToast =
        import.meta.env.SAFARI &&
        safariSaveToast({ savedTo: res.savedTo, filename: res.savedFilename });
      if (safariToast) {
        toast.success(safariToast);
        return;
      }
      toast.success(
        chrome.i18n.getMessage('toast_saved_new_copy', [
          res.filename ? ` as ${res.filename}.md` : '',
        ]),
      );
    } finally {
      setBusy(false);
    }
  }

  // quick-260526-239: persist mdDraft before reopening. Pre-fix this
  // handler only dispatched obsidian://open with the original filename,
  // silently discarding any edits the user made on the Edit tab. The new
  // implementation mirrors ClipTab.handleObsidian (ClipTab.tsx:1175-1333)
  // size-tree: short clips re-emit obsidian://new?content=<edited> via
  // buildObsidianDispatch; long clips run the gesture-bound permission
  // dance, SAVE_TO_VAULT with overwriteExact, wait 250 ms for Obsidian's
  // watcher, then obsidian://open?file=<savedAs>.
  async function handleResaveObsidian() {
    if (!isYamlValid() || !mdDraft) return;

    // Compute the final markdown + size-class up front. Both branches read
    // these. fileHint is the LEAF name (no `Clippings/` prefix, no `.md`)
    // — for the short path `file=` is just Obsidian's filename suggestion
    // for the new note; the long path threads `fsaSavedPath` instead.
    const finalMd = assembleMarkdown(mdDraft);
    let fileHint = originalSavedFilename ?? 'clipped-page';
    if (fileHint.startsWith('Clippings/')) {
      fileHint = fileHint.slice('Clippings/'.length);
    }
    if (fileHint.endsWith('.md')) fileHint = fileHint.slice(0, -3);

    const isLong = shouldFallback(finalMd, undefined, fileHint);

    // P2 Firefox (quick-261031-3nw): no folder vault, so a long clip goes
    // to Obsidian through the clipboard, as on the first clip (ClipTab
    // handleObsidianWithoutVault).
    if (isLong && !isFsaPersistentSupported()) {
      setBusy(true);
      setStatus({ kind: 'saving' });
      try {
        await navigator.clipboard.writeText(finalMd);
        const res = await dispatchObsidian(buildObsidianClipboardUri(fileHint));
        if (!res.ok) {
          toast.error(
            res.error?.message ??
              chrome.i18n.getMessage('toast_obsidian_open_failed'),
          );
          return;
        }
        setStatus({ kind: 'success' });
        await recordSuccessfulClip();
        toast.success(chrome.i18n.getMessage('toast_re_opened_in_obsidian'));
      } finally {
        setBusy(false);
      }
      return;
    }

    // Long-path precondition. Match handleResaveVault's early-return:
    // toast + return BEFORE setBusy so busy doesn't stick if we exit.
    if (isLong && (!vault.configured || !originalSavedFilename)) {
      toast.error(chrome.i18n.getMessage('toast_original_fsa_save_not_found'));
      return;
    }

    setBusy(true);
    setStatus({ kind: 'saving' });
    try {
      if (!isLong) {
        // Short-clip branch — direct path-1 dispatch. The URI carries the
        // edited content; Obsidian creates a NEW note (uniquifying the
        // leaf when it already exists). This is the accepted trade-off
        // per D-01: the first-clip short path never wrote to disk, so we
        // have no exact-overwrite handle to thread through here.
        // NOTE: vault param intentionally omitted (matches
        // ClipTab.tsx:1199 — the FSA handle's `name` is the folder leaf
        // the user picked, NOT the Obsidian vault name).
        const dispatch = buildObsidianDispatch({
          content: finalMd,
          file: fileHint,
          fsaConfigured: vault.configured,
        });
        const res = await dispatchObsidian(dispatch.uri);
        if (!res.ok) {
          toast.error(
            res.error?.message ??
              chrome.i18n.getMessage('toast_obsidian_open_failed'),
          );
          return;
        }
        setStatus({ kind: 'success' });
        // D-38 — short-clip obsidian:// dispatch confirmed. OBSIDIAN_OPEN
        // is relayed by the SW but the SW does NOT increment for it (the
        // long branch below pairs it with a SAVE_TO_VAULT, so counting in
        // the SW would double-count that path); the popup owns this one.
        await recordSuccessfulClip();
        toast.success(chrome.i18n.getMessage('toast_re_opened_in_obsidian'));
        return;
      }

      // Long-clip branch — SAVE_TO_VAULT (overwriteExact), 250ms wait,
      // then obsidian://open?file=<savedAs>. Mirrors ClipTab.tsx:1265-1333.
      //
      // Permission dance — IDENTICAL shape to handleResaveVault above.
      // Click-bound: queryPermission MUST follow getActiveVault with no
      // intervening await (other than getActiveVault itself) or transient
      // activation drops and the dance fails. Do not refactor / extract.
      const row = await getActiveVault();
      if (!row) {
        toast.error(chrome.i18n.getMessage('toast_vault_not_configured'));
        return;
      }
      const state = await row.handle.queryPermission({ mode: 'readwrite' });
      if (state !== 'granted') {
        const result = await row.handle.requestPermission({
          mode: 'readwrite',
        });
        if (result !== 'granted') {
          toast.error(chrome.i18n.getMessage('toast_vault_access_denied'));
          return;
        }
      }

      const saveRes = await dispatchVaultSave({
        markdown: finalMd,
        title: '',
        filename: originalSavedFilename!,
        vaultId: row.id,
        imageMode,
        // Re-save contract: empty images skips orphan cleanup. The popup
        // post-Edit-tab doesn't carry image refs in scope, and the offscreen
        // handler treats `images: []` as "leave attachments alone."
        images: [] as ImageRef[],
      });
      if (!saveRes.ok) {
        toast.error(
          saveRes.error?.message ??
            chrome.i18n.getMessage('toast_re_save_failed'),
        );
        return;
      }

      // quick-260524-ve3: yield ~250 ms for Obsidian's chokidar/fsevents
      // vault watcher to index the .md we just wrote BEFORE we dispatch
      // obsidian://open?file=<savedAs> (which is an INDEX lookup, not a
      // filesystem scan). Without this, first-clip on macOS racey-fails
      // with "File '<name>.md' not found" and Obsidian uniquifies the
      // file on the retry (`-1.md`, `-2.md`, ...). DO NOT REMOVE as
      // "dead code" — the delay is doing real work even though it looks
      // like a no-op. See: src/lib/destinations/vault.ts post-write
      // visibility check (Task 1) which already confirmed the FSA layer
      // sees the file; the delay is for Obsidian's watcher, not FSA.
      await delay(250);

      const finalDispatch = buildObsidianDispatch({
        content: finalMd,
        file: fileHint,
        fsaConfigured: true,
        // dispatchVaultSave returns DispatchResult.filename = savedAs.
        fsaSavedPath: saveRes.filename,
      });
      const openRes = await dispatchObsidian(finalDispatch.uri);
      if (!openRes.ok) {
        toast.error(
          openRes.error?.message ??
            chrome.i18n.getMessage('toast_obsidian_open_failed'),
        );
        return;
      }
      setStatus({ kind: 'success' });
      // D-38 — long-clip path: ONE increment for the whole
      // SAVE_TO_VAULT → obsidian://open sequence, not one per step.
      await recordSuccessfulClip();
      toast.success(chrome.i18n.getMessage('toast_re_opened_in_obsidian'));
    } catch (err) {
      // buildObsidianDispatch throws synchronously on caller-contract
      // violations (long-path without fsaConfigured + fsaSavedPath). In
      // production we precondition both, so this is purely a defensive
      // surface — still funnel to the user-visible Obsidian failure toast.
      toast.error(
        err instanceof Error
          ? err.message
          : chrome.i18n.getMessage('toast_obsidian_open_failed'),
      );
    } finally {
      setBusy(false);
    }
  }

  // Pick handler + label by lastDestination. Default to download when
  // unknown (e.g. a Phase 1/2 popup that didn't yet record one).
  const activeKey: ResaveKey = lastDestination ?? 'download';
  const { icon: resaveIcon, labelKey } = LABELS[activeKey];
  // The Destination union is { download | copy | vault | obsidian } so the
  // chain is exhaustive (download is the default-last).
  const resave =
    activeKey === 'vault'
      ? handleResaveVault
      : activeKey === 'copy'
        ? handleResaveCopy
        : activeKey === 'obsidian'
          ? handleResaveObsidian
          : handleResaveDownload;

  const disabled = busy || !isYamlValid() || !mdDraft;

  return {
    busy,
    disabled,
    resave,
    resaveLabel: chrome.i18n.getMessage(labelKey),
    resaveIcon,
    activeKey,
  };
}
