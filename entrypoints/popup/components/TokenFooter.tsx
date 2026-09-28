// entrypoints/popup/components/TokenFooter.tsx
//
// D-06: '— tokens' before first clip; '~{N} tokens' after a successful clip.
// The tokenCount value is computed once in the store via estimateTokens()
// (single source of truth — see store.ts setResult). This component only
// reads it and formats the footer copy per UI-SPEC.
//
// Quick-260526-1ck (rewrite for gap P1) — two-side layout matching
// .design/project/popup.jsx lines 147-165:
//   - LEFT:  token count (existing semantics)
//   - RIGHT: lucide Keyboard icon + literal ⌥⇧S keyboard chord
//
// The ⌥⇧S glyph cluster is untranslated (Latin chord characters, same
// posture as welcome_tour_step_2_title).
//
// WCAG-AA note: the canvas paints the right chord in `var(--fg-faint)`
// which renders at #968e88 (3.22:1 on white — fails WCAG-AA at 4.5:1).
// The strict a11y guard (e2e/a11y.spec.ts) rejects 3.22:1, so we render
// the chord at `text-muted-foreground` (same token the left-side token
// count uses — WCAG-AA compliant). The hierarchy still reads: BOTH
// halves are muted-secondary against the foreground-strong app body —
// the keyboard hint is at the same visual weight as the token-count it
// shares the footer with. Minor canvas drift; correctness wins (Rule 2).
//
// Element changed from `<p>` to `<div>` because `<p>` cannot contain
// block-level flex children semantically; the canvas also uses `<div>`.
//
// quick-260809-skf: `data-testid="token-footer"` is the durable bottom-edge
// selector e2e/review-prompt.spec.ts measures to prove the review banner never
// pushes this row past the popup's fold again. It is attribute-only — the
// className is untouched, because a structural selector (nth-child) would
// couple that spec to the Clip-tab DOM shape this fix is forbidden to change.

import { Keyboard } from 'lucide-react';
import { useClipperStore } from '../storeContext';

export function TokenFooter() {
  const tokenCount = useClipperStore((s) => s.tokenCount);
  const label =
    tokenCount === null
      ? chrome.i18n.getMessage('ui_token_count_empty')
      : chrome.i18n.getMessage('ui_token_count_estimate', [
          tokenCount.toLocaleString(),
        ]);
  return (
    <div
      data-testid="token-footer"
      className="border-t border-border bg-card px-3 py-2 flex items-center justify-between font-mono text-[11px] tracking-normal text-muted-foreground"
    >
      <span>{label}</span>
      <span className="flex items-center gap-1.5">
        <Keyboard className="h-[11px] w-[11px]" aria-hidden="true" />
        <span>⌥⇧S</span>
      </span>
    </div>
  );
}
