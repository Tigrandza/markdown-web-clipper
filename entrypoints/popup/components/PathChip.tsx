// Vault path chip (UI-SPEC §Path chip detail / §Layout zone 7).
//
// Rendered as a low-prominence ghost button containing
//   📁 {handle.name}  ▾
// Wrapped in a DropdownMenu with two items:
//   - "Change folder…"  → re-triggers showDirectoryPicker (caller passes
//     the gesture-bound handler)
//   - "Clear" (destructive variant) → calls clearVault() from the vault
//     store, then resets the popup-side metadata
//
// Visibility rule (D-02): rendered ONLY when vault is configured. When no
// vault has been picked yet, the chip is omitted entirely (zone 7 collapses).

import { FolderOpen, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useClipperStore } from '../store';
import { clearVault } from '@/lib/vault/store';

interface PathChipProps {
  /**
   * Synchronous click handler from ClipTab — the FSA `showDirectoryPicker`
   * call MUST originate here (gesture-bound). The handler must perform any
   * cloud-sync detection + IDB write itself; PathChip just dispatches the
   * intent.
   */
  onChangeFolder: () => void;
}

export function PathChip({ onChangeFolder }: PathChipProps) {
  const vault = useClipperStore((s) => s.vault);
  const setVault = useClipperStore((s) => s.setVault);
  const setCloudSyncWarning = useClipperStore((s) => s.setCloudSyncWarning);

  if (!vault.configured) return null;

  // 32-char truncation per UI-SPEC §Copywriting "Path chip label".
  const fullName = vault.name ?? '';
  const label =
    fullName.length > 32 ? fullName.slice(0, 32) + '…' : fullName;

  async function handleClear() {
    await clearVault();
    setVault({ configured: false });
    setCloudSyncWarning(null); // any in-flight alert no longer applies
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-2 text-xs"
          aria-label={chrome.i18n.getMessage('ui_path_chip_vault_aria', [
            fullName,
          ])}
        >
          <FolderOpen className="h-3.5 w-3.5 mr-1" />
          {label}
          <ChevronDown className="h-3 w-3 ml-1" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuItem onClick={onChangeFolder}>
          {chrome.i18n.getMessage('ui_change_folder_ellipsis')}
        </DropdownMenuItem>
        <DropdownMenuItem
          className="text-red-600 dark:text-red-400 focus:bg-red-50 dark:focus:bg-red-950/30 focus:text-red-700 dark:focus:text-red-300"
          onClick={handleClear}
        >
          {chrome.i18n.getMessage('ui_clear')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
