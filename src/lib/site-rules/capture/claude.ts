// src/lib/site-rules/capture/claude.ts
//
// D-45 scroll-capture for claude.ai.
//
// Turn hooks: `[data-testid="user-message"]`, `[data-testid="assistant-message"]`
// and `.font-claude-response`. All three are PER-TURN. Both data-testid values
// matter — plan 07-03 patched a real upstream Defuddle bug where
// `assistant-message` was matched by the extractor's selector but then dropped
// by `extractMessages()`, silently losing every assistant turn on that DOM
// variant. Counting BOTH here means this helper's turn count and the patched
// extractor's turn count refer to the same set of elements.
//
// `.font-claude-response` is the per-turn assistant hook Defuddle's
// ClaudeExtractor actually reads (`article.classList.contains(
// 'font-claude-response')`). It carries the claude.ai DOM variant that ships no
// data-testid attributes at all — the shape of `claude-long.html`. That variant
// is why a WRAPPER-ONLY selector is not an option: it matched nothing there,
// `runScrollCapture` returned `stopReason: 'no-turns'`, and scroll capture
// silently did nothing — exactly the truncated long-conversation clip D-45
// exists to prevent. `__tests__/realConfig.test.ts` pins that variant so the
// constraint stays two-sided.
//
// `.font-claude-message` — the WRAPPER around the thread — was ALSO in this
// selector until phase 07.1 plan 05, on the reasoning that "a capture selector
// answers 'did scrolling mount MORE stuff?', only the DELTA matters, so
// over-counting is free". That was true of `runScrollCapture` and false of
// everything built on this config since. `accumulator.ts` treats every match as
// an independently clonable, orderable, RE-INSERTABLE turn, so the wrapper
// became a phantom turn holding the whole mounted window: a 24-turn thread
// accumulated 44 entries and re-insertion left 119 matches in the user's live
// page with turn text duplicated (CR-01). The wrapper is gone, and
// `accumulator.ts`'s nesting guard rejects any container match structurally, so
// re-adding one here cannot corrupt a clip again — it would just be dead weight.
//
// Claude collapses tool-use / thinking blocks behind disclosure buttons whose
// content is part of the conversation, so those get expanded during the walk.
//
// WHAT THIS CONFIG CAN AND CANNOT DO on `claude.ai/chat/…` (measured live
// 2026-08-26, same corpus conversation as the §5 benchmark):
//   The app page pins its mounted window at ~5 turns and EVICTS WHILE IT
//   MOUNTS. Programmatic `scrollTop` writes move the offset freely (0 →
//   10,793) with zero change to the mounted set; trusted user scrolling swaps
//   the window's CONTENTS while the count stays ~5. The DOM therefore never
//   holds the thread, at any scroll position, by any means available to a
//   content script — which is the whole of the 4-of-24 clip this phase fixes.
//
//   The sweep below cannot beat that and does not try. Completeness on the app
//   page comes from `accumulator.ts`, which keeps every turn the eviction
//   throws away. The sweep still carries share pages and still expands
//   tool-use / thinking blocks, so it stays.

import {
  runScrollCapture,
  type CaptureEnv,
  type CaptureOutcome,
  type ScrollCaptureConfig,
} from './scrollCapture';

export const CLAUDE_CAPTURE_CONFIG: ScrollCaptureConfig = {
  site: 'claude',
  // PER-TURN hooks only. Never a thread wrapper — see the header (CR-01).
  turnSelector:
    '[data-testid="user-message"], [data-testid="assistant-message"], .font-claude-response',
  containerSelectors: [
    'div.overflow-y-auto[class*="flex"]',
    'main div.overflow-y-auto',
    '[class*="overflow-y-auto"]',
    'main',
  ],
  // Role component of the content-hash turn key. Every element `turnSelector`
  // matches is a single turn, so exactly one of these probes hits.
  roleSelectors: {
    user: '[data-testid="user-message"]',
    assistant: '[data-testid="assistant-message"], .font-claude-response',
  },
  expandSelectors: [
    'button[aria-label*="Expand" i]',
    'button[aria-label*="Show" i]',
    'button[data-testid*="expand" i]',
  ],
  // LIVE-02 — "view all" was here and is deliberately gone.
  //
  // On 2026-08-27 a live clip navigated the page to /chats mid-clip: the sweep
  // ran against a wrongly-resolved container (the sidebar — LIVE-01) which
  // holds a button reading "View all conversations", and this pattern matched
  // it on "view all". "View all" is a NAVIGATION verb — it takes you somewhere
  // else — where every other alternative here reveals more of the page you are
  // on. A navigation verb in an expansion pattern is a page the sweep can
  // destroy under the user, whatever container it is scoped to.
  //
  // THIS COMMENT USED TO CLAIM MORE THAN THE CODE DID, and the correction is
  // worth keeping. It read: "Plan 08's containment invariant keeps the sweep
  // inside the thread, so that specific control is already out of reach;
  // removing the alternative is defence in depth." That was false as shipped.
  // Plan 08 delivered CONTAINER RESOLUTION, which confines SCROLLING and fixes
  // the completeness predicate; it never touched the click path, and
  // `clickExpandControls` went on taking a whole `Document`. The register
  // (07.1-SECURITY.md, T-07.1-30) counted the claim as a mitigation, so a
  // sentence in a comment stood in for a guard that did not exist — which is
  // how the sweep was still reaching Gemini's overflow menus in September.
  // Containment is real as of quick-260907-sec: `clickExpandControls` now takes
  // a `ScrollContainerResolution` and fails closed when it is not `measured`.
  // Removing this alternative is defence in depth on top of that, and it is
  // still the right removal on its own terms.
  //
  // Non-global on purpose: a /g/ regex carries lastIndex between `.test()`
  // calls and would silently skip every other candidate.
  expandTextPattern: /\b(show more|expand|see more|continue)\b/i,
  maxIterations: 100,
  maxExpandClicks: 40,
  timeoutMs: 10_000,
  stableRounds: 2,
  stepRatio: 0.8,
  settleMs: 200,
};

/**
 * Force every virtualized Claude turn into the DOM before extraction.
 * Bounded by construction; never throws.
 */
export async function capture(env?: CaptureEnv): Promise<CaptureOutcome> {
  return runScrollCapture(CLAUDE_CAPTURE_CONFIG, env);
}
