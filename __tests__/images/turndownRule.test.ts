// @vitest-environment happy-dom
//
// Tests for src/lib/images/turndownRule.ts (buildImgRule + ImageRuleCtx).
//
// The image rule is a Turndown Rule factory that closes over runtime context
// (mode, imageMap, attachmentsRel) and dispatches based on:
//   - ctx.mode (skip / reference / base64)
//   - imageMap entry presence + error vs success state
//
// IMG-01 dispatcher correctness + D-30 fallback to reference URL on
// individual-image error all live here.

import { describe, it, expect } from 'vitest';
import {
  buildImgRule,
  escapeImageAlt,
  escapeImageUrl,
  type ImageRuleCtx,
  type ImageMapEntry,
} from '@/lib/images/turndownRule';

function img(html: string): HTMLImageElement {
  const wrap = document.createElement('div');
  wrap.innerHTML = html.trim();
  return wrap.firstElementChild as HTMLImageElement;
}

function makeCtx(overrides: Partial<ImageRuleCtx> = {}): ImageRuleCtx {
  return {
    mode: 'reference',
    imageMap: {},
    attachmentsRel: '',
    ...overrides,
  };
}

function applyRule(ctx: ImageRuleCtx, el: HTMLElement): string {
  const rule = buildImgRule(ctx);
  return rule.replacement('', el, {});
}

// ---- Mode: skip -------------------------------------------------------------

describe('buildImgRule — mode: skip (Test 1)', () => {
  it('returns empty string for any <img> regardless of src', () => {
    const ctx = makeCtx({ mode: 'skip' });
    expect(applyRule(ctx, img('<img alt="x" src="https://x/y.png">'))).toBe('');
    expect(applyRule(ctx, img('<img src="https://other/z.jpg">'))).toBe('');
  });
});

// ---- Mode: reference --------------------------------------------------------

describe('buildImgRule — mode: reference (Tests 2–4)', () => {
  it('emits ![alt](src) when alt present (Test 2)', () => {
    const ctx = makeCtx({ mode: 'reference' });
    expect(applyRule(ctx, img('<img alt="alt" src="https://x/y.png">'))).toBe(
      '![alt](https://x/y.png)',
    );
  });

  it('emits ![](src) when alt missing (Test 3)', () => {
    const ctx = makeCtx({ mode: 'reference' });
    expect(applyRule(ctx, img('<img src="https://x/y.png">'))).toBe(
      '![](https://x/y.png)',
    );
  });

  it('falls back to ![alt](src) when imageMap entry undefined (Test 4)', () => {
    const ctx = makeCtx({ mode: 'reference', imageMap: {} });
    expect(applyRule(ctx, img('<img alt="alt" src="https://x/y.png">'))).toBe(
      '![alt](https://x/y.png)',
    );
  });
});

// ---- Mode: base64 -----------------------------------------------------------

describe('buildImgRule — mode: base64 (Tests 5–6)', () => {
  it('uses entry.base64 when present (Test 5)', () => {
    const entry: ImageMapEntry = { base64: 'data:image/png;base64,iVBORw0KG' };
    const ctx = makeCtx({
      mode: 'base64',
      imageMap: { 'https://x/y.png': entry },
    });
    expect(applyRule(ctx, img('<img alt="alt" src="https://x/y.png">'))).toBe(
      '![alt](data:image/png;base64,iVBORw0KG)',
    );
  });

  it('falls back to ![alt](src) when imageMap entry has error="oversize" (Test 6, D-30)', () => {
    const entry: ImageMapEntry = { error: 'oversize' };
    const ctx = makeCtx({
      mode: 'base64',
      imageMap: { 'https://x/y.png': entry },
    });
    expect(applyRule(ctx, img('<img alt="alt" src="https://x/y.png">'))).toBe(
      '![alt](https://x/y.png)',
    );
  });
});

// ---- resolveCanonicalSrc integration ---------------------------------------

// ---- BL-02 / 02-REVIEW.md — Markdown injection escapes -------------------

