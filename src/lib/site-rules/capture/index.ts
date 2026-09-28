// src/lib/site-rules/capture/index.ts
//
// D-45 — site → capture-helper dispatch, invoked by the content script BEFORE
// AI-chat extraction (see entrypoints/content.ts).
//
// Contract:
//   runCaptureHelper(host) de-virtualizes the conversation on the three AI-chat
//   hosts of the D-43 shipping bar and is a NO-OP everywhere else. Non-AI-chat
//   pages pay one lowercase + a lookup in a 3-entry table: zero DOM work, zero
//   awaits of consequence, zero behavior change.
//
// SCOPE CONTAINMENT (T-07-05-02, Elevation of Privilege):
//   `AI_CHAT_CAPTURE_HOSTS` is an EXACT-MATCH allow-list — no subdomain
//   wildcards, no `.endsWith()`. `evil-chatgpt.com` and `chatgpt.com.attacker
//   .example` both fail to match. The three entries are exactly the hosts of
//   the three `builtin/{chatgpt,claude,gemini}.ts` urlPatterns, so the helper
//   can never run on a page the site rules don't already claim. Everything
//   still executes under the existing `activeTab` grant — this file adds no
//   permission and no host_permissions (verified: wxt.config.ts untouched).
//
// GEMINI IS DISPATCHED FIRST in the table below, per D-43's planner note that
// Gemini's DOM churn is the schedule risk for the whole AI-chat bar.
//
// HONEST LIMIT — what scroll-capture can and cannot do:
//   All three sites currently LAZY-MOUNT turns (mounted turns stay mounted once
//   scrolled past), which is why a top→bottom walk de-virtualizes the whole
//   conversation. A true WINDOWING virtualizer, which unmounts turns as they
//   leave the viewport, cannot be defeated by scrolling alone — the DOM
//   physically never holds every turn at once. `CaptureOutcome.retainedAllTurns`
//   detects exactly that case (final turn count < peak turn count observed), so
//   if a site switches strategies the outcome says so instead of the clip
//   quietly truncating again.

import { normalizeHost } from './host';
import { capture as captureGemini, GEMINI_CAPTURE_CONFIG } from './gemini';
import { capture as captureChatGPT, CHATGPT_CAPTURE_CONFIG } from './chatgpt';
import { capture as captureClaude, CLAUDE_CAPTURE_CONFIG } from './claude';
import type {
  CaptureEnv,
  CaptureOutcome,
  CaptureSite,
  ScrollCaptureConfig,
} from './scrollCapture';

export type {
  CaptureEnv,
  CaptureOutcome,
  CaptureSite,
  ScrollCaptureConfig,
} from './scrollCapture';

// Phase 07.1 — the persistent accumulator is re-exported here so the content
// script (and plans 02/04, which drive the same instance) have ONE import site
// for "capture on this host", exactly as they already do for the D-45 sweep.
export {
  createTurnAccumulator,
  DEFAULT_MAX_ENTRIES,
  type AccumulatedTurn,
  type TurnAccumulator,
  type TurnAccumulatorConfig,
  type TurnAccumulatorEnv,
} from './accumulator';
export {
  RECOVERED_TURN_ATTR,
  turnContentKey,
  normalizeTurnText,
  type TurnRoleSelectors,
} from './turnIdentity';

// Phase 07.1 plan 02 — guided completion (D-07.1-5). Same single-import-site
// rule as the accumulator above: the content script must not need a second
// path into this directory, or the allow-lists stop being greppable from one
// place. `guided.ts` imports `normalizeHost` from './host' rather than from
// here, so this re-export does not create a cycle.
export {
  isGuidedSurface,
  isGuidedSurfaceUrl,
  createGuidedClipController,
  stepCompleteness,
  readCompletenessSample,
  INITIAL_COMPLETENESS,
  GUIDED_PENDING_CODE,
  GUIDED_FINALIZE_TYPE,
  GUIDED_BANNER_SELECTOR,
  TOP_EPSILON,
  TOP_STABLE_MS,
  type ClipDecision,
  type GuidedCaptureMode,
  type GuidedClipController,
  type GuidedConfig,
  type GuidedFinalizeMessage,
  type GuidedState,
} from './guided';

type CaptureFn = (env?: CaptureEnv) => Promise<CaptureOutcome>;

/**
 * Exact hostnames → capture helper. Gemini first (D-43 sequencing).
 * Keys MUST stay in sync with the urlPattern hosts in ../builtin/*.ts.
 */
export const AI_CHAT_CAPTURE_HOSTS: Readonly<Record<string, CaptureSite>> =
  Object.freeze({
    'gemini.google.com': 'gemini',
    'chatgpt.com': 'chatgpt',
    'claude.ai': 'claude',
  });

const CAPTURE_HELPERS: Readonly<Record<CaptureSite, CaptureFn>> = Object.freeze({
  gemini: captureGemini,
  chatgpt: captureChatGPT,
  claude: captureClaude,
});

/**
 * Site → the config both the D-45 sweep and the persistent accumulator read.
 *
 * One table, so a selector fix can never reach the sweep and miss the
 * accumulator (or the reverse) — that divergence is exactly how a capture path
 * goes quietly dead.
 */
export const CAPTURE_CONFIGS: Readonly<Record<CaptureSite, ScrollCaptureConfig>> =
  Object.freeze({
    gemini: GEMINI_CAPTURE_CONFIG,
    chatgpt: CHATGPT_CAPTURE_CONFIG,
    claude: CLAUDE_CAPTURE_CONFIG,
  });

/** The capture config for a host, or null when capture must not run there. */
export function resolveCaptureConfig(host: string): ScrollCaptureConfig | null {
  const site = resolveCaptureSite(host);
  return site ? CAPTURE_CONFIGS[site] : null;
}

/**
 * Normalize a `location.hostname` (or `location.host`) for exact matching.
 *
 * The implementation moved to `./host.ts` in phase 07.1 plan 02 so `guided.ts`
 * can share it without importing this module (which re-exports `guided.ts` —
 * the two together would be an evaluation-order cycle around the frozen tables
 * above). Re-exported here so the public surface is unchanged.
 */
export { normalizeHost } from './host';

/** The AI-chat site for a host, or null when capture must not run. */
export function resolveCaptureSite(host: string): CaptureSite | null {
  return AI_CHAT_CAPTURE_HOSTS[normalizeHost(host)] ?? null;
}

/**
 * Run the scroll/expand capture helper for `host`, forcing all virtualized
 * conversation turns into the DOM before extraction.
 *
 * Returns the capture outcome (advisory — useful in tests and for future
 * diagnostics) or `null` when the host is not an AI-chat site. NEVER throws and
 * NEVER rejects: a capture failure must degrade to "clip what is on screen",
 * exactly the pre-D-45 behavior, rather than break the user's clip.
 */
export async function runCaptureHelper(
  host: string,
  env?: CaptureEnv,
): Promise<CaptureOutcome | null> {
  const site = resolveCaptureSite(host);
  if (!site) return null; // non-AI-chat page — zero overhead
  try {
    return await CAPTURE_HELPERS[site](env);
  } catch {
    return null;
  }
}
