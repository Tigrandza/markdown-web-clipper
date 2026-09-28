// src/lib/site-rules/capture/scrollCapture.ts
//
// D-45 / Pitfall 5 — the shared, BOUNDED scroll+expand engine behind every
// per-site capture helper.
//
// WHY THIS EXISTS:
//   Long ChatGPT / Claude / Gemini conversations virtualize: the SPA only
//   mounts turns near the viewport, so a one-shot `serializeDom()` sees the
//   tail of the conversation and nothing else. The D-43 rubric's "every turn
//   present" bar therefore fails on exactly the conversations users most want
//   to clip. 07-03 made the Markdown correct WHEN the full DOM is present;
//   this module is what makes the full DOM present.
//
//   The fix runs entirely in the page under the EXISTING `activeTab` grant
//   (D-45): scroll the conversation container to the top, then walk it down in
//   viewport-sized steps, clicking any "show more" / "continue" control the
//   site exposes, until the mounted turn count stops growing. No new
//   permission, no host_permissions, no `<all_urls>`.
//
// BOUNDEDNESS IS THE SECURITY PROPERTY (T-07-05-01, Denial of Service):
//   The page is untrusted and can react to our scrolling however it likes — it
//   can append a turn on every scroll event forever. Every exit path is
//   therefore bounded by construction:
//     - a per-site iteration cap, itself clamped by HARD_ITERATION_CEILING;
//     - a wall-clock deadline checked at the top of every iteration;
//     - a click budget (`maxExpandClicks`) across the whole run;
//     - a bounded button scan (MAX_BUTTON_SCAN) so a page with 10^5 buttons
//       cannot turn one iteration into an O(huge) walk;
//     - a bounded ancestor walk when auto-detecting the scroll container.
//   There is no `while (true)` and no unbounded `querySelectorAll` consumption
//   anywhere in this file. The loop cannot outlive `timeoutMs` by more than one
//   settle interval.
//
// CLICK DISCIPLINE (T-07-05-02, Elevation of Privilege):
//   We only click elements that match a site-specific selector or a short
//   affirmative label ("show more", "continue", "expand"…). Labels longer than
//   MAX_LABEL_LENGTH are prose, not controls. Every element is clicked at most
//   once (tracked in a WeakSet), and `aria-expanded="true"` / `disabled`
//   elements are skipped. Clicks are wrapped in try/catch: a hostile page that
//   throws from a click handler must not abort the capture.
//
// MV3 CSP: DOM reads/writes and `.click()` only — no dynamic code evaluation of
// any kind (no eval-family call, no Function-constructor call) and no
// `innerHTML` assignment of page-derived markup. The CSP grep gate over this
// directory must stay at 0, which is also why this note avoids spelling those
// constructs literally.
//
// TESTABILITY: all ambient dependencies (`document`, the clock, sleeping) are
// injected through `CaptureEnv`, so the bounded-loop contract is exercised in
// unit tests against a synthetic virtualized container instead of a real SPA.

import {
  RECOVERED_TURN_ATTR,
  turnContentKey,
  type TurnRoleSelectors,
} from './turnIdentity';

/** The three AI-chat sites covered by the D-43 shipping bar. */
export type CaptureSite = 'chatgpt' | 'claude' | 'gemini';

/**
 * Why the loop stopped. `'stable'` is the healthy outcome — the turn count
 * stopped growing at the bottom of the container. The other three are all
 * "we hit a guard rail", and are reported rather than thrown so the clip
 * still proceeds with whatever was de-virtualized.
 */
export type CaptureStopReason =
  | 'no-turns'
  | 'stable'
  | 'max-iterations'
  | 'timeout';

export interface ScrollCaptureConfig {
  readonly site: CaptureSite;
  /** Selector whose match count IS the mounted-turn count. */
  readonly turnSelector: string;
  /** Preferred scroll containers, most specific first. */
  readonly containerSelectors: readonly string[];
  /**
   * How this site marks user vs assistant turns. Feeds the role component of
   * the content-hash turn key; optional, because an absent role simply
   * contributes nothing to the key (see `turnIdentity.resolveTurnRole`).
   */
  readonly roleSelectors?: TurnRoleSelectors;
  /** Site-specific expand/"show more" controls. */
  readonly expandSelectors: readonly string[];
  /** Label pattern for text-matched expand controls (non-global). */
  readonly expandTextPattern: RegExp | null;
  /** Hard cap on scroll steps (clamped by HARD_ITERATION_CEILING). */
  readonly maxIterations: number;
  /** Hard cap on clicks across the whole run. */
  readonly maxExpandClicks: number;
  /** Wall-clock ceiling for the entire run. */
  readonly timeoutMs: number;
  /** Consecutive at-bottom, no-growth rounds required to declare done. */
  readonly stableRounds: number;
  /** Fraction of the container height to advance per step. */
  readonly stepRatio: number;
  /** Pause after each scroll/click so the SPA can mount the revealed turns. */
  readonly settleMs: number;
}

