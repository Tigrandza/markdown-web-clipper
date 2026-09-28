// entrypoints/popup/components/useVaultRescue.ts
//
// quick-260906-gej — finish a clip that the lapsed-grant degrade left in
// Downloads.
//
// ─── WHY THIS IS A HOOK AND NOT MORE OF ClipTab ──────────────────────────
// ClipTab.tsx is past 2,000 lines and is backlogged for decomposition (999.1).
// This is a self-contained piece of state (one stashed clip) with one action,
// so it gets its own file rather than five more closures in that component.
// It is NOT the start of that decomposition — no existing ClipTab logic moved
// here.
//
// ─── THE GESTURE CONTRACT ────────────────────────────────────────────────
// `ensureGrantedVault()` MUST be the first await in `rescue()`.
// `FileSystemHandle.requestPermission()` needs transient user activation,
// which Chrome expires ~5s after the click, and the `showDirectoryPicker`
// fall-through inside `ensureGrantedVault` cannot survive an await chain at
// all. That is why the stashed clip is read on MOUNT and held in state: by the
// time the button is pressed there is nothing left to wait for. Pinned
// structurally in vaultRescueGesture.test.ts.
//
// ─── WHY IT WRITES A STASH RATHER THAN RE-CLIPPING ───────────────────────
// The obvious alternative — re-run the clip now that the grant is live — is
// what the popup's vault button already does, and live UAT on 2026-09-06
// showed what it costs: on a guided AI-chat page the second clip degrades
// again, so the owner got a failure toast AND a second downloaded file. The
// accumulator that made the first clip complete lives in the PAGE and is gone
// as soon as the tab navigates. Writing the markdown the service worker
// already assembled needs no page and cannot produce a duplicate download.
//
// ─── IMAGES ──────────────────────────────────────────────────────────────
// `images: []`, deliberately. The offscreen SAVE_TO_VAULT handler writes
// attachments from its own `_imageBlobs` cache, built during PROCESS_HTML and
// torn down with the offscreen document (~60s idle) long before the popup
// opens. There is nothing to re-attach. This is parity, not a regression: the
// degrade wrote a bare `.md` to Downloads too — `downloadMarkdown` has never
// written image files.

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { VaultRow } from '@/lib/vault/schema';
import {
  clearPendingVaultRescue,
  readPendingVaultRescue,
  type PendingVaultRescue,
} from '@/lib/vault/pendingRescue';

/**
 * One sentence for both failure paths (a rejected write and a thrown grant).
 * English-only in code, no locale key: the bundle sits at a hard 4MB cap and
 * one key fans out to 16 catalogs (the LIVE-17 precedent). It names the cause
 * rather than apologising, because the user still holds the Downloads copy and
 * the button is still there to press again.
 */
function reportRescueFailure(why: string): void {
  toast.error(`Vault write failed — ${why}`);
}

export interface VaultRescue {
  /** The degraded clip waiting to be moved, or null when there is none. */
  readonly pending: PendingVaultRescue | null;
  /** A write is in flight. */
  readonly busy: boolean;
  /** The click handler. Safe to call when there is nothing pending. */
  rescue: () => Promise<void>;
}

/**
 * @param ensureGrantedVault ClipTab's popup-proactive permission dance. Passed
 * in rather than re-implemented so the rescue goes through the exact same
 * query → request → picker chain every other destination uses, including the
 * cloud-sync alert and the D-03 fall-through.
 */
export function useVaultRescue(
  ensureGrantedVault: () => Promise<VaultRow | null>,
): VaultRescue {
  const [pending, setPending] = useState<PendingVaultRescue | null>(null);
  const [busy, setBusy] = useState(false);
  /**
   * The in-flight guard. A ref rather than the `busy` state because two clicks
   * in the same tick would both read the same stale `busy` — and two writes of
   * one clip means the vault writer de-duplicates the second into `…-1.md`,
   * which is the duplicate-file harm this whole task exists to remove.
   */
  const inFlight = useRef(false);
  /** The click handler must not close over a stale clip. */
  const pendingRef = useRef<PendingVaultRescue | null>(null);
  pendingRef.current = pending;

  useEffect(() => {
    let alive = true;
    void readPendingVaultRescue().then((found) => {
      if (alive) setPending(found);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function rescue(): Promise<void> {
    const clip = pendingRef.current;
    if (!clip || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      // FIRST AWAIT — see the gesture contract above. Nothing may run before
      // this line that could outlive the click's transient activation.
      const granted = await ensureGrantedVault();
      if (!granted) {
        // Cancelled picker, or a cloud-sync alert is pending. Not a failure to
        // report — the user said "not now", and the offer stays.
        return;
      }
      const saved = (await browser.runtime.sendMessage({
        type: 'SAVE_TO_VAULT',
        markdown: clip.markdown,
        title: clip.title,
        vaultId: granted.id,
        // Reference mode + no wikilinks: this markdown was assembled by the
        // SW's degrade path, which dispatches exactly these two, so the links
        // inside it already match.
        imageMode: 'reference',
        wikilink: false,
        images: [],
      })) as
        | { ok: true; savedAs?: string }
        | { ok: false; error?: { message?: string } }
        | undefined;

      if (saved?.ok) {
        await clearPendingVaultRescue();
        setPending(null);
        // English-only in code, no new locale key: the bundle sits at its 4MB
        // cap and one key fans out to 16 catalogs (the LIVE-17 precedent,
        // written up at contextMenus.ts:155-158).
        toast.success(`Saved to ${saved.savedAs || 'your vault'}`);
        return;
      }
      // KEEP the stash. Whatever blocked this write (a renamed folder, a full
      // disk) is fixable, and the user still has the Downloads copy either
      // way. Dropping the offer here would strand them with no button.
      reportRescueFailure(
        (saved && !saved.ok && saved.error?.message) || 'no reason given',
      );
    } catch (err) {
      // A throw is the SecurityError shape: `requestPermission()` called after
      // the activation window closed. It must not be swallowed — an invisible
      // failed grant is exactly the defect LIVE-17 was fixed for.
      console.warn('[rescue] write failed', err);
      reportRescueFailure(err instanceof Error ? err.message : String(err));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return { pending, busy, rescue };
}
