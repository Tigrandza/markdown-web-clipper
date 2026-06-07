// entrypoints/options/sections/Feedback.tsx
// Phase 5 plan-15 (REQ-FEEDBACK-01 / D-25) — Settings → Feedback section.
// Three-CTA triad (Tally LINK-OUT / mailto / GitHub) sharing the SAME
// src/lib/feedback/links.ts source-of-truth the welcome-page footer reads
// (entrypoints/welcome/FeedbackFooter.tsx). The e2e parity test
// (e2e/feedback-cta-links.spec.ts Test 3) locks the cross-surface
// invariant so any future drift in either surface trips CI.
//
// External-link safety: target="_blank" + rel="noopener noreferrer" on the
// two http-scheme CTAs (T-15-WELCOME-02). The mailto: link does not need
// target/rel (it triggers a mail-app handoff, not a navigation).

import {
  FEEDBACK_FORM_URL,
  GITHUB_ISSUES_URL,
} from '@/lib/feedback/links';

// Mirrors the prop signature used by every other section in App.tsx's
// SECTION_COMPONENTS map; subroute is unused here (Feedback has no
// deep-links / sub-paths).
export function Feedback(_props: { subroute: string }) {
  return (
    <section className="space-y-6">
      <header className="space-y-2">
        <h2 className="text-2xl font-semibold">
          {chrome.i18n.getMessage('feedback_section_title')}
        </h2>
        <p className="text-muted-foreground">
          {chrome.i18n.getMessage('feedback_section_body')}
        </p>
      </header>
      <div className="flex flex-wrap gap-3">
        <a
          href={FEEDBACK_FORM_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center h-9 px-4 rounded-md bg-primary text-primary-foreground border border-primary hover:bg-primary-hover hover:border-primary-hover text-sm font-medium tracking-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          {chrome.i18n.getMessage('feedback_cta_share')}
        </a>
        <a
          href={GITHUB_ISSUES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center justify-center h-9 px-4 rounded-md border border-input bg-card text-foreground hover:bg-muted hover:border-border-strong text-sm font-medium tracking-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        >
          {chrome.i18n.getMessage('feedback_cta_github')}
        </a>
      </div>
    </section>
  );
}
