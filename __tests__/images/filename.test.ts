// Tests for src/lib/images/filename.ts (Pattern 9 in RESEARCH lines 924-942).
//
// imageFilenameFor: query-strip → URL-decode → sanitizeFilename → fallback chain.
// Mirrors the Phase 1 sanitizeFilename rules (D-14 mandates reuse). Collision
// suffixing (D-29) is the caller's job (uniquifyName in plan 02-04), not this
// function's.

import { describe, it, expect } from 'vitest';
import { imageFilenameFor } from '../../src/lib/images/filename';

describe('imageFilenameFor', () => {
  it('extracts the URL stem and appends the supplied extension', () => {
    expect(imageFilenameFor('https://cdn.example.com/path/photo.jpg', '.jpg', 0))
      .toBe('photo.jpg');
  });

  it('strips query string before deriving stem', () => {
    expect(imageFilenameFor('https://cdn.example.com/path/photo.jpg?w=800&v=2', '.jpg', 0))
      .toBe('photo.jpg');
  });

  it('URL-decodes the stem (preserves space)', () => {
    expect(imageFilenameFor('https://cdn.example.com/my%20photo.jpg', '.jpg', 0))
      .toBe('my photo.jpg');
  });

  it('falls back to image-${index+1} when URL has no path stem', () => {
    expect(imageFilenameFor('https://cdn.example.com/', '.png', 5))
      .toBe('image-6.png');
  });

  it('falls back to image-${index+1} when stem sanitizes to clipped-page (all-unsafe)', () => {
    // URL pathname '/...': last segment is '...'. After dropping extension
    // (none — no non-dot chars after the final dot) the stem is '...'.
    // sanitizeFilename collapses to '.', then strips dots → '' → 'clipped-page'.
    // imageFilenameFor treats that fallback as "no stem available" and uses
    // image-${index+1}.
    expect(imageFilenameFor('https://cdn.example.com/...', '.png', 0))
      .toBe('image-1.png');
  });

  it('T-FILENAME-01: rejects path-traversal segments via sanitizeFilename', () => {
    // URL constructor normalizes ../.. to root, so this path becomes
    // /etc/passwd.png. Even if the normalized last segment was '..passwd.png'
    // the sanitizer collapses '..' to '.' and strips slashes.
    const out = imageFilenameFor('https://x/../../etc/passwd.png', '.png', 0);
    expect(out).not.toMatch(/\.\./);
    expect(out).not.toMatch(/\//);
  });

  it('falls back to image-${index+1} on URL parse failure', () => {
    expect(imageFilenameFor('not-a-url', '.png', 0)).toBe('image-1.png');
  });

  it('caller-supplied extension wins over the URL extension', () => {
    expect(imageFilenameFor('https://cdn.example.com/photo.jpg', '.png', 0))
      .toBe('photo.png');
  });
});
