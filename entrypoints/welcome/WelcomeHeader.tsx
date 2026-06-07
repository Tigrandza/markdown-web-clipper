// entrypoints/welcome/WelcomeHeader.tsx
//
// Quick-260526-1ck (rewrite) — welcome-page brand header with the canvas's
// two-line accent H1 treatment (.design/project/welcome.jsx lines 13-23).
// Line 1 ("One keystroke.") in default ink; line 2 ("Clean Markdown.") in
// the rust accent token via `text-accent`. The two lines live in two
// separate i18n keys (welcome_heading + welcome_heading_line2) so
// translators can reorder them per locale (Japanese may want
// "Clean Markdown / One keystroke" — translator's call).
//
// Sub-heading copy rewritten to match the canvas's value-prop statement:
// "Clip any webpage to high-fidelity Markdown — tables, code blocks, math,
// footnotes — saved exactly where you keep your notes."

import { BrandMark } from '@/components/BrandMark';

export function WelcomeHeader() {
  return (
    <header className="text-center space-y-4 flex flex-col items-center max-w-[540px] mx-auto">
      <BrandMark size={48} title="Clipper" />
      <h1 className="text-4xl font-bold tracking-tight leading-[1.05] text-foreground-strong">
        {chrome.i18n.getMessage('welcome_heading')}
        <br />
        <span className="text-accent">
          {chrome.i18n.getMessage('welcome_heading_line2')}
        </span>
      </h1>
      <p className="text-[15px] text-muted-foreground leading-relaxed max-w-[480px]">
        {chrome.i18n.getMessage('welcome_subheading')}
      </p>
    </header>
  );
}
