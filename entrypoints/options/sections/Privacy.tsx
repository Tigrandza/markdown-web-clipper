// entrypoints/options/sections/Privacy.tsx
// D-21 Privacy — FULL.
// PRIV-02 invariant: update-check toggle is OFF and read-only in Phase 3 — no
// remote-call infrastructure ships in v1. The toggle exists in the UI as an
// explicit signal that the policy is "no remote calls", not just "we forgot
// to add the feature."
//
// T-OPT-PRIV-02 mitigation: Switch is hard-coded `disabled checked={false}`.

import { useEffect, useRef, useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  loadPrivacy,
  savePrivacy,
  type PrivacySettings,
} from '@/lib/options/privacy';
import { clearLogs } from '@/lib/debug/ringBuffer';
import { clearVault } from '@/lib/vault/store';
import {
  containsBatch,
  removeBatch,
  requestForBatch,
  subscribeToPermissionState,
} from '@/lib/permissions/hostAccess';
import {
  OBSERVE_SITES,
  disableObserveFromLoad,
  enableObserveFromLoad,
  healObserveStatus,
  subscribeToObserveState,
  type ObserveSite,
} from '@/lib/observe/fromLoad';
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

  // Phase 07.1 plan 04 — per-site observe-from-load rows (D-07.1-1).
  // One entry per registry site; default OFF for both, and the initial read is
  // the REAL state (permission held AND content script registered), not a
  // remembered preference — see observeStatus.
  const [observeOn, setObserveOn] = useState<Record<ObserveSite, boolean>>({
    chatgpt: false,
    claude: false,
  });
  const [observePending, setObservePending] = useState<ObserveSite | null>(null);
  // The same value as observePending, in a ref, because the onAdded/onRemoved
  // listener below needs to read it SYNCHRONOUSLY from a closure that was
  // created once on mount. Without it there is a real race: the grant fires
  // onAdded the instant the permission lands, which is BEFORE
  // enableObserveFromLoad has registered the content script — so the listener's
  // status re-read would see "permission yes, script no", conclude the row is
  // off, and self-heal away a registration that is still being created.
  // A row with a click in flight is owned by that click until it finishes.
  //
  // WR-05: a SET, not a single value. The single-value ref was sound for one
  // row and wrong for two, and only the clicked row's button is disabled.
  // Clicking Enable on chatgpt and then Enable on claude overwrote the ref to
  // 'claude'; chatgpt's own onAdded then passed the guard, re-read its status,
  // saw permission-yes / script-not-yet-registered, and UNREGISTERED the
  // registration that was still being created — while whichever handler
  // finished first reset the ref to null and unguarded the other.
  const observePendingRef = useRef<Set<ObserveSite>>(new Set());

  useEffect(() => {
    void loadPrivacy().then(setS);
  }, []);

  useEffect(() => {
    void containsBatch().then(setBatchGranted);
    const unsub = subscribeToPermissionState(setBatchGranted);
    return () => unsub();
  }, []);

  // Live per-site state. Same posture as the batch row above: read once on
  // mount, then follow chrome.permissions.onAdded / onRemoved rather than
  // polling. A revoke made from chrome://extensions therefore flips the row
  // without a reload — and re-reading through observeStatus (rather than
  // trusting the event) is what unregisters the now-orphaned content script.
  useEffect(() => {
    let alive = true;
    const refresh = (site: ObserveSite): void => {
      // WR-05: per-site ownership. A row with a click in flight is owned by
      // that click; every OTHER row still refreshes normally.
      if (observePendingRef.current.has(site)) return;
      // healObserveStatus, not the bare read: this is where an orphaned
      // registration (permission revoked from chrome://extensions) gets cleaned
      // up. The heal itself now refuses to act on an UNKNOWN registration, so a
      // transient scripting-API failure can no longer disable a healthy site
      // just because the Options page was opened.
      void healObserveStatus(site).then((on) => {
        if (alive) setObserveOn((prev) => ({ ...prev, [site]: on }));
      });
    };
    for (const entry of OBSERVE_SITES) refresh(entry.site);
    const unsub = subscribeToObserveState((site) => refresh(site));
    return () => {
      alive = false;
      unsub();
    };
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

  // Phase 07.1 plan-03 — the "Clear template auto-pick cache" row and its
  // clearAutoPick() handler were REMOVED here. The cache they cleared no
  // longer exists (src/lib/templates/autoPick.ts: origin-keyed and never
  // invalidated, so one homepage clip pinned Article onto every conversation
  // URL on that host). A button that clears nothing is worse than no button:
  // it tells the user there is a cache to manage. Legacy keys in existing
  // profiles are swept once at SW boot (purgeLegacyAutoPickCache in
  // entrypoints/background/index.ts), so there is nothing left for a user to
  // do manually.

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

  // Phase 07.1 plan 04 — per-site observe-from-load.
  //
  // Same D-19 gesture rule as handleGrant above, and for the same reason:
  // enableObserveFromLoad's FIRST await is chrome.permissions.request, and this
  // handler must not put anything awaited in front of it. setObservePending is
  // a synchronous setState — it schedules a re-render but does not yield, so
  // the gesture token survives into the request. Buttons, not Switches: a
  // Switch's async onCheckedChange consumes the token before we run.
  async function handleObserveEnable(site: ObserveSite, label: string) {
    observePendingRef.current.add(site);
    setObservePending(site);
    const result = await enableObserveFromLoad(site);
    observePendingRef.current.delete(site);
    setObservePending(null);
    setObserveOn((prev) => ({ ...prev, [site]: result === 'on' }));
    // WR-01: three outcomes, and the middle one used to be told the first one's
    // story. "Chrome did not grant access" is false when Chrome granted it and
    // our own registration is what fell over — and it sends the user to fix the
    // wrong thing. The grant has already been rolled back by this point, so the
    // row reading "off" is the truth in both failure cases.
    if (result === 'denied') {
      toast.info(
        chrome.i18n.getMessage('toast_observe_from_load_denied', [label]),
      );
    } else if (result === 'registration-failed') {
      toast.error(
        chrome.i18n.getMessage('toast_observe_from_load_registration_failed', [
          label,
        ]),
      );
    }
  }

  async function handleObserveDisable(site: ObserveSite, label: string) {
    observePendingRef.current.add(site);
    setObservePending(site);
    const result = await disableObserveFromLoad(site);
    observePendingRef.current.delete(site);
    setObservePending(null);
    setObserveOn((prev) => ({ ...prev, [site]: false }));
    // WR-06: the site is off either way — the unregister is what stops us
    // reading it at load. But the host GRANT survives when the batch
    // `https://*/*` opt-in is held, because Chrome cannot subtract one host
    // from a broader grant. Saying "access to this site has been revoked" there
    // would be a promise the code did not keep.
    toast.info(
      chrome.i18n.getMessage(
        result.revoked
          ? 'toast_observe_from_load_off'
          : 'toast_observe_from_load_off_batch_held',
        [label],
      ),
    );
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
      {/* data-testid added in 07.1 plan-07: DIV-07.1-11 gives the observe rows
          below the SAME status line as this one, so a bare
          getByText('✗ Not granted') is no longer unambiguous. Specs scope to
          this row rather than matching on copy that is now shared by design. */}
      <div className="space-y-2" data-testid="multi-tab-batch">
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

      {/* Phase 07.1 plan 04 — per-site observe-from-load (D-07.1-1).
          Sits beside the batch row because it is the same kind of thing: a
          host permission the user grants at RUNTIME, never at install. The two
          are independent opt-ins, so the copy and the state are per row.

          Enable / Disable rather than Grant / Revoke: these rows do two things
          (the grant AND registering the content script for that host), and the
          batch row above already owns the Grant/Revoke wording. */}
      <div className="space-y-3" data-testid="observe-from-load">
        <h3 className="text-base font-semibold">
          {chrome.i18n.getMessage('ui_observe_from_load')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {chrome.i18n.getMessage('ui_observe_from_load_helper')}
        </p>
        <div className="grid gap-2 max-w-md">
          {OBSERVE_SITES.map((entry) => {
            const on = observeOn[entry.site];
            return (
              <div
                key={entry.site}
                className="flex items-center justify-between gap-3"
                data-testid={`observe-row-${entry.site}`}
              >
                {/* DIV-07.1-11 — the same status line the multi-tab batch row
                    above renders, verbatim. Two permission rows sat side by
                    side in one section with two different levels of state
                    disclosure, and the weaker one was on the surface whose
                    entire user question is "is this site being watched right
                    now?" — answerable only by reasoning about a button label.
                    Zero new locale keys: ui_status_label / ui_status_granted /
                    ui_status_not_granted already ship in all 16 catalogs. */}
                <div className="space-y-1">
                  <span className="text-sm font-medium">{entry.label}</span>
                  <p className="text-sm" data-testid={`observe-status-${entry.site}`}>
                    {chrome.i18n.getMessage('ui_status_label')}{' '}
                    {on ? (
                      <span className="text-success font-medium">
                        {chrome.i18n.getMessage('ui_status_granted')}
                      </span>
                    ) : (
                      <span className="text-destructive font-medium">
                        {chrome.i18n.getMessage('ui_status_not_granted')}
                      </span>
                    )}
                  </p>
                </div>
                {on ? (
                  <Button
                    variant="destructive"
                    size="sm"
                    data-testid={`observe-disable-${entry.site}`}
                    onClick={() =>
                      handleObserveDisable(entry.site, entry.label)
                    }
                    disabled={observePending === entry.site}
                  >
                    {chrome.i18n.getMessage('ui_action_disable')}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    data-testid={`observe-enable-${entry.site}`}
                    onClick={() => handleObserveEnable(entry.site, entry.label)}
                    disabled={observePending === entry.site}
                  >
                    {chrome.i18n.getMessage('ui_action_enable')}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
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
          <Button variant="outline" onClick={clearDebugLogs}>
            {chrome.i18n.getMessage('ui_clear_debug_logs')}
          </Button>
        </div>
      </div>
    </section>
  );
}
