// entrypoints/popup/popupHeight.ts
//
// quick-260809-skf — conditional popup height for the review-prompt banner.
// quick-260809-w9a — the height is now MEASURED, not fixed.
//
// The popup is a fixed 300px-wide surface that is 460px tall AT REST. The
// Phase 7 review banner mounts as a full-width row ABOVE <Tabs>, which at
// 460px squeezed the Clip tab and pushed its token footer past the fold
// (found in manual UAT). While — and only while — that banner renders, the
// popup grows by the banner's own height.
//
// WHY THE FIXED 516px WENT AWAY: the banner's body copy wraps to a different
// number of lines across the 16 shipped locales, and w9a stacked its two
// actions into a column. One hardcoded expanded number cannot be right for
// all of them, and shortening translations to fit is not an option.
//
// INVERTED OWNERSHIP (this module got SMALLER, deliberately):
//   - 460px, the at-rest height, lives in entrypoints/popup/style.css.
//   - 600px, Chrome's popup ceiling, ALSO lives in style.css.
//   - This module owns exactly one thing: the measured delta.
// The stylesheet combines all three in one expression:
//     height: min(600px, 460px + var(--review-banner-height, 0px));
// Computing `base + measured` here instead would drag 460 back into
// TypeScript and let the two files drift — the exact failure the skf
// single-source rule exists to prevent.
//
// WHY A ZERO OR UNMEASURABLE HEIGHT IS SAFE: the collapse path REMOVES the
// property rather than writing a number, the stylesheet's 0px fallback takes
// over, and the expression resolves back to the at-rest 460px. A measurement
// this module cannot trust therefore degrades to the shipped at-rest popup —
// it can only ever ADD height, never subtract it. That is a structural
// guarantee of the expression's shape, not a convention callers must honour.

/** The custom property read by the `html, body, #root` rule in style.css. */
export const BANNER_HEIGHT_VAR = '--review-banner-height';

/**
 * Write or clear the measured banner-height custom property on `el`.
 *
 * Pure and DOM-only: no store reads, no storage reads. Callers pass the
 * already-resolved measurement (App.tsx passes the popup store's
 * `reviewBannerHeight` when the banner is visible, and 0 when it is not) plus
 * `document.documentElement`, so the property inherits down to `body` and
 * `#root`.
 *
 * Only a finite, positive number is written, ceil'd to a whole pixel so the
 * popup never lands a fraction short of the banner it is sizing for. Every
 * other input — 0, negative, NaN, Infinity, a non-numeric value that coerces
 * to NaN — removes the property and hands layout back to the stylesheet's
 * at-rest height (T-w9a-01: nothing untrusted can reach the stylesheet as
 * text, because the only thing ever written is an integer this function
 * produced itself).
 */
export function applyBannerHeight(px: number, el: HTMLElement): void {
  const measured = Number(px);
  if (Number.isFinite(measured) && measured > 0) {
    el.style.setProperty(BANNER_HEIGHT_VAR, `${Math.ceil(measured)}px`);
  } else {
    // No-op when the property was never set — removeProperty tolerates that.
    el.style.removeProperty(BANNER_HEIGHT_VAR);
  }
}
