// src/lib/site-rules/capture/gemini.ts
//
// D-45 scroll-capture for gemini.google.com — SEQUENCED FIRST and given the
// most defensive configuration in this directory, because D-43's planner note
// names Gemini's DOM churn as the schedule risk for the whole AI-chat bar.
//
// Gemini's conversation DOM (Angular custom elements):
//   <infinite-scroller class="chat-history">
//     <div class="conversation-container">
//       <user-query>…</user-query>
//       <model-response>…</model-response>
//     </div>
//     …
//   </infinite-scroller>
//
// `.conversation-container` is the same hook `geminiRule.contentSelector`
// already targets (builtin/gemini.ts, G2), so the capture helper and the site
// rule agree on what a turn is — turns we force into the DOM are exactly the
// turns extraction will read.
//
// CHURN INSURANCE — three independent layers, so a rename breaks at most one:
//   1. Element-name selectors (`user-query`, `model-response`). Angular custom
//      element names are far stickier than the hashed utility classes around
//      them.
//   2. Container auto-detection in `resolveScrollContainer`: if every selector
//      below rots, the engine still finds "the scrollable ancestor of a turn".
//   3. Text/aria label matching for expand controls, which survives class
//      renames entirely.
//
// Gemini also collapses long answers behind "Show more" and keeps alternate
// answers behind "Show drafts", so it gets the largest click budget here.

import {
  runScrollCapture,
  type CaptureEnv,
  type CaptureOutcome,
  type ScrollCaptureConfig,
} from './scrollCapture';

export const GEMINI_CAPTURE_CONFIG: ScrollCaptureConfig = {
  site: 'gemini',
  // Counting containers AND bare turn elements keeps the count meaningful even
  // if one of the two element names is renamed.
  turnSelector: '.conversation-container, user-query, model-response',
  containerSelectors: [
    'infinite-scroller.chat-history',
    'infinite-scroller',
    '.chat-history',
    '#chat-history',
    'chat-window',
    'main',
  ],
  // Role component of the content-hash turn key. The Angular element names are
  // the stickiest thing on this DOM (see CHURN INSURANCE above); the share
  // variant's `response-container` is included so a share page resolves the
  // same roles as the app page.
  roleSelectors: {
    user: 'user-query',
    assistant: 'model-response, response-container',
  },
  expandSelectors: [
    'button.show-more-button',
    '.show-more-button',
    'button[aria-label*="Show more" i]',
    'button[aria-label*="Expand" i]',
    'button[aria-label*="drafts" i]',
    // LIVE-18 — `message-content button[mattooltip*="more" i]` was here and is
    // deliberately gone. It was dead code with a live blast radius.
    //
    // DEAD: the captured DOM in `__tests__/site-rules/__fixtures__/gemini-share.html`
    // contains zero `mattooltip` attributes. Gemini spells it `gemtooltip` and puts
    // it on a `<gem-icon-button>` custom element, not on a `<button>` — so this
    // selector could not match anything and bought no churn insurance at all.
    //
    // DANGEROUS: the one thing in that fixture reading "more" is
    // `gemtooltip="More options"` on the overflow-menu trigger. A bare `*="more"`
    // substring is aimed straight at the control we must never press, so the day
    // Gemini renames the attribute this selector would resolve a menu opener on
    // its first try. Same argument as claude.ts's LIVE-02 removal: a matcher whose
    // only plausible hit is an ACTION does not belong in an expansion list.
    //
    // Its replacement is the real expander standing next to that trigger in the
    // same fixture — `data-test-id="luminous-expand-button"`, which is also how
    // claude.ts spells its third selector.
    'button[data-test-id*="expand" i]',
  ],
  // Non-global on purpose: a /g/ regex carries lastIndex between `.test()`
  // calls and would silently skip every other candidate.
  expandTextPattern:
    /\b(show more|show drafts|expand|see more|continue|read more|view more)\b/i,
  maxIterations: 120,
  maxExpandClicks: 60,
  timeoutMs: 12_000,
  stableRounds: 3,
  stepRatio: 0.8,
  settleMs: 220,
};

/**
 * Force every virtualized Gemini turn into the DOM before extraction.
 * Bounded by construction; never throws.
 */
export async function capture(env?: CaptureEnv): Promise<CaptureOutcome> {
  return runScrollCapture(GEMINI_CAPTURE_CONFIG, env);
}
