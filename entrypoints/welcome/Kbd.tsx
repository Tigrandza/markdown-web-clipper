// entrypoints/welcome/Kbd.tsx
//
// Quick-260526-1ck — inline keyboard-cap chip for the welcome tour cards.
// Sourced verbatim from .design/project/welcome.jsx (Kbd component, lines
// 92-99). The chip is purely presentational — the literal key glyphs
// (`⌥`, `⇧`, `S`, `C`) live in the JSX call site, not in i18n catalogs,
// matching the existing `welcome_tour_step_2_title` precedent that
// keeps keyboard chords untranslated (Latin glyphs only).
//
// Visual spec: mono 11px font, 1px border with a 2px bottom-border (the
// classic key-cap shadow trick), 4px radius, background-color is the
// page background so the chip reads "key cap on the page surface".

import type { ReactNode } from 'react';

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd
      className="inline-flex items-center font-mono text-[11px] px-[5px] py-px mx-px border border-border border-b-2 rounded-[4px] bg-background text-foreground"
    >
      {children}
    </kbd>
  );
}
