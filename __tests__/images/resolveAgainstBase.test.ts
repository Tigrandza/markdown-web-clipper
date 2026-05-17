// __tests__/images/resolveAgainstBase.test.ts
//
// W-03 / 02-REVIEW.md — coverage for the URL absolutization helper used
// by the offscreen image pre-pass. Pre-fix, relative URLs in Defuddle's
// cleaned content reached fetchImage as bare paths, threw on `new URL`,
// and silently degraded image fetching to broken `![](photo.jpg)`
// references.

import { describe, it, expect } from 'vitest';
import { resolveAgainstBase } from '@/lib/images/resolveAgainstBase';

describe('resolveAgainstBase', () => {
  const PAGE = 'https://example.com/articles/2026/foo.html';

  it('absolute URL passes through unchanged (base ignored)', () => {
    expect(resolveAgainstBase('https://cdn.example.org/x.png', PAGE)).toBe(
      'https://cdn.example.org/x.png',
    );
  });

  it('protocol-relative URL inherits the base scheme', () => {
    expect(resolveAgainstBase('//cdn.example.org/x.png', PAGE)).toBe(
      'https://cdn.example.org/x.png',
    );
  });

  it('absolute path resolves against base origin (the BL-03/W-03 case)', () => {
    expect(resolveAgainstBase('/photo.jpg', PAGE)).toBe(
      'https://example.com/photo.jpg',
    );
  });

  it('relative path resolves against base directory', () => {
    expect(resolveAgainstBase('photo.jpg', PAGE)).toBe(
      'https://example.com/articles/2026/photo.jpg',
    );
  });

  it('parent-relative `../` paths resolve correctly', () => {
    expect(resolveAgainstBase('../photo.jpg', PAGE)).toBe(
      'https://example.com/articles/photo.jpg',
    );
  });

  it('data: URLs are absolute by spec — pass through unchanged', () => {
    const data = 'data:image/png;base64,iVBORw0KG';
    expect(resolveAgainstBase(data, PAGE)).toBe(data);
  });

  it('URL with query string + fragment preserved', () => {
    expect(resolveAgainstBase('/photo.jpg?v=2#frag', PAGE)).toBe(
      'https://example.com/photo.jpg?v=2#frag',
    );
  });

  it('returns empty string when both input and base are malformed', () => {
    expect(resolveAgainstBase('not a url', 'also not a url')).toBe('');
  });

  it('returns empty string for empty input + empty base', () => {
    expect(resolveAgainstBase('', '')).toBe('');
  });

  it('relative input with empty base returns empty (no base to resolve against)', () => {
    expect(resolveAgainstBase('/photo.jpg', '')).toBe('');
  });
});