export interface CaptureOutcome {
  readonly site: CaptureSite;
  readonly iterations: number;
  readonly expandClicks: number;
  /** Mounted turns before the first scroll. */
  readonly turnsBefore: number;
  /** Mounted turns when the loop exited — what extraction will see. */
  readonly turnsAfter: number;
  /**
   * DISTINCT turns seen at any point during the run, across every scroll
   * position — i.e. how long the conversation actually is. On a windowing page
   * this exceeds anything the DOM held at once.
   */
  readonly peakTurns: number;
  /**
   * The most turns the PAGE ITSELF had mounted simultaneously. Measured on a
   * logged-in 24-turn chatgpt.com conversation (2026-08-22): 15, against 24
   * distinct turns seen.
   */
  readonly peakMountedTurns: number;
  /** Turns re-inserted by the accumulator because the page had unmounted them. */
  readonly recoveredTurns: number;
  readonly stopReason: CaptureStopReason;
  readonly timedOut: boolean;
  /**
   * False when the PAGE unmounted turns it had previously mounted — a true
   * windowing virtualizer. This describes the page, not the clip: the
   * accumulator recovers those turns, so `turnsAfter` can be complete while
   * this is still false. Reported honestly either way.
   */
  readonly retainedAllTurns: boolean;
  readonly elapsedMs: number;
}

export interface CaptureEnv {
  readonly doc: Document;
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
}

/**
 * Absolute ceiling on scroll steps regardless of what a site config asks for.
 * A config change can never turn this loop into a long-running page hog.
 */
export const HARD_ITERATION_CEILING = 400;

/** Upper bound on buttons inspected per iteration when text-matching labels. */
const MAX_BUTTON_SCAN = 400;

/** Longer than this is prose, not a control label. */
const MAX_LABEL_LENGTH = 80;

/** Ancestor hops allowed when auto-detecting the scroll container. */
const ANCESTOR_WALK_LIMIT = 24;

/** Sub-pixel slack for the "are we at the bottom?" comparison. */
const BOTTOM_EPSILON = 2;

/**
 * Ambient environment for production use. Built lazily inside a function —
 * NEVER at module top level — so importing this module from the content script
 * has no side effects and touches no globals at import time (Pitfall 8).
 */
export function defaultCaptureEnv(): CaptureEnv {
  return {
    doc: document,
    now: () => Date.now(),
    sleep: (ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }),
  };
}

function finiteNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function scrollTopOf(el: Element): number {
  return finiteNumber(el.scrollTop);
}

function clientHeightOf(el: Element): number {
  return finiteNumber(el.clientHeight);
}

function scrollHeightOf(el: Element): number {
  return finiteNumber(el.scrollHeight);
}

/** A hostile page can throw from a scroll setter; never let that abort a clip. */
function setScrollTop(el: Element, value: number): void {
  try {
    el.scrollTop = value;
  } catch {
    /* ignore — the loop's iteration/time bounds still hold */
  }
}

function isScrollable(el: Element): boolean {
  return scrollHeightOf(el) > clientHeightOf(el) + BOTTOM_EPSILON;
}

/**
 * Slack below which an element is a content wrapper that happens to overflow by
 * a few pixels, not a scroller. Measured on chatgpt.com 2026-08-22: the wrapper
 * directly above a turn reported scrollHeight 28992 / clientHeight 28929 — 63px
 * of slack, and `isScrollable` said yes.
 */
export const MIN_SCROLL_RANGE = 64;

/**
 * Whether the element's computed style actually lets it scroll.
 *
 * This is the check whose absence made capture a silent no-op on ChatGPT. Its
 * `<main>` reported scrollHeight 29005 against clientHeight 1266 — a 27,739px
 * overflow — with `overflow-y: visible`. Content overflowing an element is not
 * the same as the element scrolling: assigning `scrollTop` to it does nothing,
 * so the capture loop ran its full iteration budget and moved the page zero
 * pixels. The element that really scrolled was an ancestor with
 * `overflow-y: auto`.
 *
 * Returns true when the style cannot be read, so a DOM without
 * `getComputedStyle` (or a hostile one that throws) degrades to the older,
 * looser behaviour rather than finding no container at all.
 */
