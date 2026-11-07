// entrypoints/options/sections/Destinations.tsx
// D-21 + D-23 + D-24: subfolder paths + FSA vault management + Obsidian URI
// threshold + the FULL cloud-sync → obsidian-vault probe cascade on the
// Options-page side. Plan-04 implements the popup-side cascade; this is the
// Options-page mirror — same primitives, different surface.
//
// Cascade ordering (CONTEXT.md D-24, UI-SPEC §Alert mutex):
//   1. showDirectoryPicker() — gesture-bound from a Button click handler
//      (Options page is a normal tab, so the user gesture survives)
//   2. detectCloudSync(handle) — if matched, surface the cloud-sync Dialog;
//      the picker chain pauses until the user chooses
//   3. isObsidianVault(handle) — if false, surface the obsidian Dialog;
//      pauses again until the user chooses
//   4. upsertVault(row) — write the row with BOTH ack flags reflecting how
//      the user resolved each step (so the popup-side won't re-warn on the
//      same handle next time the popup opens)
//
// Vault persistence flow uses the existing vault/store.ts helpers
// (getActiveVault / upsertVault / clearVault / setCloudSyncAcknowledged /
// setObsidianVaultDetected). DO NOT inline IDB transactions — the helpers
// already enforce the T-FSA-03 single-vault constraint atomically and write
// the typed VaultRow shape (with addedAt + cloudSyncWarningAcknowledged
// required, obsidianVaultDetected optional per schema.ts).

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { isFsaPersistentSupported } from '@/lib/vault/featureCheck';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  loadDestinations,
  saveDestinations,
  type DestinationsSettings,
} from '@/lib/options/destinations';
import { sanitizeFilename } from '@/lib/utils/filename';
import { detectCloudSync } from '@/lib/vault/cloudSync';
import { isObsidianVault } from '@/lib/vault/obsidianDetect';
import {
  clearVault,
  getActiveVault,
  upsertVault,
} from '@/lib/vault/store';
import type { VaultRow } from '@/lib/vault/schema';

interface Props {
  subroute: string;
}

/**
 * D-23 — subfolder validation. Reject `/` prefix, `..` substring, and any
 * `/`-delimited segment that does not round-trip through `sanitizeFilename`.
 * Returns null on valid input, an error message string otherwise (for inline
 * UI surfacing).
 */
function validateSubfolder(value: string): string | null {
  if (value.startsWith('/'))
    return chrome.i18n.getMessage('error_path_may_not_start_with_slash');
  if (value.includes('..'))
    return chrome.i18n.getMessage('error_path_may_not_contain_dotdot');
  const segments = value.split('/').filter(Boolean);
  for (const seg of segments) {
    if (sanitizeFilename(seg) !== seg) {
      return chrome.i18n.getMessage('error_invalid_character_in_segment', [seg]);
    }
  }
  return null;
}

interface VaultDisplay {
  id: string;
  name: string;
  cloudSyncAcked: boolean;
  obsidianVault: boolean;
}

