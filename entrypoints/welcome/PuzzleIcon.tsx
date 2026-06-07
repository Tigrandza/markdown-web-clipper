// entrypoints/welcome/PuzzleIcon.tsx
//
// Inline puzzle-piece chip rendered between the welcome PinStep prose
// segments: "Click the [🧩] puzzle icon next to your address bar". The
// glyph mirrors Chrome's actual puzzle-piece toolbar button (single
// outlined piece), so users can map the instruction to what they see in
// the browser chrome without bundling a Chrome screenshot (which would
// pin the asset to a specific Chrome version).
//
// Glyph: lucide-react `Puzzle` — the canvas's earlier 3×3-dot grid did
// not match Chrome's current toolbar button and read as an unrelated
// "menu/grid" affordance.
//
// Threat note (T-1ck-02): React renders the lucide SVG via JSX — no
// `dangerouslySetInnerHTML`, no DOM-string concatenation.
//
// Accessibility: the chip is marked `role="img"` with a localized
// `aria-label` (`welcome_pin_step_puzzle_aria`) so screen readers
// announce "puzzle icon" inline between the prose's prefix/suffix
// segments. The lucide SVG itself is `aria-hidden` via the wrapper.

import { Puzzle } from 'lucide-react';

export function PuzzleIcon() {
  return (
    <span
      role="img"
      aria-label={chrome.i18n.getMessage('welcome_pin_step_puzzle_aria')}
      className="inline-flex items-center justify-center align-middle mx-0.5 w-[18px] h-[18px] rounded-[4px] bg-muted border border-border"
    >
      <Puzzle size={12} strokeWidth={2} aria-hidden />
    </span>
  );
}