function hasScrollableOverflow(el: Element): boolean {
  const view = el.ownerDocument?.defaultView;
  if (!view || typeof view.getComputedStyle !== 'function') return true;
  try {
    const overflowY = view.getComputedStyle(el).overflowY;
    return overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
  } catch {
    return true;
  }
}

/** A scroller in the sense that matters: real range AND permitted to scroll. */
function isRealScroller(el: Element): boolean {
  return (
    scrollHeightOf(el) - clientHeightOf(el) > MIN_SCROLL_RANGE &&
    hasScrollableOverflow(el)
  );
}

function safeQuery(doc: Document, selector: string): Element | null {
  try {
    return doc.querySelector(selector);
  } catch {
    return null; // malformed selector must not break the run
  }
}

/**
 * `root` is a `ParentNode`, not a `Document`, so a caller can scope a scan to a
 * subtree. `clickExpandControls` is the reason (T-07.1-30): the only `.click()`
 * site in this directory must be answerable to "which part of the page is this
 * allowed to touch?", and a `Document` parameter cannot express that question.
 */
function safeQueryAll(root: ParentNode, selector: string): Element[] {
  try {
    return Array.from(root.querySelectorAll(selector));
  } catch {
    return [];
  }
}

/** Marks a turn this module re-inserted, so a second run does not re-clone it. */
const RECOVERED_ATTR = RECOVERED_TURN_ATTR;

/**
 * Key every mounted turn of ONE scan, in document order.
 *
 * WHY NOT `data-testid` ANY MORE (phase 07.1, measured 2026-08-26 on the live
 * app page): its numbering is WINDOW-RELATIVE there. The tail of a 24-turn
 * thread renders as `conversation-turn-6..10` where the share page numbers the
 * same turns 20..24, and after a scroll the mounted set goes non-monotonic
 * ({8,9,10,16..20}). Two different turns can therefore carry the same id and
 * one turn can carry two — the exact two ways an accumulator key can fail. The
 * key is now a content hash (see `turnIdentity.ts`), which is the ROADMAP hard
 * constraint for app pages.
 *
 * THE `#n` SUFFIX, and why the sweep needs one where the accumulator does not:
 *   A content hash deliberately gives two identical turns ("yes" twice in one
 *   conversation) the same key. This function appends the turn's OCCURRENCE
 *   INDEX among same-hash turns in document order, so the second "yes" gets its
 *   own clones-map slot instead of being swallowed by the first. Without it the
 *   migration would silently drop a turn on the benchmarked 24/24/26 share-page
 *   path — a windowing page for real (5 mounted at load, 15 at peak, 24
 *   distinct across a sweep).
 *
 *   The suffix is sound HERE because the sweep is monotonic top→bottom from
 *   `scrollTop = 0`: turns are discovered in conversation order, so the nth
 *   occurrence of a hash is the same turn at every scroll position where the
 *   earlier occurrences are also mounted. That premise fails on a true
 *   evicting/paginating app page, where two identical turns may never be
 *   co-mounted — which is precisely why `accumulator.ts` exists and uses
 *   element identity plus mounted-neighbor context instead of an index.
 */
function keyMountedTurns(
  els: readonly Element[],
  config: ScrollCaptureConfig,
): string[] {
  const seen = new Map<string, number>();
  return els.map((el) => {
    const base = turnContentKey(el, { roleSelectors: config.roleSelectors });
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return `${base}#${occurrence}`;
  });
}

/**
 * Put back the turns a windowing page unmounted.
 *
 * WHY THIS EXISTS: `serializeDom` sends `document.documentElement.outerHTML` to
 * the offscreen extractor, so a turn that is not in the DOM at that instant is
 * simply not in the clip. On a windowing page no scroll position holds every
 * turn at once, so without this the clip is whatever happened to be on screen —
 * measured at 5 of 24 on chatgpt.com.
 *
 * It INSERTS and never removes or replaces. The page belongs to the user and is
 * React-controlled; rebuilding the container would destroy live nodes and could
 * be wiped by the next render anyway. Each missing turn is placed directly after
 * the previous turn in conversation order, so document order matches the
 * conversation.
 *
 * Discovery order is conversation order because the loop sweeps top→bottom
 * monotonically from `scrollTop = 0`.
 */
