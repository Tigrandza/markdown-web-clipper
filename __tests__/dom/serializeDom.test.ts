// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import { serializeDom } from '../../src/lib/dom/serializeDom';

describe('serializeDom', () => {
  beforeEach(() => {
    // Reset DOM between tests so leftover nodes don't leak
    document.body.innerHTML = '';
    // Clear any selection that might be carrying over
    const sel = window.getSelection?.();
    if (sel) sel.removeAllRanges();
  });

  it('mode=auto returns full document.documentElement.outerHTML', () => {
    document.body.innerHTML = '<p id="x">hello</p>';
    const out = serializeDom('auto');
    expect(out.startsWith('<html')).toBe(true);
    expect(out).toContain('<p id="x">hello</p>');
    expect(out).toContain('</html>');
  });

  it('mode=full-page returns body clone with [data-clipper-ui] elements removed', () => {
    document.body.innerHTML =
      '<article id="content"><p>article body</p></article>' +
      '<div data-clipper-ui="popup">EXTENSION UI</div>';
    const out = serializeDom('full-page');
    expect(out).toContain('<article id="content">');
    expect(out).toContain('article body');
    expect(out).not.toContain('EXTENSION UI');
    expect(out).not.toContain('data-clipper-ui');
  });

  it('mode=selection with a real range returns the inner HTML of the cloned fragment', () => {
    document.body.innerHTML = '<div id="root"><span>alpha</span><span>beta</span></div>';
    const root = document.getElementById('root') as HTMLElement;
    const range = document.createRange();
    range.selectNodeContents(root);
    const sel = window.getSelection();
    expect(sel).not.toBeNull();
    sel!.removeAllRanges();
    sel!.addRange(range);

    const out = serializeDom('selection');
    expect(out).toContain('<span>alpha</span>');
    expect(out).toContain('<span>beta</span>');
    expect(out).not.toContain('<div id="root">');
  });

  it('mode=selection with no selection returns empty string (no throw)', () => {
    const sel = window.getSelection();
    if (sel) sel.removeAllRanges();
    expect(() => serializeDom('selection')).not.toThrow();
    expect(serializeDom('selection')).toBe('');
  });

  it('mode=full-page strips the original [data-clipper-ui] element from returned HTML', () => {
    document.body.innerHTML =
      '<main>keep me</main>' +
      '<aside data-clipper-ui="toolbar">remove me</aside>';
    const out = serializeDom('full-page');
    expect(out).toContain('keep me');
    expect(out).not.toContain('remove me');
    // Confirm the live document still has it (we operate on a clone)
    expect(document.querySelector('[data-clipper-ui]')).not.toBeNull();
  });
});
