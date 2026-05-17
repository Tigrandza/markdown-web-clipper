// src/lib/images/turndownRule.ts
//
// Turndown image-rule factory. The rule closes over runtime context
// (mode + per-URL imageMap) so the same rule shape works across the free
// image modes (D-25 reference, base64, D-30 fallback-on-error).
//
// IMG-01 (mode dispatcher) lives here — every mode-vs-state combination
// resolves to a single emit decision.
//
// Composition: callers (offscreen save handler in plan 02-07) pre-resolve
// the per-URL imageMap (base64 for base64 mode, error codes when fetch
// fails) and pass it to buildImgRule alongside the user's chosen mode.
// resolveCanonicalSrc handles the lazy-load attribute cascade (D-32)
// before the imageMap lookup.

import type { TurndownRule } from '@/lib/pipeline/types';
import type { ImageMode } from '@/lib/messages/types';
import { resolveCanonicalSrc } from './resolveCanonicalSrc';

/**
 * BL-02 / 02-REVIEW.md — escape `[` `]` `\` in image-alt text so a `]` in
 * the alt attribute does not prematurely terminate the Markdown link
 * syntax. CommonMark accepts `\[` and `\]` as escapes (the backslash is
 * the canonical escape character for ASCII punctuation in inline text).
 *
 * Alt text with brackets is normal accessibility copy ("Image: caption
 * [1]"), not a hostile-page concern — the bug is a correctness defect on
 * legitimate input that silently drops images from the rendered note.
 */
export function escapeImageAlt(s: string): string {
  return s.replace(/([\\\[\]])/g, '\\$1');
}

/**
 * BL-02 / 02-REVIEW.md — defang the inner `(` `)` of an image URL so they
 * cannot terminate the Markdown link syntax. CommonMark renderers
 * un-percent-encode the URL on display, so the visible link target is
 * preserved bit-for-bit. Spaces are also percent-encoded for the same
 * reason — bare spaces in a Markdown URL are renderer-defined.
 *
 * We deliberately do NOT touch other URL-special characters (`?` `#` `&`)
 * because they are unambiguous in the Markdown link context — only `(` `)`
 * and bare whitespace are syntactically dangerous.
 *
 * Note on encoding: `encodeURIComponent` leaves `(` `)` UNCHANGED (they're
 * RFC 3986 "mark" characters), so we hand-encode them to %28 / %29. Space
 * goes through encodeURIComponent for consistency (yields %20).
 */
export function escapeImageUrl(s: string): string {
  return s.replace(/[ ()]/g, (c) => {
    if (c === '(') return '%28';
    if (c === ')') return '%29';
    return encodeURIComponent(c);
  });
}

/**
 * Per-URL imageMap entry. Exactly ONE of `filename` / `base64` / `error`
 * is populated by the caller depending on mode + fetch result:
 *
 *   - base64   → base64 mode succeeded (D-30, ≤200KB after encoding)
 *   - error    → individual-image fallback to reference URL (D-30):
 *       - 'cap'      = exceeded the 100-image-per-page cap (D-28)
 *       - 'fetch'    = network error (CORS-blocked, 404, timeout)
 *       - 'oversize' = exceeded the per-image size cap (200KB base64)
 *
 * `filename` is retained on the type for back-compat with the offscreen
 * imageMap shape but is never populated in the free edition (co-located
 * removed).
 */
export interface ImageMapEntry {
  filename?: string;
  base64?: string;
  error?: 'cap' | 'fetch' | 'oversize';
}

export interface ImageRuleCtx {
  mode: ImageMode;
  imageMap: Record<string, ImageMapEntry>; // keyed by resolved canonical URL
  attachmentsRel: string;                  // 'attachments/<safe-title>'
}

export function buildImgRule(ctx: ImageRuleCtx): TurndownRule {
  return {
    filter: 'img',
    replacement(_content, node) {
      const el = node as HTMLElement;
      const rawAlt = el.getAttribute('alt') ?? '';
      const src = resolveCanonicalSrc(el);  // D-32 lazy-load precedence
      if (!src) return '';
      if (ctx.mode === 'skip') return '';

      // BL-02 / 02-REVIEW.md — escape both alt text (CommonMark `\[ \]`)
      // and URL parens (percent-encoded). Applied uniformly to every emit
      // branch below.
      const safeAlt = escapeImageAlt(rawAlt);
      const safeSrc = escapeImageUrl(src);
      const entry = ctx.imageMap[src];

      // Reference mode (or D-30 fall-back when imageMap missing/error).
      // This branch covers three cases:
      //   1. mode === 'reference' (default — D-25)
      //   2. mode is base64 but the URL has no imageMap entry
      //      (e.g. caller skipped this image — graceful degrade)
      //   3. entry.error is set (cap / fetch / oversize) — D-30 fallback
      if (ctx.mode === 'reference' || !entry || entry.error) {
        return `![${safeAlt}](${safeSrc})`;
      }

      if (ctx.mode === 'base64' && entry.base64) {
        // base64 data URLs never contain `(` `)` ` ` (they're `[A-Za-z0-9+/=]`
        // payloads with a `data:image/...;base64,` prefix), but we still
        // apply escapeImageUrl for defense in depth — the helper is a no-op
        // on the safe character set.
        return `![${safeAlt}](${escapeImageUrl(entry.base64)})`;
      }

      // Defensive fallback — entry exists but has no usable payload AND
      // no error flag. Treat as reference URL to keep the image visible
      // rather than dropping it silently.
      return `![${safeAlt}](${safeSrc})`;
    },
  };
}
