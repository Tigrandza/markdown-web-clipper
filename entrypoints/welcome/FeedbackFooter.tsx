// entrypoints/welcome/FeedbackFooter.tsx
//
// Quick-260526-1ck (rewrite) — welcome-page feedback footer (canvas
// .design/project/welcome.jsx lines 58-69). Eyebrow + 3 outline buttons,
// each with a leading icon at 14px.
//
//   - Eyebrow uppercase "HAVE FEEDBACK?" (CSS-uppercased; the en source
//     string stays Sentence-case "Have feedback?" so translators don't
//     have to maintain caps per locale).
//   - All 3 buttons use the SAME outline variant (no primary-fill among
//     them) — matches canvas gap W10 and reads as a single "triad of
//     feedback channels" rather than "the loud one and two also-rans".
//   - Icons: MessageSquare + Mail from lucide-react; GitHub mark is an
//     inline SVG because lucide-react 1.14.0 (this repo's pinned version)
//     does NOT export `Github`. The inline SVG is the canonical Octicon
//     mark-github path — same shape lucide ships at 0.300+ — and stays
//     trivially small (~0.5 KB of JSX, no extra bundle weight).
//
// Original phase 5 plan-15 (REQ-FEEDBACK-02 / D-25) safety posture
// preserved: `target="_blank" rel="noopener noreferrer"` on the two
// http-scheme links; mailto: omits it (mail-handoff is not a window
// opener).

import { MessageSquare } from 'lucide-react';
import {
  FEEDBACK_FORM_URL,
  GITHUB_ISSUES_URL,
} from '@/lib/feedback/links';

// Inline GitHub mark — canonical Octicon `mark-github` path. lucide-react
// 1.14.0 has no `Github` export so we render the SVG directly. Sized at
// h-3.5 w-3.5 (14px) to match the lucide-icon siblings.
function GithubMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      aria-hidden="true"
      fill="currentColor"
    >
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.1.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.87-1.54-3.87-1.54-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.08-.12-.29-.52-1.47.11-3.06 0 0 .97-.31 3.18 1.18.92-.26 1.92-.39 2.91-.39 1 0 1.99.13 2.91.39 2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.77.11 3.06.74.8 1.19 1.82 1.19 3.08 0 4.42-2.69 5.39-5.25 5.68.41.35.78 1.04.78 2.1 0 1.52-.01 2.74-.01 3.11 0 .3.21.66.8.55 4.56-1.52 7.85-5.83 7.85-10.9C23.5 5.65 18.35.5 12 .5z" />
    </svg>
  );
}

// Outline-anchor class — extracted so the three CTAs render identically.
// Mirrors the `Button variant="outline"` shape from src/components/ui/button.tsx
// but specialized for anchors (Buttons render <button>, not <a>). Hover uses
// `bg-muted` not `bg-accent` per the conventions hint.
const CTA_CLASS =
  'inline-flex items-center gap-1.5 h-9 px-4 rounded-md border border-input bg-card text-foreground hover:bg-muted hover:border-border-strong text-sm font-medium tracking-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';

export function FeedbackFooter() {
  return (
    <footer className="border-t border-border pt-8 space-y-3">
      <div className="text-[12px] uppercase tracking-[0.08em] font-semibold text-muted-foreground mb-3">
        {chrome.i18n.getMessage('welcome_footer_heading')}
      </div>
      <div className="flex flex-wrap gap-2">
        <a
          href={FEEDBACK_FORM_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={CTA_CLASS}
        >
          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
          {chrome.i18n.getMessage('feedback_cta_share')}
        </a>
        <a
          href={GITHUB_ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={CTA_CLASS}
        >
          <GithubMark className="h-3.5 w-3.5" />
          {chrome.i18n.getMessage('feedback_cta_github')}
        </a>
      </div>
    </footer>
  );
}
