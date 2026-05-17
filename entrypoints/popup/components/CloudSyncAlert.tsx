// Inline cloud-sync warning (UI-SPEC §Inline Cloud-Sync Warning, D-12).
//
// NOT a toast — temporarily replaces the Frontmatter section while shown
// (mutually exclusive — see UI-SPEC §Vertical-budget contract). Persists
// until the user clicks one of the two buttons.
//
// On "Use it anyway": calls setCloudSyncAcknowledged(handleId, true) so the
// vault row's flag persists in IDB and the alert won't reappear for the
// same handle (D-12 + D-36).
//
// On "Pick different folder": delegates back to the parent (ClipTab) which
// owns the gesture-bound showDirectoryPicker call.
//
// Copy is overclaim-free per T-CLOUD-01 disposition: "This folder is in
// {service}" is a fact-claim only when matched by detectCloudSync().

import { AlertTriangle } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useClipperStore } from '../store';
import { setCloudSyncAcknowledged } from '@/lib/vault/store';

interface CloudSyncAlertProps {
  /**
   * Synchronous click handler that re-triggers showDirectoryPicker. Must
   * be gesture-bound — the parent owns the FSA call.
   */
  onPickDifferent: () => void;
  /**
   * Phase 3 D-24: optional callback fired AFTER the warning state clears so
   * the parent can run sequential post-pick probes (e.g., the
   * `.obsidian/` vault detection). When defined, runs after IDB ack +
   * setVault + setCloudSyncWarning(null) so any new warning the callback
   * raises lands on a clean alert state. Errors are swallowed by intent —
   * the cloud-sync ack itself succeeded; downstream probe failures must
   * not roll it back.
   */
  onAcknowledged?: () => Promise<void>;
}

export function CloudSyncAlert({
  onPickDifferent,
  onAcknowledged,
}: CloudSyncAlertProps) {
  const warning = useClipperStore((s) => s.cloudSyncWarning);
  const vault = useClipperStore((s) => s.vault);
  const setVault = useClipperStore((s) => s.setVault);
  const setCloudSyncWarning = useClipperStore((s) => s.setCloudSyncWarning);

  if (!warning) return null;

  async function handleAcknowledge() {
    if (!warning) return;
    await setCloudSyncAcknowledged(warning.handleId, true);
    setVault({ ...vault, cloudSyncWarningAcknowledged: true });
    setCloudSyncWarning(null);
    if (onAcknowledged) {
      try {
        await onAcknowledged();
      } catch {
        // Phase 3 D-24 cascade: a failure in the next probe must not
        // roll back the cloud-sync ack. Caller is responsible for
        // surfacing its own error UX.
      }
    }
  }

  return (
    <Alert
      variant="destructive"
      className="border-l-4 border-l-red-600 dark:border-l-red-500 bg-red-50 dark:bg-red-950/30"
    >
      <AlertTriangle className="h-4 w-4" />
      <AlertTitle>
        {chrome.i18n.getMessage('ui_cloud_sync_alert_title', [warning.service])}
      </AlertTitle>
      <AlertDescription>
        {chrome.i18n.getMessage('ui_cloud_sync_alert_body')}
        <div className="mt-2 flex gap-2">
          <Button size="sm" variant="outline" onClick={onPickDifferent}>
            {chrome.i18n.getMessage('ui_pick_different_folder')}
          </Button>
          <Button size="sm" variant="default" onClick={handleAcknowledge}>
            {chrome.i18n.getMessage('ui_use_it_anyway')}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
