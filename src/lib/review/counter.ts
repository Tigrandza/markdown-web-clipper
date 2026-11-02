// src/lib/review/counter.ts
//
// Phase 7 plan 07-02 — post-clip Chrome Web Store review prompt state.
// Reworked in quick-260928-u9o (the snooze model below).
//
// THE MODEL (quick-260928-u9o):
//   - Ask 1 comes at the 10th successful clip. It offers two buttons: "Rate
//     on Chrome Web Store" and "Not now".
//   - "Not now" moves the next ask to (the count at the click + 20) and bumps
//     the ask number. It repeats like that, with no limit, until the user
//     picks Rate or Never.
//   - "Never ask again" is offered from ask 2 onward, never on the first ask.
//   - Rate and Never are terminal: both set dismissedForever.
//   - It is based on the clip count only. There are no time gates.
//   - All state lives in chrome.storage.local. ZERO TELEMETRY: this module
//     touches nothing but chrome.storage.local — no network request of any
//     kind, ever, and nothing is reported anywhere. That is a brand
//     constraint, not a preference; a grep gate over this file enforces it,
//     so keep the forbidden API names out of the prose here too.
//   - Two surfaces share this ONE due-state (getReviewPromptState): the popup
//     banner, and the in-page card shown after headless clips.
//   - No migration code. Missing snooze keys ARE the migration: an existing
//     install simply follows the new threshold at ask 1, and an existing
//     dismissedForever keeps winning.
//
// D-37 (the 5th successful clip, no time gate): SUPERSEDED by
//       quick-260928-u9o — the threshold is now 10. "No time gate" still holds.
// D-38: "successful clip" = ANY destination success (vault, download,
//       clipboard, Obsidian, Gist). recordSuccessfulClip() is the SINGLE
//       increment entry point every success site calls. Popup clips call it
//       directly. Service-worker headless clips (quick-260928-u9o) call it
//       through recordHeadlessClipSuccess (entrypoints/background/
//       reviewPrompt.ts), invoked from runClipPipeline's single ok exit
//       (keyboard shortcuts, right-click menu, guided AI-chat finalize) and
//       from copy_default after the clipboard write was confirmed.
//       What never counts: any failure; the lapsed-vault-grant degrade (it
//       is reported as a failure even though a safety-net file was written);
//       the copy-link and copy-image menu items; batch runs per item (D-16).
// D-16: a whole import run counts as ONE clip (wired in plan 07-12), which
//       is why the batch/import paths deliberately do NOT call this per item.
// D-40 (banner on EVERY popup open until the permanent opt-out, no "remind
//       me later"): SUPERSEDED by quick-260928-u9o. The banner still shows on
//       every open WHILE the ask is due, but "Not now" now exists and hides it
//       until 20 more clips.
// D-42: the prompt must never solicit reviews off a non-prod build. The due
//       state is gated on chrome.runtime.id matching the published Chrome Web
//       Store id; e2e flips an explicit storage override instead of shipping
//       a build-time escape hatch. Both surfaces inherit this guard because it
//       lives inside getReviewPromptState.
//       quick-261030-f39 (P1 Edge): the Edge Add-ons id counts as prod too,
//       once Partner Center has assigned it (src/lib/storeIds.ts).
//
// Storage idiom copied verbatim from src/lib/destinations/lastUsed.ts:47-59
// (get -> validate -> default; set). Same `clipper:<thing>:<slot>` key shape.

import {
  AMO_SLUG,
  CHROME_EXTENSION_ID,
  EDGE_EXTENSION_ID,
  FIREFOX_ADDON_ID,
  isAssignedAmoSlug,
  isAssignedExtensionId,
} from '@/lib/storeIds';
import { reviewListing } from './listing';

/** Running total of successful clips. Never reset by the extension. */
export const REVIEW_COUNT_KEY = 'clipper:review:count';

/** Permanent opt-out. Once true, the banner never renders again. */
export const REVIEW_DISMISSED_KEY = 'clipper:review:dismissedForever';

/**
 * e2e / development escape hatch for the D-42 build guard. Never written by
 * product code — only by the Playwright fixture (and, in principle, a
 * developer poking chrome.storage.local by hand). Absent in every real
 * install, so the guard fails closed.
 */
