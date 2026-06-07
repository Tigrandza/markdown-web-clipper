// entrypoints/welcome/PinStep.tsx
//
// Quick-260526-1ck (rewrite) — pin-the-extension step (canvas
// .design/project/welcome.jsx lines 25-43). The card is HORIZONTAL: a
// 64x64 thumbnail box on the left contains a BrandMark at size 36, and
// the prose on the right contains a `<PuzzleIcon/>` chip inlined between
// a localized prefix and suffix. The chip visually stands in for
// Chrome's puzzle-piece toolbar button so the prose reads:
//
//   Click the [⋮⋮⋮] puzzle icon next to your address bar, then the pin
//   next to Clipper.
//
// The prior implementation (Phase 5 plan-15) used a literal
// `[puzzle icon → pin Clipper]` text fallback — replaced here by the
// SVG chip per gap W5 in 260526-1ck-GAP.md.
//
// i18n shape: 3-segment split (prefix + inline chip + suffix). The chip
// itself carries its own `aria-label` (welcome_pin_step_puzzle_aria) so
// screen readers announce "puzzle icon" between the segments.

import { BrandMark } from '@/components/BrandMark';
import { PuzzleIcon } from './PuzzleIcon';

export function PinStep() {
  return (
    <section className="bg-card border border-border rounded-lg p-5 flex items-center gap-4">
      <div className="flex-none w-16 h-16 bg-muted border border-border rounded-[10px] flex items-center justify-center">
        <BrandMark size={36} title={null} />
      </div>
      <div className="flex-1">
        <h3 className="text-[15px] font-semibold mb-1 text-foreground-strong">
          {chrome.i18n.getMessage('welcome_pin_step_title')}
        </h3>
        <p className="text-[13px] text-muted-foreground leading-snug">
          {chrome.i18n.getMessage('welcome_pin_step_body_prefix')}
          <PuzzleIcon />
          {chrome.i18n.getMessage('welcome_pin_step_body_suffix')}
        </p>
      </div>
    </section>
  );
}
