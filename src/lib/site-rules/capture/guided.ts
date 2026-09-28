// src/lib/site-rules/capture/guided.ts
//
// Phase 07.1 plan 02 — guided completion on paginating app surfaces (D-07.1-5).
//
// ─── WHY THIS EXISTS ───────────────────────────────────────────────────────
//
// On 2026-08-21 chatgpt.com's APP pages started server-paginating
// conversations, and claude.ai's app pages keep a ~5-turn window that evicts
// while it mounts. Measured live across three sessions (2026-08-26, recorded in
// .planning/debug/aichat-app-page-clip-broken.md, kill-chain rows 1-8): NO
// programmatic scroll — `scrollTop=`, `scrollBy`, `scrollIntoView`, a synthetic
// `WheelEvent` — mounts a single additional turn there. Only genuinely trusted
// user input does.
//
// The permission-free levers that WOULD work were all closed by the phase
// decisions: `chrome.debugger` (D-07.1-2), the vendor conversation API
// (D-07.1-3), React-internals scroll levers (D-07.1-4). What is left is the
// user's own scroll — so D-07.1-5 makes it the completion mechanism, and makes
// the waiting VISIBLE.
//
// The bar this clears is success criterion 2: a clip attempted at the bottom of
// a thread with no scrolling must produce an EXPLICIT partial state, never a
// silent 5-turn file. Silence was the actual bug; a slower clip is not.
//
// ─── THE COMPLETENESS SIGNAL ───────────────────────────────────────────────
//
// RESEARCH item 5 left the choice of signal open. It is decided here, and it
// deliberately involves NO `data-testid` numbering — plan 01 measured that
// numbering as WINDOW-relative on app pages, i.e. actively misleading.
//
// A conversation counts as complete when the precedence graph over the turns
// about to be emitted is a SINGLE CONNECTED CHAIN, and then EITHER (a) or (b)
// below. Connectivity is a precondition on both, never an alternative to them:
//
//   (a) the resolved conversation container was MEASURED — we actually found
//       this page's own scroller — and it has no meaningful scroll range
//       (`scrollHeight - clientHeight <= MIN_SCROLL_RANGE`). The whole thread
//       is mounted; there is nothing above to load. This is the short-thread
//       case and it resolves on the first sample, so short threads never see a
//       banner at all.
//
//       "MEASURED" carries the whole weight of clause (a) (CR-02). Without it
//       the clause fails OPEN: `resolveScrollContainer` never returns null —
//       its last resort is `doc.scrollingElement`/`documentElement` — and on an
//       app-shell page that fallback's range is ≈0. So the day both the site
//       selectors and the ancestor walk rot (both are class-name based, and
//       both sites rewrite classes), "we could not measure the conversation"
//       and "the conversation is short" produce the same verdict, and that
//       verdict is *proceed with a silent clip*. That is precisely the 4-of-24
//       outcome success criterion 2 exists to eliminate, so an unmeasurable
//       sample is treated as NOT complete and the banner holds.
//
//   (b) THE TOP IS OBSERVED STABLE: `scrollTop <= TOP_EPSILON` continuously for
//       TOP_STABLE_MS, while the accumulator is live, AND the accumulated count
//       did not change during that window, AND no turn was prepended above the
//       first accumulated entry during it.
//
// Why all three clauses in (b):
//   - "at the top" alone is not enough: chatgpt PREPENDS an older chunk above
//     the live window and leaves the user's offset near zero, so a naive
//     scrollTop check fires while history is still arriving.
//   - "count unchanged" catches the ordinary case of turns still streaming in.
//   - "head unchanged" catches the case the count MISSES: an eviction traded
//     for a prepend leaves `size()` flat while the conversation grew upward.
//     That is the measured chatgpt behavior, not a hypothetical.
//
// WHY CONNECTIVITY SITS ABOVE BOTH OF THEM (LIVE-04, measured 2026-08-27):
//   (a) and (b) both read the SCROLLER, and a scroller says nothing about
//   whether the turns already collected can be put in a justified order. A clip
//   that satisfied (b) exactly as designed — at the top, count settled, head
//   unmoved — emitted a five-component precedence graph as a 24-turn
//   conversation: every turn present, each block internally correct, User/Claude
//   alternation intact in 22 of 23 places, and almost every question sitting
//   above a different question's answer. It read as complete.
//
//   `accumulator.stats().componentCount` is the direct signal. One component
//   means every adjacency in the emitted order was OBSERVED; more than one
//   means the order between blocks is the discovery-id tie-break, which on
//   these pages is roughly reverse conversation order. Scroll stability was
//   only ever a proxy for this, and it is a proxy that fails silently.
//
//   Holding on a fragmented graph is not a dead end: the banner keeps asking
//   the user to scroll, and closing the gap is precisely the interaction that
//   mounts the missing bridging window. The honest alternatives are to OBTAIN
//   the missing edges or to DECLARE the result incomplete — never to order the
//   components by id, DOM position or timestamp, which is guessing dressed up
//   as evidence and would restore the same scramble in a new arrangement.
//
// The predicate is a pure function of a sample, so every behavior above is a
// unit test over numbers rather than over a page we cannot simulate.
//
// ─── WHAT DOES *NOT* HAPPEN WHILE PENDING ──────────────────────────────────
//
// The D-45 programmatic sweep NEVER runs in the guided flow — not while
// pending, and since LIVE-13 not at finalize either. It is proven to mount
// nothing on these surfaces (kill-chain row 1), moving the scroll offset would
// corrupt the very input the completeness predicate reads, and its self-scroll
// at finalize time frightened a live UAT user who had just been coached to
// hold still ("the page starts scrolling here and there, I don't know what to
// do"). The accumulator already holds every turn the user's trusted scrolling
// mounted; there is nothing left for a sweep to find. Share pages and Gemini —
// which never construct this controller — keep their sweep, where it works.
//
// ─── COST ──────────────────────────────────────────────────────────────────
//
// T-07.1-06 (DoS): the pending state is passive — one poll interval and the
// accumulator's existing observer. No timers-on-timers, no retry storm, no
// unbounded growth. `Clip now (partial)` and `Dismiss` are always available,
// and `destroy()` tears everything down on navigation.