describe('escapeImageAlt (BL-02)', () => {
  it('escapes `]` so a bracketed caption does not terminate the link', () => {
    expect(escapeImageAlt('caption [1]')).toBe('caption \\[1\\]');
  });

  it('escapes `[` symmetrically with `]`', () => {
    expect(escapeImageAlt('[hello]')).toBe('\\[hello\\]');
  });

  it('escapes a backslash so `\\]` remains a 2-char sequence', () => {
    expect(escapeImageAlt('a\\b')).toBe('a\\\\b');
  });

  it('handles empty alt', () => {
    expect(escapeImageAlt('')).toBe('');
  });

  it('leaves alphanumeric content unchanged', () => {
    expect(escapeImageAlt('plain caption')).toBe('plain caption');
  });
});

describe('escapeImageUrl (BL-02)', () => {
  it('percent-encodes `(` and `)` so they do not terminate the link target', () => {
    expect(escapeImageUrl('https://x/path(1).png')).toBe(
      'https://x/path%281%29.png',
    );
  });

  it('percent-encodes spaces (Markdown URL semantics renderer-dependent)', () => {
    expect(escapeImageUrl('https://x/my photo.png')).toBe(
      'https://x/my%20photo.png',
    );
  });

  it('leaves safe URL characters unchanged (no over-encoding)', () => {
    expect(escapeImageUrl('https://x/path?q=1&r=2#frag')).toBe(
      'https://x/path?q=1&r=2#frag',
    );
  });

  it('handles empty input', () => {
    expect(escapeImageUrl('')).toBe('');
  });
});

describe('buildImgRule — BL-02 alt injection (regression)', () => {
  it('reference mode: a `]` in alt is escaped so the link is not truncated', () => {
    const ctx = makeCtx({ mode: 'reference' });
    const out = applyRule(
      ctx,
      img('<img alt="Image: caption [1]" src="https://x/y.png">'),
    );
    expect(out).toBe('![Image: caption \\[1\\]](https://x/y.png)');
    // Sanity: the closing `)` is the LAST `)` in the output (the link is
    // intact and not prematurely closed by an unescaped `]`).
    expect(out.lastIndexOf(')')).toBe(out.length - 1);
  });

  it('reference mode: balanced `[`/`]` in alt are both escaped', () => {
    const ctx = makeCtx({ mode: 'reference' });
    const out = applyRule(
      ctx,
      img('<img alt="brackets ]] [[ ]" src="https://x/y.png">'),
    );
    expect(out).toBe('![brackets \\]\\] \\[\\[ \\]](https://x/y.png)');
  });

  it('reference mode: `(` `)` in src URL are percent-encoded', () => {
    const ctx = makeCtx({ mode: 'reference' });
    const out = applyRule(
      ctx,
      img('<img alt="alt" src="https://x/photo (final).png">'),
    );
    expect(out).toBe('![alt](https://x/photo%20%28final%29.png)');
  });

  it('error fallback path also escapes alt + src', () => {
    const ctx = makeCtx({
      mode: 'base64',
      imageMap: { 'https://x/y.png': { error: 'fetch' } },
      attachmentsRel: 'attachments/A',
    });
    const out = applyRule(
      ctx,
      img('<img alt="alt [x]" src="https://x/y(z).png">'),
    );
    expect(out).toBe('![alt \\[x\\]](https://x/y%28z%29.png)');
  });
});

describe('buildImgRule — resolveCanonicalSrc integration (Tests 11–12)', () => {
  it('uses data-src when src is empty (Test 11)', () => {
    const ctx = makeCtx({ mode: 'reference' });
    expect(
      applyRule(ctx, img('<img alt="alt" src="" data-src="https://x/y.png">')),
    ).toBe('![alt](https://x/y.png)');
  });

  it('emits empty string when no resolved src (Test 12)', () => {
    const ctx = makeCtx({ mode: 'reference' });
    expect(applyRule(ctx, img('<img alt="alt">'))).toBe('');
  });
});
