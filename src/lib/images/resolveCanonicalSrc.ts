// src/lib/images/resolveCanonicalSrc.ts
//
// D-32 strict precedence for the canonical image URL on an <img>/<source>
// element: src → data-src → data-original → data-lazy-src → first-of-srcset.
// First non-empty value wins.
//
// Defuddle 0.18.1 already pre-resolves srcset into `src` and removes most
// lazy-load aliases (RESEARCH §Don't Hand-Roll line 407-408 + Pattern 3
// lines 691-709). The srcset fallback branch only fires when Defuddle's
// resolver missed (e.g. an image-rule that bypassed Defuddle entirely or
// content piped from a non-Defuddle source).
//
// Security: data:image/svg payloads are rejected here per D-32 spirit and the
// T-RESOLVE-01 disposition in 02-03-PLAN.md (XSS via SVG <script> if a
// downstream consumer renders the URL as a live <img src>). Other data: URIs
// (data:image/png, data:image/jpeg, etc.) are still accepted because they are
// inert raster images.

export function resolveCanonicalSrc(el: HTMLElement): string {
  const candidates = [
    el.getAttribute('src'),
    el.getAttribute('data-src'),
    el.getAttribute('data-original'),
    el.getAttribute('data-lazy-src'),
  ];
  for (const c of candidates) {
    if (c == null) continue;
    const trimmed = c.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('data:image/svg')) continue;
    return trimmed;
  }

  const srcset = el.getAttribute('srcset');
  if (srcset) {
    // First-of-srcset fallback: just the URL of the first comma-separated entry.
    // Full cap-aware picking lives in srcsetCap#pickSrcsetVariant.
    //
    // W-02 / 02-REVIEW.md — apply the same `data:image/svg` filter as the
    // primary candidates loop above. Without it, a page like
    // `<img srcset="data:image/svg+xml;base64,... 1x">` with no `src` /
    // `data-src` could leak the SVG data URI through the fallback. SVG
    // payloads can contain `<script>` so a downstream consumer that ever
    // renders the URL as a live `<img src>` would execute it
    // (T-RESOLVE-01 disposition).
    const first = srcset.split(',')[0]?.trim().split(/\s+/)[0] ?? '';
    if (first && !first.startsWith('data:image/svg')) return first;
  }
  return '';
}