import { MIN_SCROLL_RANGE, resolveScrollContainerDetailed } from './scrollCapture';
import type {
  CaptureSite,
  ScrollCaptureConfig,
  ScrollContainerResolution,
} from './scrollCapture';
import type { TurnAccumulator } from './accumulator';
import {
  createGuidedBanner,
  removeGuidedBanners,
  GUIDED_BANNER_SELECTOR,
  type GuidedBanner,
  type GuidedBannerHandlers,
  type GuidedBannerStrings,
} from './banner';

export {
  GUIDED_BANNER_SELECTOR,
  GUIDED_BANNER_ATTR,
  GUIDED_BANNER_VALUE,
  GUIDED_ACTION_ATTR,
} from './banner';

/** Capture modes the guided path applies to. `selection` is never guided. */
export type GuidedCaptureMode = 'auto' | 'full-page';

/** The error code the content script answers a held clip with. */
export const GUIDED_PENDING_CODE = 'GUIDED_PENDING';

/** The runtime message the finalized clip dispatches to the service worker. */
export const GUIDED_FINALIZE_TYPE = 'GUIDED_CLIP_FINALIZE';

/**
 * Sub-pixel slack for "the user is at the top". Both sites animate the last few
 * pixels of a scroll-to-top, and a browser's fractional device-pixel offsets
 * mean an exact zero is not reliably reachable.
 */
export const TOP_EPSILON = 8;

/**
 * How long the top has to hold, unchanged, before we believe it. Long enough
 * that a chatgpt pagination round trip (measured ~400-900ms) lands inside the
 * window and resets it; short enough that a user who scrolled to the top of a
 * settled thread is not left staring at a banner.
 */
export const TOP_STABLE_MS = 1500;

/** How often the pending state re-samples. Cheap: three property reads. */
export const DEFAULT_POLL_MS = 250;

/**
 * How long the SUCCESS terminal state stays up before retiring itself
 * (DIV-07.1-09). Long enough to read one line and a filename; short enough that
 * a receipt does not become litter on a page the user is still reading.
 *
 * The FAILURE state has no equivalent constant, deliberately: it is dismissed
 * by hand only. A failure the user never saw is a silent failure.
 */
export const SUCCESS_DISMISS_MS = 3000;

// ---------------------------------------------------------------------------
// 1. Which surfaces are guided
// ---------------------------------------------------------------------------

/**
 * Host → the path predicate that identifies a PAGINATING conversation there.
 *
 * EXACT-MATCH host keys, for the same reason `AI_CHAT_CAPTURE_HOSTS` is exact
 * (T-07-05-02): a suffix match would let `chatgpt.com.attacker.example` mount
 * our UI. Gemini is deliberately absent — it clips 26/26 today (phase 07.1
 * scope: "Out: gemini app page, no work needed"), so guiding it would add a
 * banner to a page that does not need one.
 *
 * Share paths are excluded on BOTH hosts. They serve the whole thread as static
 * markup, the D-45 sweep already completes there, and they are the fallback the
 * banner's own hint points at — a banner on a share page would be advising the
 * user to go somewhere they already are.
 */
// Moved to ./guidedSurface (vault-regrant-false-aichat): the popup needs this
// predicate inside a click handler and must not pay for this module's
// scrollCapture + banner imports to get it. Re-exported so the content script
// keeps its single import site into this directory.
export { isGuidedSurface, isGuidedSurfaceUrl } from './guidedSurface';

// ---------------------------------------------------------------------------
// 2. The completeness predicate
// ---------------------------------------------------------------------------

export interface CompletenessSample {
  /** Monotonic-enough wall clock in ms. */
  readonly now: number;
  readonly scrollTop: number;
  /** `scrollHeight - clientHeight` of the resolved conversation container. */
  readonly scrollRange: number;
  /**
   * True when `scrollTop`/`scrollRange` came from the conversation's OWN
   * scroller. False when container resolution fell through to the document —
   * in which case the two numbers above describe the page shell, not the
   * conversation, and prove nothing about completeness (CR-02).
   */
  readonly measured: boolean;
  /** `accumulator.size()` — distinct turns collected so far. */
  readonly size: number;
  /** Content key of the FIRST accumulated entry, or null when empty. */
  readonly firstKey: string | null;
  /**
   * `accumulator.stats().componentCount` — weakly-connected components of the
   * precedence graph over the turns about to be emitted (LIVE-04).
   *
   * 0 = nothing accumulated, 1 = every adjacency in the order was observed,
   * more = the order BETWEEN blocks is the discovery-id tie-break and nothing
   * else. Only `> 1` is a missing-evidence signal; 0 is "there is no order to
   * get wrong", which is why an empty accumulator does not hold the clip.
   */
  readonly componentCount: number;
  /** `accumulator.stats().unjustifiedJunctions` — adjacent pairs in the emitted
   * order with no observed edge. Zero means the order was reconstructed from
   * evidence; anything else means some of it was guessed. */
  readonly unjustifiedJunctions: number;
  /** `accumulator.stats().orderAmbiguous` — the emitted order is not the only
   * one the observed edges allow. THE completeness signal; see clause (0d). */
  readonly orderAmbiguous: boolean;
}