export const REVIEW_DEV_OVERRIDE_KEY = 'clipper:review:devOverride';

/**
 * quick-260928-u9o — the clip count at which the next ask falls due after a
 * "Not now". Absent until the first snooze; sanitized to never sit below
 * REVIEW_THRESHOLD.
 */
export const REVIEW_NEXT_DUE_KEY = 'clipper:review:nextDueAt';

/**
 * quick-260928-u9o — which ask this is (1 = the first). Absent until the
 * first snooze, which is read as 1. "Never ask again" is offered from 2 on.
 */
export const REVIEW_ASK_KEY = 'clipper:review:askNumber';

/** quick-260928-u9o (LD-2) — the first ask comes at the 10th successful clip. */
export const REVIEW_THRESHOLD = 10;

/** quick-260928-u9o (LD-3) — "Not now" moves the next ask this many clips on. */
export const REVIEW_SNOOZE_STEP = 20;

/** The one due-state both surfaces (popup banner, in-page card) read. */
export interface ReviewPromptState {
  /** true when the ask should be shown right now. */
  due: boolean;
  /** The running clip total (the copy's {N}). */
  count: number;
  /** Which ask this is, 1-based. */
  ask: number;
  /** Whether "Never ask again" is offered (from the second ask on). */
  offerNever: boolean;
}

/**
 * The published Chrome Web Store extension id (see ROADMAP Phase 5 listing
 * URL). This is PUBLIC information — it appears in every store link on the
 * landing site — not a secret. Hardcoded rather than derived from
 * chrome.runtime.id precisely so a dev build cannot link to itself.
 * Lives in src/lib/storeIds.ts next to the Edge id since quick-261030-f39.
 */
export const PROD_CWS_ID = CHROME_EXTENSION_ID;

/** Edge Add-ons id, or null while it is still the placeholder. */
function prodEdgeId(): string | null {
  return isAssignedExtensionId(EDGE_EXTENSION_ID) ? EDGE_EXTENSION_ID : null;
}

/** Coerce whatever is in storage into a sane non-negative integer. */
function toCount(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0
    ? Math.floor(raw)
    : 0;
}

/**
 * The clip count the next ask is due at. Anything that is not a finite number
 * falls back to the threshold, and nothing may sit below it (T-u9o-08: a
 * hand-edited or corrupt value cannot bring the ask forward).
 */
function toNextDueAt(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return REVIEW_THRESHOLD;
  return Math.max(REVIEW_THRESHOLD, Math.floor(raw));
}

/** The ask number: an integer >= 1, else 1. */
function toAsk(raw: unknown): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 ? raw : 1;
}

/** Current running total of successful clips (0 when never clipped). */
export async function getSuccessfulClipCount(): Promise<number> {
  const result = await chrome.storage.local.get(REVIEW_COUNT_KEY);
  return toCount(result[REVIEW_COUNT_KEY]);
}

/**
 * D-38 — the single increment entry point. Call EXACTLY ONCE at each
 * confirmed destination success, never on an error path and never before
 * the write/dispatch has actually completed.
 *
 * Returns the new count so a caller can react to crossing the threshold
 * without a second read.
 */
export async function recordSuccessfulClip(): Promise<number> {
  const next = (await getSuccessfulClipCount()) + 1;
  await chrome.storage.local.set({ [REVIEW_COUNT_KEY]: next });
  return next;
}

/**
 * D-42 — true only when this really is the published Web Store build.
 * Wrapped in try/catch because `chrome.runtime` is not guaranteed to exist
 * in every context this module might be imported into (tests, SSR-ish
 * tooling); an unavailable runtime is treated as "not prod", i.e. fail closed.
 */
export function isProdBuild(): boolean {
  try {
    const id = chrome.runtime.id;
    return (
      id === PROD_CWS_ID ||
      (prodEdgeId() !== null && id === prodEdgeId()) ||
      // quick-261031-3nw (P2 Firefox): the gecko id is in every Firefox
      // build, local ones too, so it counts as prod only once the AMO
      // listing exists. Until then Firefox never asks.
      (isAssignedAmoSlug(AMO_SLUG) && id === FIREFOX_ADDON_ID)
    );
  } catch {
    return false;
  }
}

