// src/lib/images/resolveAgainstBase.ts
//
// W-03 / 02-REVIEW.md — absolutize a possibly-relative image URL against
// the original page URL. Used by the offscreen image pre-pass after
// `resolveCanonicalSrc` returns the literal `getAttribute('src')` value
// (which may be a path-only relative URL like `/photo.jpg`).
//
// Defuddle 0.18.1 does NOT absolutize URLs in the cleaned content string
// it returns; without this helper, fetch(`new URL('/photo.jpg')`) throws,
// caller maps to entry.error='fetch', and the user gets a co-located
// mode that silently degrades to broken `![](photo.jpg)` references in
// the saved markdown.

/**
 * Returns the absolute URL string when `input` is absolute, or
 * `input` resolved against `base` when it's relative.
 *
 * Returns '' on parse failure (malformed input AND malformed base) so
 * the caller can treat as "skip this image".
 *
 * data: URLs round-trip unchanged — they're absolute by spec, so the
 * URL constructor ignores the base.
 */
export function resolveAgainstBase(input: string, base: string): string {
  try {
    return new URL(input, base).href;
  } catch {
    return '';
  }
}