export interface CompletenessState {
  /** When the current uninterrupted at-top window began; null when not at top. */
  readonly atTopSince: number | null;
  /** `size` at the moment the current window began. */
  readonly sizeAtTop: number;
  /** `firstKey` at the moment the current window began. */
  readonly firstKeyAtTop: string | null;
}

export type CompletenessReason = 'no-scroll-range' | 'top-stable';

export interface CompletenessStep {
  readonly state: CompletenessState;
  readonly complete: boolean;
  readonly reason: CompletenessReason | null;
}

export const INITIAL_COMPLETENESS: CompletenessState = Object.freeze({
  atTopSince: null,
  sizeAtTop: -1,
  firstKeyAtTop: null,
});

/**
 * Fold one observation into the completeness state.
 *
 * Pure: same inputs, same outputs, no clock and no DOM. Everything the guided
 * flow decides rests on this function, so it is testable without a browser.
 */
export function stepCompleteness(
  prev: CompletenessState,
  sample: CompletenessSample,
): CompletenessStep {
  // (0) CR-02 — WE COULD NOT MEASURE THIS PAGE. Fail CLOSED.
  //
  // No conversation scroller was resolved, so `scrollTop` and `scrollRange`
  // below describe the document shell rather than the thread. There is no
  // reading of them that can establish completeness, and the cost of guessing
  // wrong in the permissive direction is the silent partial clip this whole
  // module exists to prevent. Hold instead, and let the user resolve it
  // explicitly with "Clip now (partial)" — an honest partial beats a silent
  // one. The state is reset rather than carried, so an at-top window can never
  // accrue out of samples that measured nothing.
  //
  // This is NOT "always hold": a genuinely short conversation still resolves a
  // real container and takes clause (a) on its first sample. `measured`, not
  // the range, is what tells the two apart.
  if (!sample.measured) {
    return { state: INITIAL_COMPLETENESS, complete: false, reason: null };
  }

  // (0b) LIVE-04 — THE PRECEDENCE GRAPH IS IN PIECES. Fail CLOSED.
  //
  // The clauses below all read the SCROLLER. That was only ever a proxy: what
  // decides whether the emitted order is derivable from evidence is whether a
  // single connected chain covers every turn about to be emitted. More than one
  // component means at least one adjacency was never observed, so the order
  // BETWEEN components is the accumulator's discovery-id tie-break and nothing
  // more — and on these pages discovery order is roughly REVERSE conversation
  // order, because a clip starts at the bottom and the user scrolls up.
  //
  // Measured 2026-08-27: a clip that satisfied clause (b) exactly as designed —
  // at the top, count settled, head unmoved — emitted a five-component graph as
  // a 24-turn conversation. Every turn present, blocks internally correct,
  // User/Claude alternation intact in 22 of 23 places, and almost every question
  // sitting above a different question's answer. It read as complete, which is
  // strictly worse than a visibly short clip.
  //
  // Holding is not a dead end: the banner keeps asking the user to scroll, and
  // scrolling the gap shut is exactly the interaction that mounts the missing
  // bridging window. The alternative — ordering the components by id, DOM
  // position or timestamp — is guessing dressed up as evidence.
  //
  // ONLY `> 1` HOLDS. Zero components means nothing was accumulated, so there
  // is no order to get wrong; treating "not exactly 1" as fragmented would hold
  // every non-conversation clip for ever. Connectivity can only ever ADD a
  // reason to hold — it never completes a clip the clauses below would not.
  // SUPERSEDED CRITERION, kept because it is cheap and still sufficient to
  // hold: a fragmented graph is always unjustified. It is NOT sufficient to
  // COMPLETE, which is what the junction check below exists for.
  if (sample.componentCount > 1) {
    return { state: INITIAL_COMPLETENESS, complete: false, reason: null };
  }

  // (0c) EVERY STEP IN THE ORDER MUST HAVE BEEN OBSERVED.
  //
  // Connectivity was this gate's first criterion and it was too weak — proven
  // 2026-08-28, after it shipped and failed to fire on the live page it was
  // written for. Observe `U2 → A3` and then `U1 → A3`, which is what an upward
  // scroll produces whenever a later pair is seen before an earlier one, and
  // the undirected graph is ONE component. But `U1` and `U2` are both roots,
  // their relative order falls to the discovery-id tie-break, and the emitted
  // order is `U2, U1, A3` against a truth of `U1, U2, A3`.
  //
  // Connectivity asks whether the graph is in one piece. The property that
  // actually matters is whether it pins down a TOTAL order — whether every
  // adjacent pair in the output was actually observed adjacent. That is what
  // `unjustifiedJunctions` counts, and zero is the only value that makes the
  // emitted order a reconstruction rather than a guess.
  //
  // The live evidence for the distinction: a slow scroll produced a clip whose
  // HEAD was correctly ordered — those windows overlapped — while its middle
  // was still scrambled, with this gate never firing because the graph was,
  // technically, connected.
  if (sample.unjustifiedJunctions > 0) {
    return { state: INITIAL_COMPLETENESS, complete: false, reason: null };
  }

  // (0d) THE ORDER MUST BE THE ONLY ONE THE EVIDENCE ALLOWS.
  //
  // Both clauses above shipped as the gate and both stayed silent on the live
  // clip they were written for. Instrumented on a real signed-in claude.ai
  // thread, 2026-08-28, at the sample that completed:
  //
  //     entries 24 · components 1 · junctions 0 · edges 32
  //
  // A 24-turn chain needs 23 edges. The nine extra are false ADJACENCIES —
  // claude's evicting window mounts turns with holes, so two DOM neighbours
  // that are not conversation neighbours get an edge. They make the graph
  // BRANCH, so several valid orders exist. Kahn walked one of them; every
  // consecutive pair genuinely had an edge, so `junctions` was 0 and the graph
  // was in one piece, so `componentCount` was 1 — and the clip was still
  // scrambled.
  //
  // The question was never "is each step supported?" but "does the evidence
  // admit only ONE answer?". A topological order is unique iff exactly one node
  // has in-degree zero at every step; the moment two are ready, the tie-break
  // invents the answer. That is what `orderAmbiguous` reports, and it subsumes
  // both clauses above — a disconnected graph has multiple roots at step one,
  // and two roots sharing a successor are ready together.
  if (sample.orderAmbiguous) {
    return { state: INITIAL_COMPLETENESS, complete: false, reason: null };
  }

  // (a) Nothing to scroll — the whole thread is already mounted.
  if (sample.scrollRange <= MIN_SCROLL_RANGE) {
    return { state: prev, complete: true, reason: 'no-scroll-range' };
  }

  // (b) Away from the top: no window can be running.
  if (sample.scrollTop > TOP_EPSILON) {
    return { state: INITIAL_COMPLETENESS, complete: false, reason: null };
  }

  const started: CompletenessState = {
    atTopSince: sample.now,
    sizeAtTop: sample.size,
    firstKeyAtTop: sample.firstKey,
  };

  // First sample at the top, or the thread changed under us: (re)start the
  // window. A count change means turns are still arriving; a first-key change
  // means the page PREPENDED older history, which is the case a count check
  // misses entirely when a prepend is paired with an eviction.
  if (
    prev.atTopSince === null ||
    prev.sizeAtTop !== sample.size ||
    prev.firstKeyAtTop !== sample.firstKey
  ) {
    return { state: started, complete: false, reason: null };
  }

  const held = sample.now - prev.atTopSince;
  if (held >= TOP_STABLE_MS) {
    return { state: prev, complete: true, reason: 'top-stable' };
  }
  return { state: prev, complete: false, reason: null };
}

