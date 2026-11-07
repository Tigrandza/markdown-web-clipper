// src/lib/destinations/dispatch.ts
//
// Phase 3 plan-05: shared destination dispatchers used by Edit-tab Re-save.
//
// ClipTab continues to inline its own dispatch logic for now (refactor
// opportunity post-Phase-3 — keeping ClipTab untouched is an explicit scope
// boundary in the plan). The shape mirrors the existing ClipTab handlers'
// tails verbatim: send the {type:...} envelope via browser.runtime, await,
// translate the response into a DispatchResult.
//
// Edit-tab Re-save semantics (D-01 + D-03):
//   - dispatchVaultSave  → SAVE_TO_VAULT with overwriteExact set (true
//     overwrite per RESEARCH Pitfall 8). The popup is responsible for
//     running the gesture-bound permission dance BEFORE calling this.
//   - dispatchObsidian   → OBSIDIAN_OPEN (re-emit obsidian://open?file=...).
//   - dispatchDownload   → DOWNLOAD_MARKDOWN (Chrome's
//     conflictAction:'uniquify' adds -2/-3 suffix on filename clash; this
//     is the documented "Save new copy" semantics for Re-save).
//   - dispatchCopy       → navigator.clipboard.writeText. Sync click
//     handler context (Edit tab Re-save IS click-driven), so the popup
//     path is preferred over an offscreen execCommand round-trip.

import { browser } from 'wxt/browser';
import type { ImageMode, ImageRef } from '@/lib/messages/types';
import type { SafariSaveResult } from '@/lib/utils/safariSave';

export interface DispatchResult {
  ok: boolean;
  /** Vault-relative or download filename — populated on success when applicable. */
  filename?: string;
  /** P3 Safari: where a download went, and the name it was saved under. */
  savedTo?: SafariSaveResult['savedTo'];
  savedFilename?: string;
  error?: { message: string; code?: string };
}

/**
 * SAVE_TO_VAULT — Edit-tab Re-save semantics.
 *
 * `filename` is the leaf filename (incl. `.md`) captured at first save
 * (RESEARCH Pitfall 8). It's threaded through as `overwriteExact` so
 * `saveToVault` skips `uniquifyName` + orphan cleanup and writes the .md
 * to the exact pre-existing path. The Clippings/ prefix is stripped here
 * because the schema's `overwriteExact` field is the bare leaf.
 *
 * Caller is responsible for running the gesture-bound permission dance
 * (`getActiveVault` → `queryPermission` → conditional `requestPermission`
 * → conditional `showDirectoryPicker`) BEFORE invoking this — by the time
 * we hit `browser.runtime.sendMessage`, any cross-context awaits have
 * dropped the user-activation flag.
 */
export async function dispatchVaultSave(args: {
  markdown: string;
  title: string;
  /** Original saved filename, e.g. 'Article.md' or 'Clippings/Article.md'. */
  filename: string;
  vaultId: string;
  imageMode: ImageMode;
  images: ImageRef[];
}): Promise<DispatchResult> {
  // Strip the 'Clippings/' prefix if present — the offscreen handler's
  // overwriteExact contract is the bare leaf filename. The popup store
  // currently persists the full vault-relative path (`Clippings/Article.md`)
  // because that's what `saveToVault` returned at first-save time.
  const exact = args.filename.startsWith('Clippings/')
    ? args.filename.slice('Clippings/'.length)
    : args.filename;

  const res = (await browser.runtime.sendMessage({
    type: 'SAVE_TO_VAULT',
    markdown: args.markdown,
    title: args.title,
    vaultId: args.vaultId,
    imageMode: args.imageMode,
    images: args.images,
    overwriteExact: exact,
  })) as
    | { ok: true; savedAs: string; attachmentsRel: string; imagesWritten: number }
    | { ok: false; error: { message: string; code?: string } }
    | undefined;
  if (!res) return { ok: false, error: { message: 'No response' } };
  if (res.ok) return { ok: true, filename: res.savedAs };
  return { ok: false, error: res.error };
}

/** OBSIDIAN_OPEN — re-emit an obsidian:// URI (Edit-tab "Re-open in Obsidian"). */
export async function dispatchObsidian(uri: string): Promise<DispatchResult> {
  const res = (await browser.runtime.sendMessage({
    type: 'OBSIDIAN_OPEN',
    uri,
  })) as
    | { ok: true }
    | { ok: false; error: { message: string; code?: string } }
    | undefined;
  if (!res) return { ok: false, error: { message: 'No response' } };
  if (res.ok) return { ok: true };
  return { ok: false, error: res.error };
}

/**
 * DOWNLOAD_MARKDOWN — Edit-tab "Save new copy".
 *
 * Chrome's `chrome.downloads.download({conflictAction:'uniquify'})`
 * appends `-2` / `-3` to the filename on collision, which IS the
 * documented Re-save behavior here (D-03 — "Save new copy" wording is
 * explicit about the new-file outcome).
 */
export async function dispatchDownload(args: {
  markdown: string;
  filename: string;
}): Promise<DispatchResult> {
  const res = (await browser.runtime.sendMessage({
    type: 'DOWNLOAD_MARKDOWN',
    markdown: args.markdown,
    filename: args.filename,
  })) as
    | { ok: true }
    | { ok: false; error: { message: string } }
    | undefined;
  if (!res) return { ok: false, error: { message: 'No response' } };
  if (res.ok) {
    // P3 Safari: pass on where the file went (see safariSave.ts).
    const where = res as { savedTo?: SafariSaveResult['savedTo']; filename?: string };
    return {
      ok: true,
      filename: args.filename,
      ...(where.savedTo ? { savedTo: where.savedTo, savedFilename: where.filename } : {}),
    };
  }
  return { ok: false, error: res.error };
}

/**
 * COPY_TO_CLIPBOARD — Edit-tab "Re-copy".
 *
 * Sync `navigator.clipboard.writeText` is preferred when called from a
 * click handler (the Re-copy button click IS the activation source).
 * Falls back to a COPY_TO_CLIPBOARD message routed to the offscreen
 * `document.execCommand('copy')` path on rejection (matches Phase 2
 * ClipTab.handleCopy fallback).
 */
export async function dispatchCopy(text: string): Promise<DispatchResult> {
  try {
    await navigator.clipboard.writeText(text);
    return { ok: true };
  } catch {
    // Fall back to the offscreen execCommand path. Phase 2 popup proves
    // this works inside an extension popup even without the (deprecated)
    // sync writable; the offscreen page has document.execCommand('copy').
    try {
      const res = (await browser.runtime.sendMessage({
        type: 'COPY_TO_CLIPBOARD',
        text,
      })) as { ok: true } | { ok: false; error?: { message: string } } | undefined;
      if (!res) return { ok: false, error: { message: 'No response' } };
      if (res.ok) return { ok: true };
      return { ok: false, error: res.error ?? { message: 'Copy failed' } };
    } catch (err) {
      return {
        ok: false,
        error: { message: err instanceof Error ? err.message : String(err) },
      };
    }
  }
}
