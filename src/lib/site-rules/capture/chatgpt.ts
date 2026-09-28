// src/lib/site-rules/capture/chatgpt.ts
//
// D-45 scroll-capture for chatgpt.com.
//
// Turn hook: `[data-testid^="conversation-turn"]` — the SAME attribute
// `ChatGPTExtractor.canExtract()` keys off in Defuddle (and the one plan 07-03
// had to add to `__tests__/site-rules/__fixtures__/chatgpt.html` before the
// fixture exercised the real extractor at all). Counting the exact elements
// the extractor consumes is what makes "the loop finished" mean "extraction
// will see every turn".
//
// WHAT THIS CONFIG CAN AND CANNOT DO — read this before trusting the sweep.
//
// This file used to claim "ChatGPT keeps older turns mounted once they have
// been scrolled into view, so a single top→bottom pass is sufficient". That is
// FALSE, and was already false for the share page when it was written (measured
// 2026-08-22: 5 turns mounted at load, 15 at the peak of a full sweep, 24
// distinct across it — a windowing virtualizer, which is why the sweep has an
// accumulator at all).
//
// On 2026-08-21 OpenAI made the APP page worse still: `chatgpt.com/c/…` now
// SERVER-PAGINATES the thread in ~5-turn chunks, loaded only on real upward
// scroll, and older chunks are PREPENDED above the live window. Measured live
// on 2026-08-26 against the corpus conversation:
//
//   el.scrollTop = 0            offset moves → ZERO new turns mounted
//   el.scrollBy({top:2000})     offset moves → ZERO new turns mounted
//   el.scrollIntoView(…)        offset moves → ZERO new turns mounted
//   synthetic WheelEvent        no scroll at all
//   REAL (trusted) wheel input  mounts turns — 5 ids became 8
//
// The mounted set was byte-identical across all four programmatic attempts, and
// non-contiguous ({8,9,10,16..20}). Turn 1's text has zero occurrences anywhere
// in the client's state, and the initial `/backend-api/conversation` response is
// ~16.9KB against a ~45KB conversation: the older turns are not in the browser
// at all until the user scrolls for them.
//
// So on the app page this config's sweep is a NO-OP by design, not by accident.
// Completeness there comes from `accumulator.ts`, which keeps every turn that
// the USER's scrolling mounts. The sweep below still carries the share page and
// still expands "Continue generating" / collapsed reasoning blocks, which is
// why it stays.
//
// `data-testid` remains the right SELECTOR (it matches the app page correctly)
// and is no longer used as a KEY: its numbering is window-relative there. See
// `turnIdentity.ts`.
//
// SELECTOR CONTRACT (phase 07.1 plan 05, CR-01): `turnSelector` must match each
// turn EXACTLY ONCE and must never match a container of other turns.
// `[data-testid^="conversation-turn"]` satisfies this — the turns are siblings —
// which is why the chatgpt path was already correct when claude's was not, and
// why `__tests__/realConfig.test.ts` uses this config as its control. That test
// asserts the accumulator's nesting guard stays INERT here: a non-zero
// `nestedRejected` on chatgpt would mean the markup grew a wrapper, not that the
// guard is working.

import {
  runScrollCapture,
  type CaptureEnv,
  type CaptureOutcome,
  type ScrollCaptureConfig,
} from './scrollCapture';

export const CHATGPT_CAPTURE_CONFIG: ScrollCaptureConfig = {
  site: 'chatgpt',
  turnSelector: '[data-testid^="conversation-turn"]',
  containerSelectors: [
    'main div.overflow-y-auto',
    'main [class*="overflow-y-auto"]',
    '[class*="react-scroll-to-bottom"] > div',
    'main',
  ],
  // Feeds the role component of the content-hash turn key. `data-message-
  // author-role` is ChatGPT's own per-message marker and is NOT window-relative
  // the way `data-testid` numbering is.
  roleSelectors: {
    user: '[data-message-author-role="user"]',
    assistant: '[data-message-author-role="assistant"]',
  },
  expandSelectors: [
    'button[data-testid="continue-generating"]',
    'button[aria-label*="Continue" i]',
    'button[aria-label*="Expand" i]',
  ],
  expandTextPattern: /\b(show more|expand|continue generating|see more)\b/i,
  maxIterations: 100,
  maxExpandClicks: 30,
  timeoutMs: 10_000,
  stableRounds: 2,
  stepRatio: 0.8,
  settleMs: 200,
};

/**
 * Force every virtualized ChatGPT turn into the DOM before extraction.
 * Bounded by construction; never throws.
 */
export async function capture(env?: CaptureEnv): Promise<CaptureOutcome> {
  return runScrollCapture(CHATGPT_CAPTURE_CONFIG, env);
}
