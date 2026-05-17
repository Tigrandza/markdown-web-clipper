// entrypoints/options/sections/Privacy.tsx
// D-21 Privacy — FULL.
// PRIV-02 invariant: update-check toggle is OFF and read-only in Phase 3 — no
// remote-call infrastructure ships in v1. The toggle exists in the UI as an
// explicit signal that the policy is "no remote calls", not just "we forgot
// to add the feature."
//
// T-OPT-PRIV-02 mitigation: Switch is hard-coded `disabled checked={false}`.

import { useEffect, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  loadPrivacy,
  savePrivacy,
  type PrivacySettings,
} from '@/lib/options/privacy';
import { clearAutoPickCache } from '@/lib/templates/storage';
import { clearLogs } from '@/lib/debug/ringBuffer';
import { clearVault } from '@/lib/vault/store';
import {
  containsBatch,
  removeBatch,
  requestForBatch,
  subscribeToPermissionState,
} from '@/lib/permissions/hostAccess';
import { toast } from 'sonner';

interface Props {
  subroute: string;
}

export function PrivacySection(_props: Props) {
  const [s, setS] = useState<PrivacySettings | null>(null);
  // D-19 / D-20: <all_urls> host-access permission row state (gates the
  // optional aggressive-SPA / advanced-capture mode).
  // Read on mount via chrome.permissions.contains; live updates via
  // chrome.permissions.onAdded / onRemoved (NOT polling) — RESEARCH
  // "Don't Hand-Roll" line 587.
  const [batchGranted, setBatchGranted] = useState<boolean>(false);
  // Disables Grant/Revoke during the in-flight chrome.permissions call
  // so a second click can't re-fire while Chrome's prompt is up.
  const [batchPending, setBatchPending] = useState<boolean>(false);

  useEffect(() => {
    void loadPrivacy().then(setS);
  }, []);

  useEffect(() => {
    void containsBatch().then(setBatchGranted);
    const unsub = subscribeToPermissionState(setBatchGranted);
    return () => unsub();
  }, []);

  if (!s) {
    return (
      <section className="space-y-6">
        <h2 className="text-2xl font-semibold">
          {chrome.i18n.getMessage('ui_privacy')}
        </h2>
        <p className="text-sm text-zinc-500">
          {chrome.i18n.getMessage('ui_status_loading')}
        </p>
      </section>
    );
  }

  function update<K extends keyof PrivacySettings>(
    key: K,
    value: PrivacySettings[K],
  ) {
    if (!s) return;
    const next = { ...s, [key]: value };
    setS(next);
    void savePrivacy(next);
  }

  async function clearVaultRow() {
    try {
      await clearVault();
      toast.success(chrome.i18n.getMessage('toast_vault_row_cleared'));
    } catch (e) {
      toast.error(
        chrome.i18n.getMessage('toast_failed_to_clear_vault', [
          (e as Error).message,
        ]),
      );
    }
  }

  async function clearLastUsed() {
    try {
      // Phase 1 per-origin extraction-mode keys: `clipper:mode:<origin>`
      // Phase 2 per-origin destination keys:    `clipper:dest:<origin>`
      const all = await chrome.storage.local.get(null);
      const keys = Object.keys(all).filter(
        (k) => k.startsWith('clipper:dest:') || k.startsWith('clipper:mode:'),
      );
      if (keys.length > 0) await chrome.storage.local.remove(keys);
      toast.success(
        chrome.i18n.getMessage('toast_last_used_preferences_cleared', [
          String(keys.length),
        ]),
      );
    } catch (e) {
      toast.error(
        chrome.i18n.getMessage('toast_generic_failure', [
          (e as Error).message,
        ]),
      );
    }
  }

  async function clearAutoPick() {
    try {
      await clearAutoPickCache();
      toast.success(chrome.i18n.getMessage('toast_template_cache_cleared'));
    } catch (e) {
      toast.error(
        chrome.i18n.getMessage('toast_generic_failure', [
          (e as Error).message,
        ]),
      );
    }
  }

  async function clearDebugLogs() {
    try {
      await clearLogs();
      toast.success(chrome.i18n.getMessage('toast_debug_logs_cleared'));
    } catch (e) {
      toast.error(
        chrome.i18n.getMessage('toast_generic_failure', [
          (e as Error).message,
        ]),
      );
    }
  }

  // D-19 Grant: chrome.permissions.request MUST be the first await in the
  // click handler (Pitfall 3 — gesture token is lost across yields).
  // setBatchPending is a synchronous setState that schedules a re-render
  // but doesn't yield, so the gesture token survives into requestForBatch.
  // We deliberately use a Button (not Switch) — Switch's async
  // onCheckedChange consumes the gesture token before our handler runs.
  async function handleGrant() {
    setBatchPending(true);
    const granted = await requestForBatch();
    setBatchPending(false);
    setBatchGranted(granted);
    // No manual onAdded fire needed — Chrome dispatches it; the
    // subscribeToPermissionState callback wired in useEffect catches it
    // and would also flip the state. The setBatchGranted here is a
    // belt-and-suspenders sync for environments where the event lags.
  }

  async function handleRevoke() {
    setBatchPending(true);
    await removeBatch();
    setBatchPending(false);
    setBatchGranted(false);
    toast.info(chrome.i18n.getMessage('toast_multi_tab_access_revoked'));
  }

  return (
    <section className="space-y-6">
      <h2 className="text-2xl font-semibold">
        {chrome.i18n.getMessage('ui_privacy')}
      </h2>

      {/* Sentry opt-in switch — UI-05; default OFF */}
      <div className="space-y-2">
        <label className="flex items-center gap-3 text-sm font-medium">
          <Switch
            checked={s.sentryOptIn}
            onCheckedChange={(v) => update('sentryOptIn', !!v)}
          />
          {chrome.i18n.getMessage('ui_anonymous_error_reports')}
        </label>
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_anonymous_error_reports_helper')}
        </p>
      </div>

      {/* Update-check toggle — PRIV-02; hard-coded disabled OFF */}
      <div className="space-y-2">
        <label className="flex items-center gap-3 text-sm font-medium opacity-60">
          <Switch
            checked={false}
            disabled
            aria-label={chrome.i18n.getMessage('ui_check_for_updates_disabled')}
          />
          {chrome.i18n.getMessage('ui_check_for_updates_disabled_v1')}
        </label>
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_chrome_auto_updates_helper')}
        </p>
      </div>

      {/* D-19 / D-20 — <all_urls> host-access permission row (gates the
          optional aggressive-SPA / advanced-capture mode).
          Visible to all users (NOT buried in Advanced) so the privacy
          story is clear: PRIV-01 makes <all_urls> a runtime opt-in, this
          row is its surface. Grant uses Button (not Switch) per RESEARCH
          Pitfall 3 — Switch's async onCheckedChange would consume the
          user-gesture token before chrome.permissions.request fires. */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-base font-semibold">
              {chrome.i18n.getMessage('ui_multi_tab_batch')}
            </h3>
            <p className="text-sm">
              {chrome.i18n.getMessage('ui_status_label')}{' '}
              {batchGranted ? (
                <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                  {chrome.i18n.getMessage('ui_status_granted')}
                </span>
              ) : (
                <span className="text-red-600 dark:text-red-400 font-medium">
                  {chrome.i18n.getMessage('ui_status_not_granted')}
                </span>
              )}
            </p>
          </div>
          {batchGranted ? (
            <Button
              variant="destructive"
              size="sm"
              onClick={handleRevoke}
              disabled={batchPending}
            >
              {chrome.i18n.getMessage('ui_action_revoke')}
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={handleGrant}
              disabled={batchPending}
            >
              {chrome.i18n.getMessage('ui_action_grant')}
            </Button>
          )}
        </div>
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_multi_tab_capture_rationale')}
        </p>
      </div>

      <Separator />

      {/* Clear-history group */}
      <div className="space-y-3">
        <h3 className="text-base font-semibold">
          {chrome.i18n.getMessage('ui_clear_history')}
        </h3>
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_clear_history_helper')}
        </p>
        <div className="grid gap-3 max-w-md">
          <Button variant="outline" onClick={clearVaultRow}>
            {chrome.i18n.getMessage('ui_clear_fsa_vault_row')}
          </Button>
          <Button variant="outline" onClick={clearLastUsed}>
            {chrome.i18n.getMessage('ui_clear_last_used_destinations_modes')}
          </Button>
          <Button variant="outline" onClick={clearAutoPick}>
            {chrome.i18n.getMessage('ui_clear_template_auto_pick_cache')}
          </Button>
          <Button variant="outline" onClick={clearDebugLogs}>
            {chrome.i18n.getMessage('ui_clear_debug_logs')}
          </Button>
        </div>
      </div>
    </section>
  );
}
