// @vitest-environment happy-dom
//
// Tests for src/lib/images/resolveCanonicalSrc.ts (D-32 lazy-load precedence).
//
// Cascading order: src → data-src → data-original → data-lazy-src → first-of-srcset.
// First non-empty value wins; data:image/svg placeholders are rejected per D-32 spirit
// (see RESEARCH §Pattern 3 lines 691-709 + threat T-RESOLVE-01 disposition).

import { describe, it, expect, beforeEach } from 'vitest';
import { resolveCanonicalSrc } from '../../src/lib/images/resolveCanonicalSrc';

function img(html: string): HTMLImageElement {
  const wrap = document.createElement('div');
  wrap.innerHTML = html.trim();
  return wrap.firstElementChild as HTMLImageElement;
}

describe('resolveCanonicalSrc', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  it('picks src when present', () => {
    expect(resolveCanonicalSrc(img('<img src="a.png">'))).toBe('a.png');
  });

  it('falls back to data-src when src is missing', () => {
    expect(resolveCanonicalSrc(img('<img data-src="b.png">'))).toBe('b.png');
  });

  it('falls back to data-src when src is empty string', () => {
    expect(resolveCanonicalSrc(img('<img src="" data-src="b.png">'))).toBe('b.png');
  });

  it('falls back to data-original (jQuery LazyLoad legacy)', () => {
    expect(resolveCanonicalSrc(img('<img data-original="c.png">'))).toBe('c.png');
  });

  it('falls back to data-lazy-src (WP Rocket)', () => {
    expect(resolveCanonicalSrc(img('<img data-lazy-src="d.png">'))).toBe('d.png');
  });

  it('rejects data:image/svg placeholder src and returns next non-placeholder', () => {
    const el = img('<img src="data:image/svg+xml;base64,abc" data-src="real.png">');
    expect(resolveCanonicalSrc(el)).toBe('real.png');
  });

  it('cascading order: src wins over data-src and data-original', () => {
    const el = img('<img src="a" data-src="b" data-original="c">');
    expect(resolveCanonicalSrc(el)).toBe('a');
  });

  it('cascading order: data-src wins over data-original', () => {
    const el = img('<img data-src="b" data-original="c">');
    expect(resolveCanonicalSrc(el)).toBe('b');
  });

  it('falls back to first-of-srcset when no src/data-* present', () => {
    const el = img('<img srcset="a.png 1x, b.png 2x">');
    expect(resolveCanonicalSrc(el)).toBe('a.png');
  });

  it('returns empty string for an empty <img>', () => {
    expect(resolveCanonicalSrc(img('<img>'))).toBe('');
  });

  it('trims surrounding whitespace from the chosen attribute', () => {
    expect(resolveCanonicalSrc(img('<img src="  spaced.png  ">'))).toBe('spaced.png');
  });

  // W-02 / 02-REVIEW.md — the srcset fallback now applies the same
  // `data:image/svg` filter as the primary candidates loop. SVG payloads
  // can carry inline `<script>` so a downstream consumer that ever
  // rendered the URL as a live `<img src>` would execute it
  // (T-RESOLVE-01 disposition).
  it('W-02: srcset fallback rejects data:image/svg placeholder', () => {
    const el = img('<img srcset="data:image/svg+xml;base64,PHN2Zw== 1x">');
    expect(resolveCanonicalSrc(el)).toBe('');
  });

  it('W-02: srcset fallback still accepts non-SVG http URLs', () => {
    // Note: data: URLs in srcset are a pre-existing edge case — the
    // simple `split(',')` parser truncates them at the first comma.
    // Real-world srcset entries use http(s) URLs with width / DPR
    // descriptors; this test asserts that non-SVG URLs pass through.
    const el = img('<img srcset="https://example.com/photo.jpg 1x">');
    expect(resolveCanonicalSrc(el)).toBe('https://example.com/photo.jpg');
  });

  it('W-02: srcset fallback rejects an SVG-only srcset (returns empty)', () => {
    // The first entry is the only one we consider in this fallback path
    // (full cap-aware picking lives in srcsetCap). A srcset of one SVG
    // entry yields '' rather than the SVG URI.
    const el = img('<img srcset="data:image/svg+xml,<svg/> 1x">');
    expect(resolveCanonicalSrc(el)).toBe('');
  });
});
