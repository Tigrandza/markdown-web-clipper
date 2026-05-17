// CONV-02: three capture modes for the content script.
// 'auto'      — full HTML document; offscreen runs Defuddle on it.
// 'full-page' — body clone with extension UI elements removed (see attribute below).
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
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('[data-clipper-ui]').forEach((el) => el.remove());
    return clone.outerHTML;
  }

  // mode === 'auto': send full document; offscreen runs Defuddle on it.
  return document.documentElement.outerHTML;
}
