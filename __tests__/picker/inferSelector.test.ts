// __tests__/picker/inferSelector.test.ts
//
// RESEARCH §Open Question 5 (lines 1394-1397) cascade verification.
// Pure unit tests against the canonical implementation. The overlay's
// inlined copy is structurally identical (closure-loss requires duplication;
// see overlay.ts comment).

import { describe, it, expect, beforeEach } from 'vitest';
import { Window } from 'happy-dom';
import { inferSelector } from '../../src/lib/picker/inferSelector';

let document: Document;

beforeEach(() => {
  const win = new Window();
  document = win.document as unknown as Document;
});

function makeEl(html: string): Element {
  const wrap = document.createElement('div');
  wrap.innerHTML = html;
  const child = wrap.firstElementChild;
  if (!child) throw new Error('html produced no element');
  return child;
}

describe('inferSelector', () => {
  it('Test 1: id wins → returns "#${id}"', () => {
    const el = makeEl('<div id="main"></div>');
    expect(inferSelector(el)).toBe('#main');
  });

  it('Test 2: data-testid when no id → [data-testid="..."]', () => {
    const el = makeEl('<div data-testid="hero"></div>');
    expect(inferSelector(el)).toBe('[data-testid="hero"]');
  });

  it("Test 3: tag + up to 2 classes → 'tag.cls1.cls2'", () => {
    const el = makeEl('<section class="a b c d"></section>');
    expect(inferSelector(el)).toBe('section.a.b');
  });

  it('Test 4: bare tag fallback when no id / data-testid / class', () => {
    const el = makeEl('<article></article>');
    expect(inferSelector(el)).toBe('article');
  });

  it('Test 5: special CSS chars in class names are escaped', () => {
    // Tailwind-style colon class names — `cls:foo` would be a syntax error
    // in a CSS selector if not escaped. Expect `\:` between cls and foo.
    const el = makeEl('<div class="cls:foo"></div>');
    const result = inferSelector(el);
    // We do NOT assert literal output (engine differences in escape style)
    // — assert that the colon is preceded by a backslash, which is the
    // CSS-ident escape form.
    expect(result.includes('\\:foo')).toBe(true);
    expect(result.startsWith('div.cls')).toBe(true);
  });

  it('escapes special chars in id values too', () => {
    const el = makeEl('<div></div>');
    el.id = 'has:colon';
    expect(inferSelector(el)).toBe('#has\\:colon');
  });

  it('escapes embedded quotes in data-testid', () => {
    const el = makeEl('<div></div>');
    el.setAttribute('data-testid', 'a"b');
    expect(inferSelector(el)).toBe('[data-testid="a\\"b"]');
  });

  it('id wins over data-testid when both present', () => {
    const el = makeEl('<div id="x" data-testid="y"></div>');
    expect(inferSelector(el)).toBe('#x');
  });

  it('data-testid wins over class', () => {
    const el = makeEl('<div data-testid="x" class="a b"></div>');
    expect(inferSelector(el)).toBe('[data-testid="x"]');
  });

  it('limits classes to first 2 even with many', () => {
    const el = makeEl(
      '<p class="cls1 cls2 cls3 cls4 cls5 cls6"></p>',
    );
    expect(inferSelector(el)).toBe('p.cls1.cls2');
  });

  it('handles empty class attribute (whitespace only) → bare tag', () => {
    const el = makeEl('<span class="   "></span>');
    expect(inferSelector(el)).toBe('span');
  });
});