export function DestinationsSection(_props: Props) {
  const [s, setS] = useState<DestinationsSettings | null>(null);
  const [vault, setVault] = useState<VaultDisplay | null>(null);

  // Cascade dialog state. Both dialogs carry the in-flight handle (since the
  // user might Esc out and we need to discard) plus running ack flags so the
  // final upsertVault writes BOTH flags consistent with the user's clicks.
  const [cloudSyncDialog, setCloudSyncDialog] = useState<{
    service: string;
    handle: FileSystemDirectoryHandle;
  } | null>(null);
  const [obsidianDialog, setObsidianDialog] = useState<{
    handle: FileSystemDirectoryHandle;
    cloudSyncAcked: boolean; // carry forward whether cloud-sync was acked
  } | null>(null);

  useEffect(() => {
    void loadDestinations().then(setS);
    void getActiveVault().then((row) => {
      if (!row) return;
      setVault({
        id: row.id,
        name: row.name,
        cloudSyncAcked: row.cloudSyncWarningAcknowledged,
        obsidianVault: row.obsidianVaultDetected ?? false,
      });
    });
  }, []);

  function update<K extends keyof DestinationsSettings>(
    key: K,
    value: DestinationsSettings[K],
  ) {
    if (!s) return;
    const next = { ...s, [key]: value };
    setS(next);
    void saveDestinations(next);
  }

  async function handleChangeFolder() {
    let picked: FileSystemDirectoryHandle;
    try {
      picked = await window.showDirectoryPicker({ mode: 'readwrite' });
    } catch (err) {
      if ((err as Error).name === 'AbortError') return;
      toast.error(
        chrome.i18n.getMessage('toast_picker_failed_format', [
          (err as Error).message,
        ]),
      );
      return;
    }

    // Step 1 of cascade — cloud-sync detection. If matched, pause and let the
    // user resolve via the dialog; the dialog handler resumes with step 2.
    const cs = detectCloudSync(picked);
    if (cs) {
      setCloudSyncDialog({ service: cs, handle: picked });
      return;
    }
    // No cloud-sync hit — proceed to step 2 directly with cloudSyncAcked=true
    // (vacuously: there was nothing to ack, but the popup-side reads this
    // flag to mean "do not warn again", and not warning when there is no
    // cloud-sync hit at all is the correct semantics).
    await runObsidianProbe(picked, /*cloudSyncAcked*/ true);
  }

  /** Step 2 of cascade — obsidian-vault probe. */
  async function runObsidianProbe(
    handle: FileSystemDirectoryHandle,
    cloudSyncAcked: boolean,
  ) {
    let isVault = false;
    try {
      isVault = await isObsidianVault(handle);
    } catch (err) {
      // Vault probe failure is best-effort (D-24). Log and treat as "not a vault"
      // so the user is offered the bridge dialog rather than silently
      // committing to a possibly-non-Obsidian folder.
      // eslint-disable-next-line no-console -- options page surface
      console.warn('Obsidian probe failed:', err);
    }
    if (!isVault) {
      // Surface the obsidian-bridge dialog. The user can confirm "Use it
      // anyway" (acks obsidianVaultDetected on the row) or "Pick different
      // folder" (re-opens the picker). The handle and the running
      // cloudSyncAcked are captured so the eventual persist sees both.
      setObsidianDialog({ handle, cloudSyncAcked });
      return;
    }
    // Real Obsidian vault — persist with both flags reflecting reality:
    // cloud-sync was either absent or acked, obsidian was detected.
    await persistVault(handle, {
      cloudSyncAcked,
      obsidianVaultDetected: true,
    });
  }

  /**
   * Step 3 of cascade — atomic upsert via the typed vault/store helper. The
   * helper's clear-then-put is the T-FSA-03 single-vault mitigation; we DO
   * NOT inline IDB transactions here. The row carries BOTH ack flags as
   * resolved through the cascade so the popup-side reads them and skips the
   * inline alert next time.
   */
  async function persistVault(
    handle: FileSystemDirectoryHandle,
    flags: { cloudSyncAcked: boolean; obsidianVaultDetected: boolean },
  ) {
    const id = crypto.randomUUID();
    const row: VaultRow = {
      id,
      handle,
      name: handle.name,
      addedAt: Date.now(),
      cloudSyncWarningAcknowledged: flags.cloudSyncAcked,
      obsidianVaultDetected: flags.obsidianVaultDetected,
    };
    try {
      await upsertVault(row);
      setVault({
        id,
        name: handle.name,
        cloudSyncAcked: flags.cloudSyncAcked,
        obsidianVault: flags.obsidianVaultDetected,
      });
      toast.success(
        chrome.i18n.getMessage('toast_vault_set_to', [handle.name]),
      );
    } catch (e) {
      toast.error(
        chrome.i18n.getMessage('toast_failed_to_persist', [
          (e as Error).message,
        ]),
      );
    }
  }

  async function handleCloudSyncAck(useAnyway: boolean) {
    if (!cloudSyncDialog) return;
    const handle = cloudSyncDialog.handle;
    setCloudSyncDialog(null);
    if (!useAnyway) return;
    // User confirmed cloud-sync — continue cascade with cloudSyncAcked=true.
    // The obsidian probe runs next and ultimately reaches persistVault which
    // writes BOTH flags. We do NOT call setCloudSyncAcknowledged separately
    // because the row doesn't exist yet at this point — the ack lands in
    // the upsertVault inside persistVault below.
    await runObsidianProbe(handle, /*cloudSyncAcked*/ true);
  }

  async function handleObsidianAck(useAnyway: boolean) {
    if (!obsidianDialog) return;
    const handle = obsidianDialog.handle;
    const cloudSyncAcked = obsidianDialog.cloudSyncAcked;
    setObsidianDialog(null);
    if (!useAnyway) return;
    await persistVault(handle, {
      cloudSyncAcked,
      obsidianVaultDetected: true, // user explicitly acked the bridge warning
    });
  }

  async function handleClearVault() {
    if (
      !confirm(chrome.i18n.getMessage('ui_clear_fsa_vault_row_confirm'))
    ) {
      return;
    }
    try {
      await clearVault();
      setVault(null);
      toast.success(chrome.i18n.getMessage('toast_vault_cleared'));
    } catch (e) {
      toast.error(
        chrome.i18n.getMessage('toast_generic_failure', [
          (e as Error).message,
        ]),
      );
    }
  }


  if (!s) {
    return (
      <div className="text-sm text-zinc-500">
        {chrome.i18n.getMessage('ui_status_loading')}
      </div>
    );
  }

  const errClippings = validateSubfolder(s.subfolderClippings);
  const errAttachments = validateSubfolder(s.subfolderAttachments);

  return (
    <section className="space-y-6">
      <h2 className="text-2xl font-semibold">
        {chrome.i18n.getMessage('ui_destinations')}
      </h2>

      {/* P2 Firefox (quick-261031-3nw): the folder vault and its subfolders
          need showDirectoryPicker, which Firefox does not have. */}
      {isFsaPersistentSupported() ? (
        <>
        <div className="space-y-3">
          <h3 className="text-base font-semibold">
            {chrome.i18n.getMessage('ui_destination_fsa_vault')}
          </h3>
          {vault ? (
            <div className="flex flex-wrap items-center gap-3 border border-zinc-200 dark:border-zinc-800 rounded p-3">
              <span className="font-mono text-sm flex-1 truncate" title={vault.name}>
                {vault.name}
              </span>
              <div className="flex gap-2">
                {vault.cloudSyncAcked && (
                  <Badge variant="secondary">
                    {chrome.i18n.getMessage('toast_cloud_sync_acknowledged')}
                  </Badge>
                )}
                {vault.obsidianVault && (
                  <Badge variant="secondary">
                    {chrome.i18n.getMessage('toast_obsidian_vault_detected')}
                  </Badge>
                )}
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={handleChangeFolder}>
                  {chrome.i18n.getMessage('ui_change_folder')}
                </Button>
                <Button size="sm" variant="ghost" onClick={handleClearVault}>
                  {chrome.i18n.getMessage('ui_clear')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <p className="text-sm text-zinc-500">
                {chrome.i18n.getMessage('ui_no_vault_configured')}
              </p>
              <Button onClick={handleChangeFolder}>
                {chrome.i18n.getMessage('ui_pick_folder')}
              </Button>
            </div>
          )}
        </div>

        <Separator />

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="subClippings">
            {chrome.i18n.getMessage('ui_notes_subfolder')}
          </label>
          <Input
            id="subClippings"
            className="w-96 font-mono text-sm"
            value={s.subfolderClippings}
            onChange={(e) => update('subfolderClippings', e.target.value)}
          />
          {errClippings && (
            <p className="text-xs text-red-600">{errClippings}</p>
          )}
          <p className="text-xs text-zinc-500">
            {chrome.i18n.getMessage('ui_default_clippings_placeholder')}
          </p>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="subAttachments">
            {chrome.i18n.getMessage('ui_attachments_subfolder')}
          </label>
          <Input
            id="subAttachments"
            className="w-96 font-mono text-sm"
            value={s.subfolderAttachments}
            onChange={(e) => update('subfolderAttachments', e.target.value)}
          />
          {errAttachments && (
            <p className="text-xs text-red-600">{errAttachments}</p>
          )}
          <p className="text-xs text-zinc-500">
            {chrome.i18n.getMessage('ui_default_attachments_placeholder')}
          </p>
        </div>

        <Separator />
        </>
      ) : (
        <>
          <p className="text-sm text-zinc-500">
            {chrome.i18n.getMessage(
              import.meta.env.SAFARI ? 'ui_vault_unavailable_safari' : 'ui_vault_unavailable_firefox',
            )}
          </p>
          <Separator />
        </>
      )}

      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="obsidianThreshold">
          {chrome.i18n.getMessage('ui_obsidian_uri_threshold_chars')}
        </label>
        <Input
          id="obsidianThreshold"
          type="number"
          className="w-32"
          min={1000}
          max={64000}
          value={s.obsidianUriThreshold}
          onChange={(e) => update('obsidianUriThreshold', Number(e.target.value))}
        />
        {/* i18n-todo: composition — the helper paragraph wraps an inline
            `<code>obsidian://open</code>` with leading/trailing prose
            ("Above this length, fall back to FSA-write + ... . Default: 8000.").
            Per rev2 SUMMARY, this is JSX-composition residue without a
            single-key catalog representation. */}
        <p className="text-xs text-zinc-500">
          Above this length, fall back to FSA-write + <code>obsidian://open</code>. Default: 8000.
        </p>
      </div>

      {/* Cloud-sync ack dialog (cascade step 1). */}
      <Dialog
        open={!!cloudSyncDialog}
        onOpenChange={(o) => !o && setCloudSyncDialog(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {chrome.i18n.getMessage('ui_cloud_sync_alert_title', [
                cloudSyncDialog?.service ?? '',
              ])}
            </DialogTitle>
            <DialogDescription>
              {chrome.i18n.getMessage('ui_cloud_sync_alert_body_long')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => handleCloudSyncAck(false)}>
              {chrome.i18n.getMessage('ui_pick_different_folder')}
            </Button>
            <Button onClick={() => handleCloudSyncAck(true)}>
              {chrome.i18n.getMessage('ui_use_it_anyway')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Obsidian-vault probe dialog (cascade step 2). */}
      <Dialog
        open={!!obsidianDialog}
        onOpenChange={(o) => !o && setObsidianDialog(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {chrome.i18n.getMessage('ui_obsidian_vault_warning')}
            </DialogTitle>
            <DialogDescription>
              {chrome.i18n.getMessage('ui_obsidian_vault_warning_body')}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => handleObsidianAck(false)}>
              {chrome.i18n.getMessage('ui_pick_different_folder')}
            </Button>
            <Button onClick={() => handleObsidianAck(true)}>
              {chrome.i18n.getMessage('ui_use_it_anyway')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
