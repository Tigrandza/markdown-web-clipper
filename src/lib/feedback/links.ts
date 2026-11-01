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

// ---------------------------------------------------------------------------
// quick-261028-kyp (D-2) — "Report this problem" link from the popup's
// generic clip-failure toast. It opens FEEDBACK_FORM_URL with Tally hidden
// fields prefilled from the query string.
//
// Privacy rule: the URL reaches a third party (tally.so), so it carries only
//   version — the extension version (same for every user of a release)
//   error   — the error code, else the message with every URL replaced by
//             "[url]", whitespace collapsed, capped at REPORT_ERROR_MAX_CHARS
//   site    — the page HOSTNAME only, never path / query / fragment
// The builder has no stack input on purpose: the stack never enters the URL.
// Callers build the URL inside the click handler, so nothing is computed or
// sent before the user clicks.
// ---------------------------------------------------------------------------

/** Max length of the `error` query param (cleaned message fallback). */
export const REPORT_ERROR_MAX_CHARS = 200;

/** Hostname-only guard: letters, digits, dot, hyphen. Anything else (a
 *  slash, colon, '?', '#', space) means a caller passed more than a host. */
const HOSTNAME_ONLY = /^[A-Za-z0-9.-]+$/;

/** Any `scheme://...` token — page URLs, chrome-extension:// URLs, etc. */
const URL_TOKEN = /\S+:\/\/\S+/g;

/**
 * Hostname of a tab URL, for http(s) pages only. Returns '' for anything
 * else (chrome://, chrome-extension://, file://, empty, unparseable).
 */
export function siteFromTabUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.hostname;
  } catch {
    return '';
  }
}

function cleanErrorMessage(message: string): string {
  return message
    .replace(URL_TOKEN, '[url]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, REPORT_ERROR_MAX_CHARS);
}

/**
 * Build the prefilled Tally feedback URL for a failed clip. Empty values are
 * omitted; with nothing left it returns FEEDBACK_FORM_URL unchanged.
 */
export function buildReportProblemUrl(input: {
  version: string;
  code?: string;
  message?: string;
  site?: string;
}): string {
  const params = new URLSearchParams();
  const version = input.version.trim();
  if (version) params.set('version', version);

  const code = (input.code ?? '').trim();
  const error = code || cleanErrorMessage(input.message ?? '');
  if (error) params.set('error', error);

  const site = (input.site ?? '').trim();
  if (site && HOSTNAME_ONLY.test(site)) params.set('site', site);

  // URLSearchParams encodes a space as '+'. Swap to %20, which every parser
  // decodes as a space (Tally's '+' handling is unverified). Safe because a
  // literal '+' is already serialized as %2B.
  const query = params.toString().replace(/\+/g, '%20');
  return query ? `${FEEDBACK_FORM_URL}?${query}` : FEEDBACK_FORM_URL;
}