/**
 * quick-260928-u9o — the single due-state for both review surfaces.
 *
 * due iff ALL of:
 *   - the user has NOT dismissed the prompt forever (Rate or Never)
 *   - count >= max(REVIEW_THRESHOLD, nextDueAt)
 *   - this is the prod build, OR the explicit e2e override flag is strictly
 *     true (D-42)
 *
 * All five keys are read in ONE storage get. There is deliberately no time
 * component: re-reading this is the whole persistence model.
 */
export async function getReviewPromptState(): Promise<ReviewPromptState> {
  const result = await chrome.storage.local.get([
    REVIEW_COUNT_KEY,
    REVIEW_DISMISSED_KEY,
    REVIEW_DEV_OVERRIDE_KEY,
    REVIEW_NEXT_DUE_KEY,
    REVIEW_ASK_KEY,
  ]);

  const count = toCount(result[REVIEW_COUNT_KEY]);
  const ask = toAsk(result[REVIEW_ASK_KEY]);
  const offerNever = ask >= 2;

  const dismissed = result[REVIEW_DISMISSED_KEY] === true;
  const reached = count >= toNextDueAt(result[REVIEW_NEXT_DUE_KEY]);
  // Strict `=== true` so a stray string/1 in storage cannot switch the
  // build guard off (T-07-02-02).
  const devOverride = result[REVIEW_DEV_OVERRIDE_KEY] === true;
  const buildAllowed = isProdBuild() || devOverride;

  return { due: !dismissed && reached && buildAllowed, count, ask, offerNever };
}

/**
 * Popup-banner render gate, kept for existing callers. A thin wrapper over
 * getReviewPromptState().due.
 */
export async function shouldShowReviewBanner(): Promise<boolean> {
  return (await getReviewPromptState()).due;
}

/**
 * quick-260928-u9o (LD-3) — "Not now". Moves the next ask to the current
 * count + REVIEW_SNOOZE_STEP and bumps the ask number, in one write. It is
 * not an opt-out: dismissedForever is left alone.
 */
export async function snoozeReview(): Promise<void> {
  const result = await chrome.storage.local.get([REVIEW_COUNT_KEY, REVIEW_ASK_KEY]);
  const count = toCount(result[REVIEW_COUNT_KEY]);
  const ask = toAsk(result[REVIEW_ASK_KEY]);
  await chrome.storage.local.set({
    [REVIEW_NEXT_DUE_KEY]: count + REVIEW_SNOOZE_STEP,
    [REVIEW_ASK_KEY]: ask + 1,
  });
}

/**
 * D-39 — "Never ask again", and also what "Rate" writes (both are terminal).
 * Permanent and irreversible from the UI; the count keeps ticking (it is also
 * the copy's {N}) but the gate above stays closed forever.
 */
export async function dismissReviewForever(): Promise<void> {
  await chrome.storage.local.set({ [REVIEW_DISMISSED_KEY]: true });
}

/**
 * D-42 — the review page for the PUBLISHED listing, built from the hardcoded
 * ids rather than chrome.runtime.id so an unpacked build can never deep-link
 * to a store page for itself.
 *
 * quick-261030-f39 (P1 Edge): the Edge Add-ons build links to its Edge
 * listing; `reviewListing()` (./listing.ts) decides, so this URL and the
 * button label always agree. Anything else (CWS id, dev build, unassigned
 * Edge id) falls back to the CWS reviews page.
 */
export function reviewUrl(): string {
  const listing = reviewListing();
  if (listing === 'edge') {
    return `https://microsoftedge.microsoft.com/addons/detail/${EDGE_EXTENSION_ID}`;
  }
  if (listing === 'firefox') {
    // The listing page carries AMO's "Rate your experience" stars.
    return `https://addons.mozilla.org/firefox/addon/${AMO_SLUG}/`;
  }
  return `https://chromewebstore.google.com/detail/${PROD_CWS_ID}/reviews`;
}
