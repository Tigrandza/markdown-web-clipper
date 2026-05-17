// src/lib/picker/inferSelector.ts
//
// RESEARCH §Open Question 5 (lines 1394-1397) — selector inference cascade:
//   1. element id          → "#${id}"
//   2. data-testid          → '[data-testid="${val}"]'
//   3. tag + ≤2 classes     → "tag.cls1.cls2"
//   4. fallback             → bare tag name
//
// Pure function — no chrome / browser APIs. The overlay (which runs in the
// host tab via chrome.scripting.executeScript) MUST inline these helpers
// because closure references are stripped during function serialization
// (RESEARCH §Pattern 5 closure-loss caveat). This module is the canonical
// reference implementation and is exercised by unit tests; the overlay
// re-implements the same cascade inline.
//
// CSS-ident escape: characters that have special meaning in a CSS identifier
// (`!"#$%&'()*+,./:;<=>?@[\]^\`{|}~`) are escaped with a leading backslash.
// data-testid values are double-quoted so only embedded `"` need escaping.

const CSS_IDENT_SPECIAL = /([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g;

export function inferSelector(el: Element): string {
  // 1. id wins (most stable, single-instance)
  if (el.id) return '#' + escapeIdent(el.id);

  // 2. data-testid is the next-best stable affordance (test infrastructure
  //    survives refactors and class renames better than ad-hoc class names).
  const testid = el.getAttribute('data-testid');
  if (testid) return '[data-testid="' + escapeAttr(testid) + '"]';

  // 3. tag + up to 2 classes — the user can refine in the editor before save.
  const tag = el.tagName.toLowerCase();
  const cls = (el.getAttribute('class') ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2);
  if (cls.length > 0) {
    return tag + '.' + cls.map(escapeIdent).join('.');
  }

  // 4. bare tag fallback
  return tag;
}

function escapeIdent(s: string): string {
  return s.replace(CSS_IDENT_SPECIAL, '\\$1');
}

function escapeAttr(s: string): string {
  return s.replace(/"/g, '\\"');
}
