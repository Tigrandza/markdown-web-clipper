// Tests for src/lib/images/srcsetCap.ts (D-33 srcset cap rule).
//
// Pure-function tokenizer + picker:
//   - Width descriptors: pick highest variant ≤ capPx; if all > capPx, pick smallest > capPx.
//   - Density descriptors (Nx) without widths: pick highest density (best-effort fallback).
//   - Empty / single-candidate / malformed inputs handled defensively.

import { describe, it, expect } from 'vitest';
import { pickSrcsetVariant } from '../../src/lib/images/srcsetCap';

describe('pickSrcsetVariant', () => {
  it('picks the highest variant <= cap (width descriptors)', () => {
    const ss = 'a.png 800w, b.png 1200w, c.png 1500w, d.png 2000w';
    expect(pickSrcsetVariant(ss, 1500)).toBe('c.png');
  });

  it('D-33: picks smallest > cap when all variants are over cap', () => {
    const ss = 'a.png 1800w, b.png 2400w';
    expect(pickSrcsetVariant(ss, 1500)).toBe('a.png');
  });

  it('returns the only candidate when only one variant is provided', () => {
    expect(pickSrcsetVariant('a.png 800w', 1500)).toBe('a.png');
  });

  it('density descriptors: picks highest density when no width info present', () => {
    expect(pickSrcsetVariant('a.png 1x, b.png 2x', 1500)).toBe('b.png');
  });

  it('malformed (no descriptor) single entry returns the URL', () => {
    expect(pickSrcsetVariant('a.png', 1500)).toBe('a.png');
  });

  it('returns empty string for empty srcset', () => {
    expect(pickSrcsetVariant('', 1500)).toBe('');
    expect(pickSrcsetVariant('   ', 1500)).toBe('');
  });

  it('tolerates extra whitespace inside the srcset string', () => {
    const ss = '  a.png  800w  ,  b.png  1500w  ';
    expect(pickSrcsetVariant(ss, 1500)).toBe('b.png');
  });
});