/**
 * Read a sample from the live container + accumulator. Never throws.
 *
 * Takes the RESOLUTION rather than a bare `Element` (CR-02): the caller must
 * hand over whether the container is the conversation's own scroller, because
 * that fact is not recoverable from the element afterwards, and it is the fact
 * the predicate's fail-closed branch turns on. `null` — a resolution that threw
 * outright — is unmeasurable by definition.
 */
export function readCompletenessSample(
  resolution: ScrollContainerResolution | null,
  accumulator: TurnAccumulator,
  now: number,
): CompletenessSample {
  let scrollTop = 0;
  let scrollRange = 0;
  const container = resolution?.container ?? null;
  const measured = resolution?.measured === true && !!container;
  if (container) {
    scrollTop = finite(container.scrollTop);
    scrollRange = finite(container.scrollHeight) - finite(container.clientHeight);
  }
  let size = 0;
  let firstKey: string | null = null;
  // 0, not 1: an unreadable accumulator has told us nothing about
  // connectivity, and clause (0b) must not invent a reason to hold out of a
  // failure. The pre-existing clauses already fail closed on `measured`.
  let componentCount = 0;
  // 0 for the same reason as componentCount: an unreadable accumulator has not
  // told us the order is unjustified, and this clause must not invent a hold.
  let unjustifiedJunctions = 0;
  // false, not true: an unreadable accumulator has not told us the order is
  // ambiguous, and this clause must not invent a hold out of a failure.
  let orderAmbiguous = false;
  try {
    size = accumulator.size();
    firstKey = accumulator.entries()[0]?.key ?? null;
    const s = accumulator.stats();
    componentCount = s.componentCount;
    unjustifiedJunctions = s.unjustifiedJunctions;
    orderAmbiguous = s.orderAmbiguous;
  } catch {
    /* an accumulator failure degrades to "not complete", never to a throw */
  }
  return {
    now,
    scrollTop,
    scrollRange,
    size,
    firstKey,
    measured,
    componentCount,
    unjustifiedJunctions,
    orderAmbiguous,
  };
}

