// entrypoints/popup/components/ObsidianBridgeAlert.tsx
//
// D-24: inline ObsidianBridgeAlert. Replaces FrontmatterSection in zone 3
// (UI-SPEC §Alert mutex lines 187-201) when an FSA-picked vault has no
// `.obsidian/` directory. Mirrors CloudSyncAlert.tsx exactly except for the
// store slice it reads, the copy, and the IDB ack target.
//
// On "Use it anyway": calls setObsidianVaultDetected(handleId, true) so the
// vault row's flag persists in IDB and the alert won't reappear for the
// same handle. Mirrors `setCloudSyncAcknowledged` in vault/store.ts.
//
// On "Pick different folder": delegates back to the parent (ClipTab) which
// owns the gesture-bound showDirectoryPicker call.
//
// Mutex precedence per UI-SPEC §Alert mutex (zone 3): CloudSyncAlert first,
// ObsidianBridgeAlert second, FrontmatterSection fallback. ClipTab.tsx owns
// the conditional render in zone 3.

import { Compass } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useClipperStore } from '../store';
import { setObsidianVaultDetected } from '@/lib/vault/store';

interface ObsidianBridgeAlertProps {
  /**
   * Synchronous click handler that re-triggers showDirectoryPicker. Must
   * be gesture-bound — the parent owns the FSA call.
   */
  onPickDifferent: () => void;
}

export function ObsidianBridgeAlert({ onPickDifferent }: ObsidianBridgeAlertProps) {
  const warning = useClipperStore((s) => s.obsidianBridgeWarning);
  const setObsidianBridgeWarning = useClipperStore(
    (s) => s.setObsidianBridgeWarning,
  );

  if (!warning) return null;

  async function handleAcknowledge() {
    if (!warning) return;
    await setObsidianVaultDetected(warning.handleId, true);
    setObsidianBridgeWarning(null);
  }

  return (
    <Alert
      variant="default"
      className="border-l-4 border-l-amber-500 bg-amber-50 dark:bg-amber-950/30"
    >
      <Compass className="h-4 w-4" />
      <AlertTitle>
        {chrome.i18n.getMessage('ui_obsidian_vault_warning')}
      </AlertTitle>
      <AlertDescription>
        {chrome.i18n.getMessage('ui_obsidian_vault_warning_body')}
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
