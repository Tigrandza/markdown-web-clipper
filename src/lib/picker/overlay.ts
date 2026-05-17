// src/lib/picker/overlay.ts
//
// D-15 + D-16 visual selector overlay. RESEARCH §Pattern 5 (lines 645-722).
// UI-SPEC §Visual Picker Overlay Constraints (lines 130-167).
//
// CRITICAL — closure loss: `pickerOverlay` is serialized via
// `Function.prototype.toString` and re-parsed inside the host tab when
// `chrome.scripting.executeScript({func, args})` runs it. Anything from this
// module's outer scope is GONE. ALL helpers MUST be inlined inside the
// function body. The only allowed top-level imports are TYPE imports
// (`import type ...`), which are erased by tsc and do not leave a runtime
// reference.
//
// Mitigations enforced inside the function:
//   - T-PICK-01: closed shadow root (`mode: 'closed'`) blocks host-page JS
//     from reading overlay state via `.shadowRoot` (returns null on closed).
//   - T-PICK-03: idempotency guard via `window.__clipperPicker` so a rapid
//     double-trigger does not double-attach the overlay.
//   - Pitfall 3 (RESEARCH lines 982-988): listeners are registered in
//     CAPTURE phase so they fire BEFORE host-page handlers, with
//     preventDefault + stopPropagation on click so the page's own
//     navigation/click handlers don't fire when the user is picking.
//   - UI-SPEC line 140: z-index `2147483647` (Int32 max) so the overlay
//     wins against any host-page stacking context.
//
// Communication: on selection (click) or cancel (Escape), the overlay sends
// a `{type: 'PICKER_RESULT', selector, mode}` runtime message. The
// extension-side `startPicker` listens on `browser.runtime.onMessage` and
// resolves its returned Promise with the selector. Empty `selector` is the
// cancel signal.

export function pickerOverlay(mode: 'content' | 'remove'): void {
  // Idempotency — second invocation while overlay is mounted is a no-op.
  // Cast through an indexed window field so we don't pollute typings.
  const w = window as unknown as { __clipperPicker?: boolean };
  if (w.__clipperPicker) return;
  w.__clipperPicker = true;

  const root = document.createElement('div');
  root.id = 'clipper-picker-root';
  // pointer-events:none on the root so host-page interactions still flow
  // through to the page (the modebar re-enables pointer-events for itself).
  root.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none';
  // Closed shadow root — host-page JS cannot read overlay state via
  // root.shadowRoot (returns null when mode='closed').
  const shadow = root.attachShadow({ mode: 'closed' });

  // Overlay accent — indigo-500 for content, red-600 for remove (UI-SPEC).
  const ACCENT = mode === 'content' ? '99,102,241' : '220,38,38';

  // Inline <style> string — UI-SPEC line 162-167: NO runtime Tailwind
  // compilation, NO external <link>. The CSS lives entirely inside the
  // closed shadow root so host-page rules cannot affect it.
  const style = document.createElement('style');
  style.textContent =
    '.modebar { position: fixed; top: 12px; left: 50%; transform: translateX(-50%);' +
    '           height: 44px; max-width: 600px; background: #18181b; color: #fafafa;' +
    '           font-family: system-ui; font-size: 13px; padding: 0 16px;' +
    '           border-radius: 6px; box-shadow: 0 4px 12px rgba(0,0,0,0.25);' +
    '           display: flex; align-items: center; gap: 16px; pointer-events: auto; }' +
    '.highlight { position: absolute; pointer-events:none;' +
    '             background: rgba(' + ACCENT + ', 0.22);' +
    '             outline: 2px solid rgba(' + ACCENT + ', 1); outline-offset: -2px; }';
  shadow.appendChild(style);

  const modebar = document.createElement('div');
  modebar.className = 'modebar';
  modebar.textContent = 'Picking [' + mode + ']  •  Esc cancel  •  N switch mode';
  shadow.appendChild(modebar);

  const highlight = document.createElement('div');
  highlight.className = 'highlight';
  highlight.style.display = 'none';
  shadow.appendChild(highlight);

  // INLINED inferSelector — closure loss prevents importing the canonical
  // implementation from src/lib/picker/inferSelector.ts. Keep the cascade
  // identical: id → data-testid → tag.cls1.cls2 → bare tag.
  function inferSelector(el: Element): string {
    if (el.id) {
      return '#' + el.id.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');
    }
    const testid = el.getAttribute('data-testid');
    if (testid) {
      return '[data-testid="' + testid.replace(/"/g, '\\"') + '"]';
    }
    const tag = el.tagName.toLowerCase();
    const cls = (el.getAttribute('class') ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
    if (cls.length > 0) {
      return tag + '.' + cls.map((c) => c.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1')).join('.');
    }
    return tag;
  }

  function teardown(): void {
    root.remove();
    delete (window as unknown as { __clipperPicker?: boolean }).__clipperPicker;
    document.removeEventListener('mouseover', onMouseOver, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
  }

  function onMouseOver(e: MouseEvent): void {
    const t = e.target as Element | null;
    if (!t || t === root) return;
    const r = t.getBoundingClientRect();
    highlight.style.display = 'block';
    highlight.style.left = r.left + window.scrollX + 'px';
    highlight.style.top = r.top + window.scrollY + 'px';
    highlight.style.width = r.width + 'px';
    highlight.style.height = r.height + 'px';
  }

  function onClick(e: MouseEvent): void {
    e.preventDefault();
    e.stopPropagation();
    const t = e.target as Element | null;
    if (!t) return;
    const selector = inferSelector(t);
    chrome.runtime.sendMessage({ type: 'PICKER_RESULT', selector, mode });
    teardown();
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      // Empty-string selector = cancel signal (PickerResultSchema allows it).
      chrome.runtime.sendMessage({ type: 'PICKER_RESULT', selector: '', mode });
      teardown();
    }
  }

  // Capture phase — fire before host page's own click handlers (Pitfall 3).
  document.addEventListener('mouseover', onMouseOver, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);

  document.body.appendChild(root);
}