function finite(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

// ---------------------------------------------------------------------------
// 3. The controller
// ---------------------------------------------------------------------------

export type GuidedState =
  | 'idle'
  | 'pending'
  | 'finalizing'
  | 'done'
  | 'cancelled';

/** What the content script should do with the clip request it is holding. */
export type ClipDecision = 'proceed' | 'pending';

/** The `ScrollCaptureConfig` slice the controller needs. */
export interface GuidedConfig {
  readonly site: CaptureSite;
  readonly turnSelector: string;
  readonly containerSelectors: readonly string[];
  readonly roleSelectors?: ScrollCaptureConfig['roleSelectors'];
}

/**
 * Destinations the SW's headless pipeline can dispatch (LIVE-14).
 */
export type GuidedDest = 'download' | 'copy' | 'vault' | 'obsidian';

export interface GuidedFinalizeMessage {
  readonly type: typeof GUIDED_FINALIZE_TYPE;
  readonly mode: GuidedCaptureMode;
  /**
   * The destination the user REQUESTED when this clip was held (LIVE-14).
   * Omitted for entry points that genuinely mean "whatever I used last"
   * (keyboard shortcut, context menu); the SW then falls back to
   * loadLastDest. Without this field the popup's explicit choice was LOST
   * the moment the clip went pending: the finalize resolved to the last
   * SUCCESSFUL destination on the origin, and a held clip never records one
   * — a deadlock in which Obsidian could never become reachable on a
   * paginating host. Live UAT: vault granted, Obsidian clicked, file
   * downloaded anyway.
   */
  readonly dest?: GuidedDest;
}

export interface GuidedControllerOptions {
  readonly config: GuidedConfig;
  readonly accumulator: TurnAccumulator;
  readonly doc?: Document;
  readonly now?: () => number;
  readonly schedule?: (fn: () => void, ms: number) => number;
  readonly unschedule?: (id: number) => void;
  /**
   * One-shot timer, for the success terminal state's auto-dismiss. Separate
   * from `schedule` because that one is an INTERVAL — the polling clock — and
   * conflating the two would make a 3s receipt fire every 3s.
   */
  readonly scheduleOnce?: (fn: () => void, ms: number) => number;
  readonly cancelOnce?: (id: number) => void;
  readonly pollMs?: number;
  /** Overrides `SUCCESS_DISMISS_MS`. Tests only. */
  readonly successDismissMs?: number;
  /** Dispatch GUIDED_CLIP_FINALIZE to the service worker. */
  readonly dispatchFinalize?: (msg: GuidedFinalizeMessage) => Promise<unknown>;
  /** Localized banner copy. Defaults to `chrome.i18n`. */
  readonly strings?: GuidedBannerStrings;
  /** Banner factory — swapped out only in tests that need a spy. */
  readonly createBanner?: (
    doc: Document,
    strings: GuidedBannerStrings,
    handlers: GuidedBannerHandlers,
  ) => GuidedBanner;
}

export interface GuidedClipController {
  /**
   * The single entry point the content script calls on every CLIP_TAB.
   *
   * `'proceed'` — clip inline, right now (completeness established, or this is
   * the service worker's own capture during finalize).
   * `'pending'` — the clip is being held; show the user the banner and answer
   * the caller with a GUIDED_PENDING envelope.
   */
  /** `dest` is the popup's explicit destination for THIS clip, if any. */
  requestClip(mode: GuidedCaptureMode, dest?: GuidedDest): ClipDecision;
  state(): GuidedState;
  /** True once the user pressed "Clip now (partial)" for the current clip. */
  acceptedPartial(): boolean;
  /** The explicit partial escape. Resolves when the finalize dispatch settles. */
  acceptPartial(): Promise<void>;
  /** Cancel the pending clip. Nothing is dispatched. */
  dismiss(): void;
  /** Tear everything down (navigation, or the injection going away). */
  destroy(): void;
}

/**
 * Default copy source. Content scripts DO have `chrome.i18n`, and it is
 * synchronous, so there is no loading state to design around. Falls back to
 * empty strings rather than throwing on a context where it is missing.
 */
function defaultStrings(): GuidedBannerStrings {
  const get = (key: string, subs?: string[]): string => {
    try {
      const api = (globalThis as { chrome?: { i18n?: { getMessage?: unknown } } })
        .chrome?.i18n?.getMessage;
      if (typeof api !== 'function') return '';
      return (api as (k: string, s?: string[]) => string)(key, subs) ?? '';
    } catch {
      return '';
    }
  };
  return {
    collecting: (count) => get('guided_banner_collecting', [String(count)]),
    hint: get('guided_banner_hint'),
    clipNow: get('guided_banner_clip_now'),
    dismiss: get('guided_banner_dismiss'),
    finalizing: get('guided_banner_finalizing'),
    saved: get('guided_banner_saved'),
    failed: get('guided_banner_failed'),
    retry: get('guided_banner_retry'),
    fragmented: get('guided_banner_fragmented'),
    gap: get('guided_banner_gap'),
    partial: get('guided_banner_partial'),
  };
}

/**
 * What the service worker actually answered.
 *
 * `browser.runtime.sendMessage` RESOLVES with a failure envelope rather than
 * rejecting — the subtlety the pre-CR-04 code missed. So "did it work" is a
 * question about the resolved VALUE, and only a transport-level problem (the SW
 * gone, the tab navigating) reaches the `catch`.
 */
interface FinalizeOutcome {
  readonly ok: boolean;
  /** The saved path, when the envelope carried one. */
  readonly savedAs: string | null;
  /** A user-facing failure message, when the envelope carried one. */
  readonly message: string | null;
  /**
   * A replacement for the banner's standing failure line, when the service
   * worker sent one (vault-regrant-false-aichat).
   *
   * Read separately from `message` because it overrides a DIFFERENT line: the
   * headline, not the detail. The one outcome that sends it is a clip
   * preserved as a download after the vault grant lapsed — still a failure
   * (the vault has no note, and Retry is the fix), but "Couldn't save this
   * clip" would be a false statement about a file that exists.
   */
  readonly headline: string | null;
  /**
   * Whether the banner should offer Retry (quick-260906-gej).
   *
   * Defaults to TRUE, and that default is load-bearing: for every failure that
   * wrote nothing, re-dispatching the finalize is free and is genuinely the
   * fix, so an envelope that says nothing about retryability must keep the
   * button. Only the lapsed-vault-grant outcome sends `false`, because by then
   * a file already exists and a re-run can only produce a second one.
   */
  readonly retryable: boolean;
}

/** Read the SW's reply defensively — it crosses a process boundary. */
function readFinalizeEnvelope(value: unknown): FinalizeOutcome {
  const envelope = (value ?? {}) as {
    ok?: unknown;
    savedAs?: unknown;
    error?: { message?: unknown; headline?: unknown; retryable?: unknown };
  };
  const savedAs = typeof envelope.savedAs === 'string' ? envelope.savedAs : null;
  const message =
    typeof envelope.error?.message === 'string' ? envelope.error.message : null;
  const headline =
    typeof envelope.error?.headline === 'string' ? envelope.error.headline : null;
  // Strict `=== true`: an undefined reply (a handler that answered nothing) is
  // NOT a success. That is the shape a dropped channel takes, and treating it
  // as "saved" would reinstate exactly the silence this fixes.
  // Strict `=== false`: anything else — absent, undefined, a garbled value
  // that crossed the process boundary badly — keeps Retry. Losing the recovery
  // for every ordinary failure would be a far worse bug than showing it once
  // where it is useless.
  const retryable = envelope.error?.retryable !== false;
  return { ok: envelope.ok === true, savedAs, message, headline, retryable };
}

export function createGuidedClipController(
  options: GuidedControllerOptions,
): GuidedClipController {
  const doc = options.doc ?? document;
  const accumulator = options.accumulator;
  const now = options.now ?? (() => Date.now());
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const schedule =
    options.schedule ??
    ((fn: () => void, ms: number) =>
      setInterval(fn, ms) as unknown as number);
  const unschedule =
    options.unschedule ??
    ((id: number) => {
      clearInterval(id as unknown as ReturnType<typeof setInterval>);
    });
  const scheduleOnce =
    options.scheduleOnce ??
    ((fn: () => void, ms: number) =>
      setTimeout(fn, ms) as unknown as number);
  const cancelOnce =
    options.cancelOnce ??
    ((id: number) => {
      clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
    });
  const successDismissMs = options.successDismissMs ?? SUCCESS_DISMISS_MS;
  const dispatchFinalize =
    options.dispatchFinalize ?? (async () => undefined as unknown);
  const makeBanner = options.createBanner ?? createGuidedBanner;
  const strings = options.strings ?? defaultStrings();

  let state: GuidedState = 'idle';
  let completeness: CompletenessState = INITIAL_COMPLETENESS;
  let banner: GuidedBanner | null = null;
  let unsubscribe: (() => void) | null = null;
  let timer: number | null = null;
  let pendingMode: GuidedCaptureMode = 'auto';
  /** The requested destination for the pending clip, if the caller sent one. */
  let pendingDest: GuidedDest | undefined;
  let userAcceptedPartial = false;
  /**
   * Whether the precedence graph was FRAGMENTED at the moment the user pressed
   * "Clip now (partial)" (LIVE-04).
   *
   * Read at accept time rather than at report time because that is the state
   * the clip was taken in — the page can keep mutating between accept and
   * report, and the thing the user needs told about is the file they now have.
   */
  let fragmentedAtAccept = false;
  /**
   * Whether the conversation was NOT established complete at the moment the
   * user pressed "Clip now (partial)" (LIVE-11).
   *
   * `fragmentedAtAccept` above only ever covered the ORDER. A clip that is
   * cleanly ordered and simply SHORT — five turns of twenty-four, which is what
   * the live fast scroll produced — satisfied it and said nothing, in the
   * banner or in the file. That is the original silent-partial bug in a
   * narrower form, so the test is the completeness predicate itself rather than
   * any one of its inputs: if the predicate would not have completed this clip,
   * the clip is partial, whatever the reason.
   */
  let partialAtAccept = false;
  let destroyed = false;
  /** The success terminal state's auto-dismiss timer, while one is armed. */
  let dismissTimer: number | null = null;

  /**
   * Resolve the container fresh each sample — SPAs replace their scrollers.
   *
   * Returns the RESOLUTION, not the element: whether we found the real scroller
   * is the input clause (0) of the predicate turns on (CR-02), and a throw here
   * is itself an unmeasurable page.
   */
  function resolution(): ScrollContainerResolution | null {
    try {
      return resolveScrollContainerDetailed(
        options.config as ScrollCaptureConfig,
        doc,
      );
    } catch {
      return null;
    }
  }

  /** One observation. Returns true when the conversation is complete. */
  function sampleOnce(): boolean {
    const step = stepCompleteness(
      completeness,
      readCompletenessSample(resolution(), accumulator, now()),
    );
    completeness = step.state;
    return step.complete;
  }

  function stopWatching(): void {
    if (timer !== null) {
      try {
        unschedule(timer);
      } catch {
        /* ignore */
      }
      timer = null;
    }
    if (unsubscribe) {
      try {
        unsubscribe();
      } catch {
        /* ignore */
      }
      unsubscribe = null;
    }
  }

  function stopDismissTimer(): void {
    if (dismissTimer === null) return;
    try {
      cancelOnce(dismissTimer);
    } catch {
      /* ignore */
    }
    dismissTimer = null;
  }

  function teardownBanner(): void {
    stopDismissTimer();
    try {
      banner?.destroy();
    } catch {
      /* ignore */
    }
    banner = null;
    // Belt-and-braces: if a page moved our node, the selector sweep still
    // clears it. A banner that outlives its controller is a banner in a clip.
    removeGuidedBanners(doc);
  }

  /**
   * True once a discontinuity has been observed (LIVE-10) — the user scrolled
   * past content nobody ever saw. Advisory: it changes what the banner ADVISES,
   * never whether the clip completes. That decision stays with
   * `stepCompleteness`, which already sees the jump through
   * `unjustifiedJunctions`.
   */
  function gapDetected(): boolean {
    try {
      return accumulator.stats().jumps > 0;
    } catch {
      return false; // an unreadable accumulator has not told us there is a gap
    }
  }

  function refreshCount(): void {
    try {
      banner?.setCount(accumulator.size(), gapDetected());
    } catch {
      /* ignore */
    }
  }

  /** Clear any partial declaration left on the accumulator by an earlier clip. */
  function clearPartialNotice(): void {
    try {
      accumulator.setPartialNotice(null);
    } catch {
      /* ignore */
    }
  }

  function beginPending(mode: GuidedCaptureMode, dest?: GuidedDest): void {
    pendingMode = mode;
    pendingDest = dest;
    userAcceptedPartial = false;
    fragmentedAtAccept = false;
    partialAtAccept = false;
    clearPartialNotice();
    state = 'pending';

    if (banner) {
      // A second clip while pending refreshes the ONE banner (idempotency
      // rule 3 in banner.ts) — never stacks a second.
      refreshCount();
      return;
    }

    banner = makeBanner(doc, strings, {
      onClipNow: () => {
        void acceptPartial();
      },
      onDismiss: () => {
        dismiss();
      },
      onRetry: () => {
        void retryFinalize();
      },
      onTerminalDismiss: () => {
        teardownBanner();
      },
    });
    refreshCount();

    try {
      unsubscribe = accumulator.onChange(() => {
        refreshCount();
      });
    } catch {
      unsubscribe = null;
    }

    timer = schedule(() => {
      if (state !== 'pending') return;
      // A gap can appear without the turn count changing, so the advice line
      // is refreshed on the poll rather than only on `onChange`.
      refreshCount();
      if (sampleOnce()) void finalize();
    }, pollMs);
  }

  /**
   * Dispatch the finalize and REPORT what came back. Shared by the first
   * attempt and by "Retry".
   *
   * The banner is NOT torn down here. That is the whole of CR-04: it used to be
   * removed in a `finally` on every path, so "clip saved", "clip failed
   * downstream" and "clip was never dispatched" produced the identical
   * user-visible outcome — the banner disappeared. The banner is the only
   * channel this flow has (the popup is closed by construction, and PRIV-01
   * rules out `chrome.notifications`), so it has to stay and say which of the
   * three happened.
   */
  async function dispatchAndReport(): Promise<void> {
    let outcome: FinalizeOutcome;
    try {
      const reply = await dispatchFinalize({
        type: GUIDED_FINALIZE_TYPE,
        mode: pendingMode,
        ...(pendingDest ? { dest: pendingDest } : {}),
      });
      // sendMessage RESOLVES with a failure envelope. Inspecting the value is
      // what makes a downstream failure visible at all.
      outcome = readFinalizeEnvelope(reply);
    } catch {
      // Transport-level: a sleeping service worker, a tab mid-navigation. The
      // user gets the same failure line with no specific message, because we
      // genuinely do not know anything more.
      // A transport failure IS retryable — the SW may simply have been asleep.
      outcome = {
        ok: false,
        savedAs: null,
        message: null,
        headline: null,
        retryable: true,
      };
    }

    if (outcome.ok) {
      state = 'done';
      try {
        // A saved clip we could not establish as complete says so on the
        // receipt. Anything else is the silent partial LIVE-04 and LIVE-11
        // measured — once as a scramble, once as a five-turn file.
        banner?.setSaved(outcome.savedAs, successNotice());
      } catch {
        /* ignore */
      }
      // The receipt retires itself; the failure state never does.
      stopDismissTimer();
      try {
        dismissTimer = scheduleOnce(() => {
          dismissTimer = null;
          teardownBanner();
        }, successDismissMs);
      } catch {
        // No timer available — leave the banner up rather than tearing it down
        // blind. Click-to-dismiss still works.
        dismissTimer = null;
      }
      return;
    }

    // `cancelled` rather than a new state: it already means "this clip did not
    // happen", and it is the value `requestClip` treats as "start over", which
    // is exactly right after a failure the user may want to retry from scratch.
    state = 'cancelled';
    try {
      banner?.setFailed(outcome.message, {
        headline: outcome.headline,
        retry: outcome.retryable,
      });
    } catch {
      /* ignore */
    }
  }

  /**
   * Stop pending → dispatch. NO SWEEP — deliberately (LIVE-13, 2026-08-30).
   *
   * Until now finalize ran the D-45 programmatic sweep first, on the theory
   * that it could "harvest anything that became client-side mountable during
   * the user's loading scroll". On the ONLY surfaces this controller runs on —
   * claude/chatgpt APP pages — that theory is refuted by this phase's founding
   * measurement: the kill chain proved NO programmatic scroll mounts a single
   * turn there. By the time completeness is reached, every turn is already in
   * the accumulator from the user's own trusted scrolling; the sweep harvested
   * nothing, owned a 10-second budget, and was the mechanism that clicked
   * "View all conversations" and navigated the page away mid-clip (LIVE-02).
   *
   * Worse, it was ALARMING: the user has just been coached to scroll to the
   * top and hold still — and the page then starts scrolling itself around
   * with no explanation. Live UAT feedback, verbatim: "the page starts
   * scrolling here and there, I don't know what to do as a user". The best
   * answer to that question is for nothing strange to happen at all.
   *
   * Share pages and Gemini keep their sweep untouched — they never construct
   * this controller, and there the D-45 sweep is the mechanism that works.
   *
   * `state` stays `'finalizing'` for the whole await, which is what makes the
   * service worker's own CLIP_TAB (dispatched inside `runClipPipeline`) take
   * the bypass branch instead of being held again.
   */
  async function finalize(): Promise<void> {
    if (state !== 'pending') return;
    state = 'finalizing';
    stopWatching();
    await dispatchAndReport();
  }

  /**
   * Re-dispatch after a failure. Only reachable from the failure terminal
   * state. It re-sends the finalize message only — the accumulator still holds
   * everything, so there is nothing to re-collect.
   */
  async function retryFinalize(): Promise<void> {
    if (state !== 'cancelled') return;
    if (!banner) return;
    state = 'finalizing';
    try {
      banner.setFinalizing();
    } catch {
      /* ignore */
    }
    await dispatchAndReport();
  }

  /**
   * The line that qualifies the success, or null when there is nothing to
   * qualify (LIVE-04 + LIVE-11).
   *
   * Fragmentation is a strict sub-case of partial — a graph in pieces can never
   * be complete — so when both hold, both are said: one sentence for what is
   * missing, one for what could not be ordered. They answer different
   * questions, and collapsing them would drop an answer.
   */
  function successNotice(): string | null {
    if (!partialAtAccept) return null;
    const partial = strings.partial || null;
    const fragmented = fragmentedAtAccept ? strings.fragmented || null : null;
    if (partial && fragmented) return `${partial} ${fragmented}`;
    return partial ?? fragmented;
  }

  async function acceptPartial(): Promise<void> {
    if (state !== 'pending') return;
    userAcceptedPartial = true;
    // D-07.1-5. The user is allowed to accept an incomplete clip — that is
    // their call. What is forbidden is the file arriving without anyone having
    // said so, so the state the clip was TAKEN in is captured here rather than
    // at report time — the page can keep mutating in between, and the thing the
    // user needs told about is the file they now have.
    //
    // The test is the completeness predicate itself, evaluated fresh from the
    // initial state. Only clause (a) — a measured scroller with nothing left to
    // scroll and a fully justified order — can answer "complete" from there,
    // which is exactly the clip that is NOT partial. Everything else is, short
    // or fragmented or both.
    try {
      const step = stepCompleteness(
        INITIAL_COMPLETENESS,
        readCompletenessSample(resolution(), accumulator, now()),
      );
      partialAtAccept = !step.complete;
    } catch {
      partialAtAccept = true; // unknown completeness is not established completeness
    }
    try {
      fragmentedAtAccept = accumulator.stats().componentCount > 1;
    } catch {
      fragmentedAtAccept = false; // unknown is not the same as fragmented
    }
    // LIVE-11 — and say it in the FILE, which is what the user still has next
    // week. `reinsert()` places it above the recovered thread and takes it out
    // again with the clones.
    try {
      accumulator.setPartialNotice(partialAtAccept ? strings.partial : null);
    } catch {
      /* a declaration we could not record must never fail the clip */
    }
    await finalize();
  }

  function dismiss(): void {
    if (state !== 'pending') return;
    state = 'cancelled';
    stopWatching();
    clearPartialNotice();
    teardownBanner();
  }

  return {
    requestClip(mode: GuidedCaptureMode, dest?: GuidedDest): ClipDecision {
      if (destroyed) return 'proceed';
      // The service worker's own capture, mid-finalize. Letting it through is
      // the whole point of the finalize state.
      if (state === 'finalizing') return 'proceed';
      if (state === 'pending') {
        beginPending(mode, dest); // refresh, don't stack — dest included
        return 'pending';
      }
      // A fresh clip request after a dismissal or a completed one starts over:
      // an accepted partial is never inherited by the NEXT clip, or "explicit"
      // would decay into "explicit once, silent forever after".
      //
      // Any TERMINAL banner still on screen belongs to the previous clip and is
      // superseded now — reusing it would leave the user reading last clip's
      // receipt above this clip's live counter, with last clip's action row.
      teardownBanner();
      // The accumulator outlives the clip, so a declaration left on it would
      // be inherited by this one. Cleared HERE and not only in `beginPending`,
      // because the branch below can proceed without ever going pending.
      clearPartialNotice();
      completeness = INITIAL_COMPLETENESS;
      if (sampleOnce()) {
        state = 'idle';
        return 'proceed';
      }
      beginPending(mode, dest);
      return 'pending';
    },
    state: () => state,
    acceptedPartial: () => userAcceptedPartial,
    acceptPartial,
    dismiss,
    destroy(): void {
      destroyed = true;
      state = 'idle';
      stopWatching();
      clearPartialNotice();
      teardownBanner();
    },
  };
}