function reinsertMissingTurns(
  doc: Document,
  config: ScrollCaptureConfig,
  order: readonly string[],
  clones: ReadonlyMap<string, Element>,
): number {
  // Same occurrence counting as `observe()`, so the two key spaces line up:
  // a live turn and its accumulated clone must resolve to the same string or
  // every turn would look missing and be re-inserted on top of itself.
  const liveEls = safeQueryAll(doc, config.turnSelector);
  const liveKeys = keyMountedTurns(liveEls, config);
  const live = new Map<string, Element>();
  liveKeys.forEach((key, index) => {
    if (!live.has(key)) live.set(key, liveEls[index]!);
  });

  let anchorEl: Element | null = null;
  let recovered = 0;

  for (const key of order) {
    const existing = live.get(key);
    if (existing) {
      anchorEl = existing;
      continue;
    }
    const clone = clones.get(key);
    if (!clone) continue;

    const inserted = clone.cloneNode(true) as Element;
    inserted.setAttribute(RECOVERED_ATTR, '');
    try {
      if (anchorEl?.parentNode) {
        anchorEl.parentNode.insertBefore(inserted, anchorEl.nextSibling);
      } else {
        const first = safeQuery(doc, config.turnSelector);
        if (first?.parentNode) first.parentNode.insertBefore(inserted, first);
        else doc.body?.appendChild(inserted);
      }
    } catch {
      continue; // a hostile or detached node must not abort the clip
    }
    anchorEl = inserted;
    recovered += 1;
  }

  return recovered;
}

/**
 * A resolved scroll container, plus whether it is the conversation's OWN
 * scroller or the last-resort document fallback.
 *
 * CR-02 (phase 07.1 plan 07). `resolveScrollContainer` never returns null — its
 * last resort is `doc.scrollingElement ?? doc.documentElement` — so a caller
 * holding only the `Element` cannot tell "I found the scroller" from "every
 * selector rotted and I fell back to the page". On both guided app surfaces the
 * real scroller is an inner `div` and `documentElement` is height-constrained,
 * so the fallback measures a scroll range of ≈0. Any predicate that reads that
 * range as "there is nothing left to load" therefore fails OPEN the moment the
 * selectors rot. `measured` is what lets the guided path fail CLOSED instead.
 */
export interface ScrollContainerResolution {
  /** The element to scroll. Never null — see the note above. */
  readonly container: Element;
  /**
   * True when the container came from a site selector or the ancestor walk AND
   * actually contains the conversation, i.e. we genuinely identified the
   * conversation's scroller. False when we fell through to the document
   * scroller, and false for any container that holds no turn — both are
   * evidence of nothing (LIVE-01 extends the CR-02 argument; see below).
   */
  readonly measured: boolean;
}

/**
 * Does `el` contain the conversation?
 *
 * THE INVARIANT (LIVE-01, phase 07.1 plan 08). The element that scrolls a
 * conversation is, by definition, an ancestor of that conversation's turns. A
 * sidebar, a nav rail, a toolbar overflow — none of them ever are, no matter
 * how genuinely they scroll.
 *
 * WHY THIS IS THE FIX AND A SELECTOR EDIT IS NOT. On 2026-08-27 a live clip of
 * a signed-in claude.ai thread finalized after 1.5s with 5 of 24 turns and no
 * partial marker, then navigated the page to /chats mid-clip. One cause:
 * `containerSelectors[0]` (`div.overflow-y-auto[class*="flex"]`) matched
 * `div.dframe-nav-scroll.relative.flex`, the LEFT SIDEBAR's conversation-list
 * scroller. It precedes the thread in document order, `querySelector` returns
 * the first match, and it is a real scroller (range 625) — so the STRICT pass
 * took it and the ancestor walk, which finds the true scroller at hop 11 with
 * range 20696, never ran. The completeness predicate then measured a sidebar
 * that the user's conversation scrolling can never move, so "at top and stable"
 * was true from the first sample.
 *
 * Re-ordering or tightening the selector list against today's class names would
 * fix that one page. The `dframe-*` prefix is itself evidence claude.ai already
 * redesigned once underneath these selectors; a fresh allow-list rots the same
 * way on the next redesign. Containment does not rot: it is a structural fact
 * about what a conversation scroller IS.
 *
 * ABSTAINS WHEN THERE IS NO TURN. A page with no turn at all offers nothing to
 * test containment against, so the invariant must not reject every candidate
 * there — that would silently change behaviour on non-conversation pages.
 * `runScrollCapture` already short-circuits such a page with
 * `stopReason: 'no-turns'` before it scrolls anything.
 *
 * Returns false if `contains` throws: a hostile or detached node is not
 * evidence either.
 */
function containsTurn(el: Element, firstTurn: Element | null): boolean {
  if (!firstTurn) return true;
  try {
    return el.contains(firstTurn);
  } catch {
    return false;
  }
}

