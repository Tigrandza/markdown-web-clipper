// CONV-02: three capture modes for the content script.
// 'auto'      — full HTML document; offscreen runs Defuddle on it.
// 'full-page' — full document (head + body) with extension UI elements removed
//               (see attribute below); offscreen SKIPS Defuddle and converts
//               the whole <body> (fix quick-260609-wkl). The <head> is kept so
//               offscreen can read <title> / <meta> for the template pipeline.
// 'selection' — innerHTML of cloned Selection range; Defuddle is NOT applied to fragments.
//
// This module is pure-DOM and intentionally has no browser.* dependency, so it can
// be unit-tested under happy-dom without a WXT runtime.

export type CaptureMode = 'auto' | 'full-page' | 'selection';

export function serializeDom(mode: CaptureMode): string {
  if (mode === 'selection') {
    const sel =
      typeof window !== 'undefined' && typeof window.getSelection === 'function'
        ? window.getSelection()
        : null;
    if (!sel || sel.rangeCount === 0) return '';
    const range = sel.getRangeAt(0);
    const fragment = range.cloneContents();
    const div = document.createElement('div');
    div.appendChild(fragment);
    return div.innerHTML;
  }

  if (mode === 'full-page') {
    // Full DOCUMENT clone (not body-only) so offscreen receives <head> /
    // <title> / <meta> and can populate title + description in its
    // Defuddle-bypass branch (quick-260609-wkl). Cloning keeps the live
    // document untouched; only the clone loses the extension UI nodes.
    const clone = document.documentElement.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-clipper-ui]').forEach((el) => el.remove());
    return clone.outerHTML;
  }

  // mode === 'auto': send full document; offscreen runs Defuddle on it.
  //
  // Phase 07.1 plan 02: the [data-clipper-ui] strip has to hold HERE too, not
  // only in 'full-page'. Until this phase the only extension UI in a page was
  // transient and 'auto' relied on Defuddle to discard it; the guided-completion
  // banner is a real, deliberately eye-catching element that sits in the page
  // for as long as a clip is pending — and 'auto' is the DEFAULT mode, so a
  // strip that only covered 'full-page' would leak it into essentially every
  // guided clip. "Defuddle probably drops it" is not a contract.
  //
  // The clone is taken ONLY when a [data-clipper-ui] node is actually present,
  // so the overwhelmingly common case (no extension UI in the page at all) keeps
  // the original zero-copy `outerHTML` path and its cost profile unchanged.
  if (document.querySelector('[data-clipper-ui]')) {
    const clone = document.documentElement.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-clipper-ui]').forEach((el) => el.remove());
    return clone.outerHTML;
  }
  return document.documentElement.outerHTML;
}
