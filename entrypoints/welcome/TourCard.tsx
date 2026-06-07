// entrypoints/welcome/TourCard.tsx
//
// Quick-260526-1ck — numbered tour card primitive (canvas welcome.jsx
// lines 75-90). Each card is a horizontal `<article>` with a 28x28 round
// mono-numbered circle on the left + heading/body on the right. The
// numbered circle replaces the prior "1." / "2." / "3." string prefixes
// that the WelcomeHeader's tour copy carried — the circle is now the
// visual ordinal.
//
// `body` accepts a ReactNode (not just a string) because the canvas
// embeds inline `<Kbd>` chips into the body prose for the keyboard-shortcut
// steps. The numbered span carries `aria-hidden` so screen readers
// announce only the heading + body — the visual ordinal is decoration
// (the heading text already conveys the step ordering).

import type { ReactNode } from 'react';

interface Props {
  num: string;
  title: string;
  body: ReactNode;
}

export function TourCard({ num, title, body }: Props) {
  return (
    <article className="bg-card border border-border rounded-lg px-5 py-[18px] flex gap-[18px] items-start">
      <span
        aria-hidden="true"
        className="flex-none w-7 h-7 rounded-full bg-muted border border-border text-muted-foreground font-mono text-[13px] font-semibold flex items-center justify-center"
      >
        {num}
      </span>
      <div className="flex-1 pt-px">
        <h3 className="text-[15px] font-semibold mb-1 text-foreground-strong">
          {title}
        </h3>
        <p className="text-[13px] text-muted-foreground leading-relaxed">
          {body}
        </p>
      </div>
    </article>
  );
}