/**
 * Resolve the element that actually scrolls the conversation.
 *
 * 1. Site-specific selectors first — precise, and verified against each site's
 *    DOM at authoring time.
 * 2. Auto-detect second: walk up from the first turn to the nearest scrollable
 *    ancestor. This is the DOM-churn insurance policy (D-43 calls out Gemini's
 *    churn specifically) — class names rot, "the thing that scrolls the turns"
 *    does not.
 * 3. Whole-document scrolling last, for sites that don't use an inner scroller.
 *
 * The `Element`-returning form is for callers that genuinely only need
 * something to scroll. It DISCARDS `measured`, so it is not enough for anything
 * that acts on the page: `clickExpandControls` takes a
 * `ScrollContainerResolution` and will not accept a bare element, because "we
 * fell through to the document" has to stay distinguishable from "this is the
 * conversation" all the way to the `.click()` (T-07.1-30). Callers that must
 * make that distinction use `resolveScrollContainerDetailed` (CR-02).
 */
export function resolveScrollContainer(
  config: ScrollCaptureConfig,
  doc: Document,
): Element {
  return resolveScrollContainerDetailed(config, doc).container;
}

/** `resolveScrollContainer`, with the provenance the guided path needs. */
export function resolveScrollContainerDetailed(
  config: ScrollCaptureConfig,
  doc: Document,
): ScrollContainerResolution {
  const firstTurn = safeQuery(doc, config.turnSelector);

  const found = (container: Element): ScrollContainerResolution => ({
    container,
    // Belt-and-braces: a selector or ancestor that resolves TO the document
    // scroller is the same non-evidence as the fallback, however it was
    // reached. Provenance and identity must agree before we call it measured.
    //
    // LIVE-01 adds the containment clause. CR-02 tested provenance against the
    // DOCUMENT only, and claude.ai's sidebar is neither `scrollingElement` nor
    // `documentElement` — so it was reported as measured and the guided path
    // fail-OPENed on a scroller belonging to something that is not the
    // conversation. A container that holds no turn is not evidence of the
    // conversation's state, which is exactly the argument CR-02 makes about the
    // document fallback.
    measured:
      container !== doc.scrollingElement &&
      container !== doc.documentElement &&
      containsTurn(container, firstTurn),
  });

  const ancestors: Element[] = [];
  for (
    let node: Element | null = firstTurn?.parentElement ?? null, hops = 0;
    node && hops < ANCESTOR_WALK_LIMIT;
    node = node.parentElement, hops += 1
  ) {
    ancestors.push(node);
  }

  // Every candidate below must pass `eligible` (LIVE-01). The ancestor walk
  // satisfies containment by construction — it starts AT the first turn — but
  // the check is applied there too rather than assumed, so a future edit to the
  // walk's starting point cannot quietly reopen the hole.
  const eligible = (el: Element): boolean => containsTurn(el, firstTurn);

  // STRICT pass first — an element that really scrolls. Both the selector list
  // and the ancestor walk are retried loosely below, so DOM churn still finds
  // *something*; this pass only stops us settling for an element that overflows
  // without scrolling (see `hasScrollableOverflow`).
  for (const selector of config.containerSelectors) {
    const el = safeQuery(doc, selector);
    if (el && eligible(el) && isRealScroller(el)) return found(el);
  }
  for (const node of ancestors) {
    if (eligible(node) && isRealScroller(node)) return found(node);
  }

  // LOOSE pass — the pre-existing behaviour, kept as churn insurance for a
  // redesign that renames everything and whose scroller we cannot identify.
  for (const selector of config.containerSelectors) {
    const el = safeQuery(doc, selector);
    if (el && eligible(el) && isScrollable(el)) return found(el);
  }
  for (const node of ancestors) {
    if (eligible(node) && isScrollable(node)) return found(node);
  }

  // Last resort: a selector match that isn't currently scrollable (the SPA may
  // make it scrollable once content mounts), then the document scroller.
  // Containment still gates this branch — "not scrollable yet" is a reason to
  // keep an element in play, never a reason to accept one that belongs to a
  // different part of the page.
  for (const selector of config.containerSelectors) {
    const el = safeQuery(doc, selector);
    if (el && eligible(el)) return found(el);
  }
  // The fallback, and the ONLY branch that is not evidence of anything: we did
  // not identify this page's conversation scroller, we just need something with
  // a `scrollTop` for the sweep to move (CR-02).
  return { container: doc.scrollingElement ?? doc.documentElement, measured: false };
}

