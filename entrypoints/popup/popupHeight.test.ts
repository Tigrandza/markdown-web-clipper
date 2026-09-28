// @vitest-environment happy-dom
//
// entrypoints/popup/popupHeight.test.ts
// quick-260809-skf — unit proof for the conditional popup-height helper.
// quick-260809-w9a — rewritten for the MEASURED height.
//
// The contract these tests pin is a *single-source-of-truth* rule, with the
// ownership INVERTED by w9a:
//   - the AT-REST height (460px) AND Chrome's ceiling (600px) both live in
//     entrypoints/popup/style.css, combined in one expression:
//         height: min(600px, 460px + var(--review-banner-height, 0px));
//   - this module owns ONLY the measured delta, which is why the collapse
//     path REMOVES the custom property instead of writing a number. If the
//     helper ever wrote a base or a total, 460 would exist in two files and
//     could drift silently.
//
// The zero/negative/non-finite cases are not defensive noise: they are the
// guarantee that an unmeasurable banner degrades to the shipped at-rest popup
// and can never make it SHORTER than 460px.

import { describe, it, expect } from 'vitest';
import * as popupHeightModule from './popupHeight';
import { applyBannerHeight, BANNER_HEIGHT_VAR } from './popupHeight';

describe('applyBannerHeight', () => {
  it('writes a positive measurement as a px-suffixed integer', () => {
    const el = document.createElement('div');
    applyBannerHeight(84, el);
    expect(el.style.getPropertyValue(BANNER_HEIGHT_VAR)).toBe('84px');
  });

  it('rounds a fractional measurement UP so the popup is never a pixel short', () => {
    const el = document.createElement('div');
    applyBannerHeight(83.2, el);
    expect(el.style.getPropertyValue(BANNER_HEIGHT_VAR)).toBe('84px');
  });

  it('removes the property on a zero measurement so the at-rest height takes over', () => {
    const el = document.createElement('div');
    applyBannerHeight(84, el);
    expect(el.style.getPropertyValue(BANNER_HEIGHT_VAR)).toBe('84px');

    // Zero is what a zero-layout environment (and the banner-absent path in
    // App.tsx) reports. Empty string === "not set on this element", so the
    // html/body/#root expression resolves its 0px fallback and the popup is
    // exactly the at-rest 460px — never anything shorter.
    applyBannerHeight(0, el);
    expect(el.style.getPropertyValue(BANNER_HEIGHT_VAR)).toBe('');
  });

  it('removes the property on a negative measurement', () => {
    const el = document.createElement('div');
    applyBannerHeight(84, el);
    applyBannerHeight(-40, el);
    // A negative delta would SHRINK the popup below its at-rest height, which
    // the mechanism must make impossible.
    expect(el.style.getPropertyValue(BANNER_HEIGHT_VAR)).toBe('');
  });

  it('removes the property on a non-finite measurement', () => {
    const el = document.createElement('div');

    applyBannerHeight(84, el);
    applyBannerHeight(Number.NaN, el);
    expect(el.style.getPropertyValue(BANNER_HEIGHT_VAR)).toBe('');

    applyBannerHeight(84, el);
    applyBannerHeight(Number.POSITIVE_INFINITY, el);
    expect(el.style.getPropertyValue(BANNER_HEIGHT_VAR)).toBe('');
  });

  it('is a no-op when clearing an element that never carried the property', () => {
    const el = document.createElement('div');
    expect(() => applyBannerHeight(0, el)).not.toThrow();
    expect(el.style.getPropertyValue(BANNER_HEIGHT_VAR)).toBe('');
  });

  it('exports NO px-valued constant — both heights now live in CSS', () => {
    // Regression guard for the inverted single-source rule. Before w9a this
    // module owned the expanded 516px; it now owns only the custom-property
    // NAME. Any string export ending in `px` reappearing here means a
    // dimension has leaked back out of style.css and the two files can drift.
    const pxConstants = Object.entries(popupHeightModule).filter(
      ([, v]) => typeof v === 'string' && /px$/.test(v),
    );
    expect(pxConstants.map(([k]) => k)).toEqual([]);
    expect(BANNER_HEIGHT_VAR).toBe('--review-banner-height');
  });
});
