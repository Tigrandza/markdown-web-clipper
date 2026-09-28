// src/lib/site-rules/aichat/turnSelectors.ts
//
// D-43 — the single source of truth for "what counts as a conversation turn"
// on each of the three AI-chat sites, plus the speaker label the model turn is
// expected to carry.
//
// WHY THIS FILE EXISTS:
//   Two independent things assert "every turn present" (the first half of the
//   D-43 shipping bar):
//     1. `__tests__/site-rules/aichat-rubric.test.ts` — offline, against the
//        frozen fixture corpus.
//     2. `scripts/ai-chat-canary.ts` — weekly, against a LIVE shared
//        conversation (D-48).
//   If those two drifted apart, the canary could report green against a
//   selector the rubric no longer uses (or vice versa), and the "closes
//   WINDOWS #2" claim would be hollow. They import from here instead.
//
// RELATIONSHIP TO `../capture/*.ts`:
//   The capture configs have their OWN `turnSelector`, and it is deliberately
//   NOT the same string. Capture counts "did more turns mount?" and is allowed
//   to over-count for that purpose — Gemini's capture selector matches both
//   `.conversation-container` AND the `user-query` / `model-response` elements
//   inside it, so one turn can count as two. That is harmless for a growth
//   signal and wrong for a turn COUNT. The selectors below are the counting
//   ones: exactly the elements the corresponding Defuddle extractor consumes,
//   one match per turn.

/** The three AI-chat sites covered by the D-43 shipping bar. */
export type AiChatSite = 'chatgpt' | 'claude' | 'gemini';

/**
 * One match per conversation turn, mirroring each site's Defuddle extractor:
 *
 * - `chatgpt` — `[data-testid^="conversation-turn-"]` is the wrapper
 *   `ChatGPTExtractor.canExtract()` keys off.
 * - `claude` — both `data-testid` message variants plus the
 *   `.font-claude-response` variant; the assistant-message case is the one
 *   `patches/defuddle@0.19.1.patch` had to fix upstream (it was dropped).
 * - `gemini` — the Angular custom element names, which outlive the hashed
 *   utility classes around them. The share pages served at
 *   `gemini.google.com/share/<id>` use a DIFFERENT element for the model turn
 *   (`response-container` inside a `share-turn-viewer`) and carry no
 *   `model-response` at all, so counting only the app names saw the user turns
 *   and silently missed every reply. The share variant is scoped under
 *   `share-turn-viewer` on purpose: an app page has no `share-turn-viewer`, so
 *   a DOM that ever served both element names cannot double-count a turn.
 */
export const AI_CHAT_TURN_SELECTORS: Readonly<Record<AiChatSite, string>> =
  Object.freeze({
    chatgpt: '[data-testid^="conversation-turn-"]',
    claude:
      'div[data-testid="user-message"], div[data-testid="assistant-message"], div.font-claude-response',
    gemini: 'user-query, model-response, share-turn-viewer response-container',
  });

/**
 * The `## ` heading text `shapeAiChatTurns` is expected to emit for a MODEL
 * turn on each site. User turns are always normalised to `User` (D-44).
 *
 * Treat these as the *expected* label, not a hard contract: D-44 explicitly
 * allows an arbitrary model name, so a mismatch here is a signal worth looking
 * at (the vendor renamed its assistant) rather than proof of a broken clip.
 */
export const AI_CHAT_MODEL_LABELS: Readonly<Record<AiChatSite, string>> =
  Object.freeze({
    chatgpt: 'ChatGPT',
    claude: 'Claude',
    gemini: 'Gemini',
  });

/** The label every USER turn is normalised to (D-44). */
export const AI_CHAT_USER_LABEL = 'User';