// LIVE-18 — the sweep must never OPERATE A MENU.
//
// On 2026-09-05 a live Gemini clip finished with two of Gemini's per-message
// "..." overflow menus left open on the page. `clickExpandControls` is the only
// `.click()` site in this whole directory, so it opened them: Gemini's trigger
// is labelled from the "show more…" family, and `button[aria-label*="Show more"]`
// plus `expandTextPattern` both resolve it.
//
// Leaving menus open is the cosmetic half. The real hazard was that the
// candidate scan was DOCUMENT-scoped while Angular CDK renders an open menu into
// an overlay appended to <body> — so a menu we opened on iteration N became a
// tray of click candidates on iteration N+1, holding "Export to Docs", "Draft in
// Gmail" and "Report legal issue". Measured, not theorised: before this guard
// the sweep clicked the menu items labelled "Continue" and "Show more".
//
// That second sentence is past tense as of quick-260907-sec: the scan is now
// confined to the resolved conversation container (T-07.1-30), so a <body>-level
// overlay is not scanned at all. The two guards are independent on purpose and
// BOTH stay. Containment answers "where may we look"; `isMenuControl` answers
// "may we press this" — and a site that renders its menus INSIDE the thread
// would defeat containment alone, while a plain non-menu control outside the
// thread defeats the role guard alone. Neither is redundant.
//
// The guard is here in the shared engine rather than in one site's selector list
// on purpose. Tightening a Gemini selector would fix the reported symptom and
// leave chatgpt and claude one aria-label rename away from the same bug; and no
// selector list can express "…but not if it opens a menu".

/**
 * A control that opens a popup. `aria-haspopup` is an ARIA-spec attribute, which
 * makes it the stickiest thing on these DOMs — accessibility attributes survive
 * the class-name churn `gemini.ts` is written to absorb. The `:not(false)` clause
 * matters: the spec makes `"false"` the explicit NO-popup value, and treating the
 * attribute's mere presence as disqualifying would drop real expanders on any
 * site that spells the default out.
 */
const POPUP_TRIGGER_SELECTOR = '[aria-haspopup]:not([aria-haspopup="false"])';

/**
 * Surfaces whose contents are somebody's menu, not our page content. Anything
 * inside one of these is an action the user opened, or that we opened by
 * mistake — either way it is not an expander.
 *
 * Deliberately NOT here: `grid` and `combobox`. `role="grid"` is a real rendered
 * table in a chat answer and `role="combobox"` is the input, not the popup; both
 * would cost false positives. A trigger declaring `aria-haspopup="grid"` is
 * still caught above, which is where that case belongs.
 */
const MENU_SURFACE_SELECTOR =
  '[role="menu"], [role="menubar"], [role="listbox"], [role="dialog"], ' +
  '[role="alertdialog"], [role="tree"]';

/** An item role, in case one ever appears without its surface around it. */
const MENU_ITEM_SELECTOR =
  '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], ' +
  '[role="option"], [role="treeitem"]';

/**
 * How far up to look for popup semantics. Gemini puts `aria-haspopup` on a
 * `<gem-icon-button>` WRAPPER and leaves the inner real `<button>` — the element
 * our selectors actually match — carrying nothing but a mirrored `aria-label`,
 * so an element-local check would have missed this bug entirely. The walk is
 * bounded rather than a bare `closest()` so that one stray `aria-haspopup` high
 * up the tree cannot silently disable expansion for the whole page; a trigger
 * wrapper is one to three levels deep, never five.
 */
const POPUP_ANCESTOR_LIMIT = 5;

/**
 * True if clicking `el` would open a menu, or if `el` IS a menu entry.
 *
 * Fails CLOSED: if the DOM is hostile enough that we cannot answer the question,
 * we decline to click. An unpressed expander costs a truncated clip; a wrong
 * press costs an action on the user's account. The catch is a backstop, NOT the
 * mechanism — the comma-separated selector LISTS below are spec-legal arguments
 * to `closest()`/`matches()` (both take a <complex-selector-list>), and were
 * measured working in Chromium 147 along with the quoted-value `:not()`. Please
 * do not "fix" this by splitting the lists into separate calls.
 */
function isMenuControl(el: Element): boolean {
  try {
    for (
      let node: Element | null = el, hops = 0;
      node && hops < POPUP_ANCESTOR_LIMIT;
      node = node.parentElement, hops += 1
    ) {
      if (node.matches(POPUP_TRIGGER_SELECTOR)) return true;
    }
    // Unbounded on purpose: a menu ITEM can sit arbitrarily deep inside the
    // menu that owns it, and a `role="menu"` wrapping a conversation would be
    // malformed markup we are right to refuse.
    if (el.closest(MENU_SURFACE_SELECTOR)) return true;
    if (el.closest(MENU_ITEM_SELECTOR)) return true;
    return false;
  } catch {
    return true;
  }
}

