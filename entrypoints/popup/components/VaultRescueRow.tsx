// entrypoints/popup/components/VaultRescueRow.tsx
//
// quick-260906-gej — the one control the banner's copy promises.
//
// When a clip degraded to Downloads because the FSA grant had lapsed, the
// guided banner says the file is in Downloads and that opening Clipper will
// put it in the vault. This row is what makes that sentence true: one button,
// named after what it does, with the clip's title under it so the user knows
// WHICH clip it means.
//
// Visibility: `pending === null` → renders nothing, so the caller can render
// it unconditionally and let this component own the rule (the same
// early-return contract as ReviewPromptBanner).
//
// No `data-testid`: the button's accessible name is the stable handle for
// both the unit tests and the e2e, and every byte counts here (see the note
// on the copy below).
//
// Visual language: the accent-tinted notice container from CloudSyncAlert,
// not a new one. This is a standing offer about something that
// already happened, which is what that container is for.
//
// Copy is ENGLISH-ONLY IN CODE and adds no locale key, matching the LIVE-17
// precedent written up at entrypoints/background/contextMenus.ts:155-158: the
// bundle is at its 4MB cap and one new key fans out to 16 catalogs.

import type { ReactElement } from 'react';
import { Button } from '@/components/ui/button';
import type { PendingVaultRescue } from '@/lib/vault/pendingRescue';

interface VaultRescueRowProps {
  /** The degraded clip waiting to be moved, or null for "nothing to offer". */
  pending: PendingVaultRescue | null;
  /** A write is in flight — the button must not accept a second press. */
  busy: boolean;
  /**
   * The click handler. MUST be gesture-bound: it grants the vault as its first
   * await (see useVaultRescue.ts), so it has to be invoked directly from the
   * click and not through anything that defers it.
   */
  onRescue: () => void;
}

export function VaultRescueRow({
  pending,
  busy,
  onRescue,
}: VaultRescueRowProps): ReactElement | null {
  if (!pending) return null;

  return (
    <div className="rounded-md border border-accent-border bg-accent-subtle p-3 space-y-2">
      {/* One sentence, carrying both facts: WHY the vault has no note, and
          WHICH clip this is about. Two paragraphs said the same thing in more
          bytes, and the bundle has a hard cap a few hundred bytes away. */}
      <p className="text-[11px] text-accent-ink leading-relaxed">
        Vault access had expired, so "{pending.title}" is in Downloads.
      </p>
      <Button
        size="sm"
        variant="accent"
        className="w-full"
        disabled={busy}
        onClick={onRescue}
      >
        Put it in your vault
      </Button>
    </div>
  );
}
