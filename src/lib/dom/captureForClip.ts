// src/lib/dom/captureForClip.ts
//
// quick-260610-097 — capture orchestrator for the CS CLIP_TAB/RECAPTURE branch.
//
// WHY selection mode skips waitForDomStable (the lost-selection window):
// the popup's open steals focus from the page; blur-driven SPA re-renders can
// replace the selected DOM node during the up-to-4s stability wait, silently
// destroying the user's selection before serializeDom ever reads it. Because
// serializeDom is SYNCHRONOUS, calling it immediately on message receipt —
// zero awaits before it — reads the selection before any SPA re-render tick
// can run. Auto/full-page keep the legacy wait-then-serialize order (SPA-01),
// where DOM stability genuinely matters for extraction quality.
//
// Empty-selection guard: when serializeDom('selection') returns '', this
// module resolves an explicit { ok:false, code:'NO_SELECTION' } result
// instead of the pre-fix ok:true / html:'' envelope that flowed downstream
// and produced a junk frontmatter-only .md with zero user feedback.
// Auto/full-page deliberately have NO empty guard — preserves legacy behavior.
//
// Pure module: no browser.* dependency (same testability posture as
// serializeDom.ts); deps are injectable for unit tests.

import { waitForDomStable } from './waitForDomStable';
import { serializeDom, type CaptureMode } from './serializeDom';

export type CaptureResult =
  | { ok: true; html: string }
  | { ok: false; error: { code: 'NO_SELECTION'; message: string } };

export async function captureForClip(
  mode: CaptureMode,
  deps: {
    waitForDomStable: typeof waitForDomStable;
    serializeDom: typeof serializeDom;
  } = { waitForDomStable, serializeDom },
): Promise<CaptureResult> {
  if (mode === 'selection') {
    // IMMEDIATE serialize — zero awaits before this call (see header comment).
    const html = deps.serializeDom('selection');
    if (html === '') {
      return {
        ok: false,
        error: { code: 'NO_SELECTION', message: 'No text selected' },
      };
    }
    return { ok: true, html };
  }

  // auto / full-page: legacy order — wait for DOM stability, then serialize.
  await deps.waitForDomStable({ quietMs: 600, timeoutMs: 4000 });
  return { ok: true, html: deps.serializeDom(mode) };
}