function isClickable(el: Element): boolean {
  if (isMenuControl(el)) return false; // LIVE-18 — never operate a menu
  if (el.getAttribute('aria-expanded') === 'true') return false; // already open
  if (el.hasAttribute('disabled')) return false;
  if (el.getAttribute('aria-disabled') === 'true') return false;
  const clickable = el as Element & { click?: () => void };
  return typeof clickable.click === 'function';
}

function labelOf(el: Element): string {
  const aria = el.getAttribute('aria-label') ?? '';
  const text = el.textContent ?? '';
  return `${aria} ${text}`.replace(/\s+/g, ' ').trim();
}

/**
 * Click every not-yet-clicked expand control INSIDE the conversation, up to
 * `budget`. Returns the number of clicks actually performed.
 *
 * CONTAINMENT (T-07.1-30). The scan is scoped to `scope.container` — the
 * element `resolveScrollContainerDetailed` identified as the conversation's own
 * scroller. It is not scoped to the document, and it has no document fallback.
 *
 * Until this change the scan took a `Document` and swept the whole page, while
 * a comment three files away asserted the opposite. LIVE-18 is the measured
 * proof of what that cost: Angular CDK renders an open menu into an overlay
 * appended to `<body>`, so a menu opened on iteration N became a tray of
 * candidates on iteration N+1 holding "Export to Docs", "Draft in Gmail" and
 * "Report legal issue" — outbound actions on the user's own Google account.
 * `isMenuControl` refuses those by ROLE and stays; it is the second lock, not
 * this one. A plain, non-menu control with a matching label is invisible to
 * that guard and was reachable anywhere on the page.
 *
 * FAILS CLOSED on `measured:false`. An unmeasured container means every
 * selector rotted and resolution fell through to the document scroller (see
 * `ScrollContainerResolution`) — we do not know where the conversation is. The
 * tempting fallback, "sweep the document instead", is exactly the behaviour
 * being removed: it would restore the whole blast radius on precisely the days
 * we understand the page least. An unpressed expander costs a truncated clip; a
 * wrong press costs an action on the user's account.
 *
 * This does NOT narrow what gets expanded inside the thread. Containment is
 * `contains`, so controls nested arbitrarily deep still resolve, and the
 * bounded `MAX_BUTTON_SCAN` and `budget` are now spent on the conversation
 * instead of on whatever else the page happened to mount.
 */
export function clickExpandControls(
  config: ScrollCaptureConfig,
  scope: ScrollContainerResolution,
  clicked: WeakSet<Element>,
  budget: number,
): number {
  if (budget <= 0) return 0;
  if (!scope.measured) return 0; // fail closed — no thread, no sweep
  const root = scope.container;

  const candidates: Element[] = [];
  for (const selector of config.expandSelectors) {
    for (const el of safeQueryAll(root, selector)) candidates.push(el);
  }

  // Text-matched controls: bounded scan, short labels only. This is what
  // survives a class-name rename, which is why Gemini leans on it hardest.
  if (config.expandTextPattern) {
    const buttons = safeQueryAll(root, 'button, [role="button"]').slice(
      0,
      MAX_BUTTON_SCAN,
    );
    for (const button of buttons) {
      const label = labelOf(button);
      if (!label || label.length > MAX_LABEL_LENGTH) continue;
      if (config.expandTextPattern.test(label)) candidates.push(button);
    }
  }

  let clicks = 0;
  for (const el of candidates) {
    if (clicks >= budget) break;
    if (clicked.has(el)) continue;
    clicked.add(el); // marked even if the click throws — never retry forever
    if (!isClickable(el)) continue;
    try {
      (el as Element & { click: () => void }).click();
      clicks += 1;
    } catch {
      /* hostile handler — keep going */
    }
  }
  return clicks;
}

/**
 * De-virtualize a conversation by scrolling its container top→bottom, expanding
 * collapsed sections along the way, until the mounted turn count stabilizes.
 *
 * Never throws and never runs unbounded. Callers treat the outcome as advisory:
 * extraction proceeds regardless of `stopReason`.
 */
