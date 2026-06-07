// 4-icon destination row (UI-SPEC §Layout zone 6 + §Destination row icon
// assignments). Extracted from Phase 1's inline 2-icon row in ClipTab.tsx.
// Free edition: download / copy / vault / obsidian (the Gist destination is
// Pro and is absent).
//
// Renders: ↓ Download | 📋 Copy | 📁 Vault | 🔮 Obsidian
//
// Vault icon (D-04 / Reframing 2): OMITTED entirely on Chrome <122 — the FSA
// presence check (`'requestPermission' in FileSystemHandle.prototype`) is
// the gate. Obsidian stays rendered on all versions (Obsidian URI works
// via chrome.tabs.update + FSA fallback per D-08).
//
// Vault icon visual states (T-FSA-02 mitigation — distinct visuals for
// unconfigured vs configured prevent the "vault appears connected but
// isn't" disclosure bug):
//   - unconfigured: dotted border + zinc-400 text
//   - configured:   solid outline + zinc-900/zinc-50 text
//
// Disabled-state contract (UI-SPEC §Disabled-state rules):
//   - busy (any non-idle/success/error status): all 4 buttons disabled
//   - YAML invalid (D-18): all 4 destination buttons disabled
//   - Vault unconfigured + Chrome ≥122: button RENDERS but stays clickable
//     (triggers picker via the Phase 2 popup-proactive permission dance)
//
// Phase 1 BLOCKER #1 reconciliation: every icon-only button has BOTH
// Tooltip AND aria-label.

import {
  Download,
  Copy,
  FolderOpen,
  Gem,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useClipperStore } from '../store';
import { isFsaPersistentSupported } from '@/lib/vault/featureCheck';

interface DestinationRowProps {
  busy: boolean;
  onDownload: () => void;
  onCopy: () => void;
  onVault: () => void;
  onObsidian: () => void;
}

export function DestinationRow({
  busy,
  onDownload,
  onCopy,
  onVault,
  onObsidian,
}: DestinationRowProps) {
  const vault = useClipperStore((s) => s.vault);
  const yamlError = useClipperStore((s) => s.yamlError);

  const showVault = isFsaPersistentSupported(); // D-04 — omit on Chrome <86 (Reframing 2)
  const disabled = busy || yamlError !== null;  // D-18 — invalid YAML blocks all 4 destinations

  const vaultTooltip = vault.configured
    ? chrome.i18n.getMessage('ui_save_to_vault_tooltip', [vault.name ?? ''])
    : chrome.i18n.getMessage('ui_choose_vault_folder_tooltip');
  const vaultAriaLabel = vault.configured
    ? chrome.i18n.getMessage('ui_save_to_vault')
    : chrome.i18n.getMessage('ui_choose_vault_folder');
  // Vault is the only color anchor in the destination row when configured —
  // tinted accent fill, accent border, accent-ink icon. Unconfigured stays
  // muted with a dashed border so "needs setup" reads at a glance. Per
  // .design/DECISIONS.md.
  const vaultClassName = vault.configured
    ? 'flex-1 h-8 bg-accent-subtle border-accent-border text-accent-ink hover:bg-accent-subtle hover:border-accent-border hover:text-accent-ink'
    : 'flex-1 h-8 border-dashed text-foreground-faint';
  // Other destination icons: flex-1 so the row distributes evenly, no fixed
  // width. Stroke 1.75 (default lucide stroke=2) per the canvas's "icons
  // carry their own weight" tweak.
  const destBtnClass = 'flex-1 h-8';

  return (
    <div className="flex items-center justify-center gap-1.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            className={destBtnClass}
            onClick={onDownload}
            disabled={disabled}
            aria-label={chrome.i18n.getMessage('ui_download_as_md')}
          >
            <Download className="h-4 w-4" strokeWidth={1.75} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {chrome.i18n.getMessage('ui_download_as_md')}
        </TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            className={destBtnClass}
            onClick={onCopy}
            disabled={disabled}
            aria-label={chrome.i18n.getMessage('ui_copy_to_clipboard')}
          >
            <Copy className="h-4 w-4" strokeWidth={1.75} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {chrome.i18n.getMessage('ui_copy_to_clipboard')}
        </TooltipContent>
      </Tooltip>

      {showVault && (
        <div className="relative flex-1 flex">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className={vaultClassName}
                onClick={onVault}
                disabled={disabled}
                aria-label={vaultAriaLabel}
              >
                <FolderOpen className="h-4 w-4" strokeWidth={1.75} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{vaultTooltip}</TooltipContent>
          </Tooltip>
        </div>
      )}

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="outline"
            size="icon"
            className={destBtnClass}
            onClick={onObsidian}
            disabled={disabled}
            aria-label={chrome.i18n.getMessage('ui_open_in_obsidian')}
          >
            <Gem className="h-4 w-4" strokeWidth={1.75} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {chrome.i18n.getMessage('ui_open_in_obsidian')}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
