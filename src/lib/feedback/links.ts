// src/lib/feedback/links.ts
// Phase 5 plan-15 (D-25 / REQ-FEEDBACK-02 single source-of-truth).
// Both the welcome-page footer (entrypoints/welcome/FeedbackFooter.tsx) AND
// the Settings Feedback section (entrypoints/options/sections/Feedback.tsx)
// import from this module. Editing either URL here propagates to both
// surfaces with zero drift risk. D-26 mandates TWO Tally forms — the
// uninstall survey is a SEPARATE form from the feedback channel.
//
// Free edition: the mailto support address was removed (it referenced the
// Pro product domain). The free edition routes support through the public
// MIT GitHub issues tracker + the hosted Tally feedback form.

/** Tally hosted form for in-product feedback (D-25 share-feedback CTA). */
export const FEEDBACK_FORM_URL = 'https://tally.so/r/WOje7v';

/** Tally hosted form for uninstall reason capture (D-26). MUST be a DIFFERENT
 *  form than FEEDBACK_FORM_URL — distinct schema (multi-choice + free text)
 *  and distinct Tally dashboard for triage. */
export const UNINSTALL_FORM_URL = 'https://tally.so/r/7RpJyR';

/** Public free-tier MIT repo per memory project_free_repo_task.md. */
export const GITHUB_ISSUES_URL = 'https://github.com/Tigrandza/markdown-web-clipper/issues';