export async function runScrollCapture(
  config: ScrollCaptureConfig,
  env: CaptureEnv = defaultCaptureEnv(),
): Promise<CaptureOutcome> {
  const startedAt = env.now();
  const deadline = startedAt + config.timeoutMs;
  const maxIterations = Math.min(config.maxIterations, HARD_ITERATION_CEILING);
  const countTurns = () => safeQueryAll(env.doc, config.turnSelector).length;

  const turnsBefore = countTurns();
  if (turnsBefore === 0) {
    // Not a conversation page (or the DOM drifted past our selector). Do
    // nothing at all rather than scroll a page we don't understand.
    return {
      site: config.site,
      iterations: 0,
      expandClicks: 0,
      turnsBefore: 0,
      turnsAfter: 0,
      peakTurns: 0,
      peakMountedTurns: 0,
      recoveredTurns: 0,
      stopReason: 'no-turns',
      timedOut: false,
      retainedAllTurns: true,
      elapsedMs: env.now() - startedAt,
    };
  }

  // Resolved ONCE, with its provenance. `resolution` is what the sweep is
  // allowed to touch (T-07.1-30); `container` is what we scroll. Keeping both
  // from a single resolution means the thing we press inside and the thing we
  // move can never drift apart.
  const resolution = resolveScrollContainerDetailed(config, env.doc);
  const container = resolution.container;
  const clicked = new WeakSet<Element>();

  // Start from the very top: the turns most likely missing are the OLDEST
  // ones, and they only mount when the top of the thread enters the viewport.
  setScrollTop(container, 0);
  await env.sleep(config.settleMs);

  // The accumulator. `order` is discovery order, which is conversation order
  // because the sweep runs top→bottom from scrollTop 0.
  const order: string[] = [];
  const clones = new Map<string, Element>();
  const observe = (): number => {
    const mounted = safeQueryAll(env.doc, config.turnSelector);
    const keys = keyMountedTurns(mounted, config);
    keys.forEach((key, index) => {
      if (clones.has(key)) return;
      order.push(key);
      clones.set(key, mounted[index]!.cloneNode(true) as Element);
    });
    return mounted.length;
  };

  let iterations = 0;
  let expandClicks = 0;
  let stableStreak = 0;
  let lastCount = observe();
  let peakMountedTurns = Math.max(turnsBefore, lastCount);
  let stopReason: CaptureStopReason = 'max-iterations';
  let timedOut = false;

  while (iterations < maxIterations) {
    if (env.now() >= deadline) {
      stopReason = 'timeout';
      timedOut = true;
      break;
    }
    iterations += 1;

    expandClicks += clickExpandControls(
      config,
      resolution,
      clicked,
      config.maxExpandClicks - expandClicks,
    );

    const viewport = clientHeightOf(container);
    const step = Math.max(1, Math.floor(viewport * config.stepRatio));
    const before = scrollTopOf(container);
    setScrollTop(container, before + step);

    await env.sleep(config.settleMs);

    const count = observe();
    if (count > peakMountedTurns) peakMountedTurns = count;
    const grew = count > lastCount;
    lastCount = count;

    const position = scrollTopOf(container);
    const atBottom =
      position + clientHeightOf(container) >=
      scrollHeightOf(container) - BOTTOM_EPSILON;

    if (atBottom && !grew) {
      stableStreak += 1;
      if (stableStreak >= config.stableRounds) {
        stopReason = 'stable';
        break;
      }
    } else {
      stableStreak = 0;
    }
  }

  // One final expand pass: a control revealed by the last scroll step would
  // otherwise never be clicked.
  expandClicks += clickExpandControls(
    config,
    resolution,
    clicked,
    config.maxExpandClicks - expandClicks,
  );
  if (expandClicks > 0) await env.sleep(config.settleMs);

  const mountedAtEnd = observe();
  if (mountedAtEnd > peakMountedTurns) peakMountedTurns = mountedAtEnd;

  // `order.length` is the conversation's real length: every distinct turn seen
  // at any scroll position. On a retaining page it equals what is still
  // mounted, and the accumulator inserts nothing.
  const peakTurns = order.length;
  const recoveredTurns =
    mountedAtEnd < peakTurns
      ? reinsertMissingTurns(env.doc, config, order, clones)
      : 0;

  return {
    site: config.site,
    iterations,
    expandClicks,
    turnsBefore,
    turnsAfter: countTurns(),
    peakTurns,
    peakMountedTurns,
    recoveredTurns,
    stopReason,
    timedOut,
    // Describes the PAGE. False here with a complete `turnsAfter` means the
    // accumulator did its job on a windowing site.
    retainedAllTurns: peakMountedTurns >= peakTurns,
    elapsedMs: env.now() - startedAt,
  };
}
