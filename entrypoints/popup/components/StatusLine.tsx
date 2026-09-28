// D-04 (Phase 1) + D-10 (Phase 2): status line cycles
// Extracting → Converting → Downloading images N/M → Saving. No modal/overlay.
// Subscribes to the popup store via a narrow selector so it re-renders only
// when status flips. The polite live-region announcement lets screen readers
// surface pipeline progress without interrupting the user.
import { useClipperStore } from '../storeContext';
import type { ClipStatus } from '../store';

function formatStatus(status: ClipStatus): string | null {
  switch (status.kind) {
    case 'extracting':
      return chrome.i18n.getMessage('ui_status_extracting');
    case 'converting':
      return chrome.i18n.getMessage('ui_status_converting');
    case 'fetching-images':
      return chrome.i18n.getMessage('ui_status_downloading_images', [
        String(status.current),
        String(status.total),
      ]);
    case 'saving':
      return chrome.i18n.getMessage('ui_status_saving');
    // Phase 07.1 plan-02: not a pipeline phase — a held clip waiting on the
    // user's own scroll (D-07.1-5). It reads as a status because it IS one:
    // the clip is in progress, it just is not progressing under our control.
    case 'guided-pending':
      return chrome.i18n.getMessage('ui_status_guided_pending');
    case 'idle':
    case 'success':
    case 'error':
    default:
      return null;
  }
}

export function StatusLine() {
  const status = useClipperStore((s) => s.status);
  const label = formatStatus(status);
  if (!label) return null;
  return (
    <p
      className="font-mono text-[11px] tracking-normal text-muted-foreground text-center py-1"
      aria-live="polite"
    >
      {label}
    </p>
  );
}
