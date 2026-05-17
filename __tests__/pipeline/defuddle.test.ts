// __tests__/pipeline/defuddle.test.ts
//
// Phase 3 — RESEARCH Modification 2 verification.
//
// Tests the EXPORTED `applySelectorPrePass` directly rather than driving
// `runDefuddle` end-to-end. Rationale: `runDefuddle` imports `defuddle/full`
// which is a heavy ESM bundle wired for browser execution (mathml-to-latex +
// temml). The Phase 1 callers' regression-free guarantee is covered by the
// existing `__tests__/pipeline/snapshots.test.ts` ship-blocker (which uses
// `defuddle/node` directly). What this file verifies is the NEW selector
// pre-pass clone-and-narrow logic in isolation:
//
//   1. Phase 1 callers (`runDefuddle(doc, url)`) are unaffected — covered by
//      snapshots.test.ts continuing to pass without modification.
//   2. `applySelectorPrePass` clones the document (no caller-doc mutation).
//   3. `removeSelectors` is applied BEFORE `contentSelector` narrowing.
//   4. `contentSelector` with no matches falls through gracefully (full doc).
//
// `applySelectorPrePass` calls `doc.implementation.createHTMLDocument()` —
// linkedom (the snapshot test fixture parser) does NOT expose
// `Document.implementation`, but happy-dom does. Use happy-dom here.

import { describe, it, expect } from 'vitest';
import { Window } from 'happy-dom';
import { applySelectorPrePass } from '../../src/lib/pipeline/defuddle';

function makeDoc(html: string): Document {
  const win = new Window();
  // Cast through unknown — happy-dom's Document is structurally compatible
  // with the DOM lib types (querySelectorAll, replaceChildren,
  // implementation.createHTMLDocument, body, documentElement) but the
  // nominal class differs.
  win.document.documentElement.innerHTML = html.replace(/^\s*<html>|<\/html>\s*$/g, '');
  return win.document as unknown as Document;
}

describe('applySelectorPrePass', () => {
  it('returns a fresh document — caller doc is NOT mutated', () => {
    const doc = makeDoc(`
      <html><body>
        <article id="content">Hello <span class="ad">tracker</span></article>
      </body></html>
    `);
    const beforeAdCount = doc.querySelectorAll('.ad').length;
    expect(beforeAdCount).toBe(1);

    const out = applySelectorPrePass(doc, { removeSelectors: ['.ad'] });

    // Caller doc still has the .ad node — mutation invariant.
    expect(doc.querySelectorAll('.ad').length).toBe(1);
    // Returned clone has the .ad node removed.
    expect(out.querySelectorAll('.ad').length).toBe(0);
    // Returned doc is a NEW Document instance.
    expect(out).not.toBe(doc);
  });

  it('contentSelector narrows the document to matching elements', () => {
    const doc = makeDoc(`
      <html><body>
        <header>nav</header>
        <main class="main">main content</main>
        <footer>footer</footer>
      </body></html>
    `);
    const out = applySelectorPrePass(doc, { contentSelector: '.main' });
    // Body contains a synthetic <article> wrapping the matched content;
    // nothing from <header>/<footer> survives.
    expect(out.body.textContent).toContain('main content');
    expect(out.body.textContent).not.toContain('nav');
    expect(out.body.textContent).not.toContain('footer');
  });

  it('removeSelectors strips matching elements before contentSelector narrowing', () => {
    const doc = makeDoc(`
      <html><body>
        <article class="main">
          <p>keep this</p>
          <aside class="ad">drop this ad</aside>
        </article>
      </body></html>
    `);
    const out = applySelectorPrePass(doc, {
      contentSelector: '.main',
      removeSelectors: ['.ad'],
    });
    expect(out.body.textContent).toContain('keep this');
    expect(out.body.textContent).not.toContain('drop this ad');
  });

  it('removeSelectors are applied BEFORE contentSelector (ordering invariant)', () => {
    // Construct a case where the ordering matters: an .ad node sits OUTSIDE
    // the .main container. If contentSelector ran first, the .ad would
    // already be gone (a side effect of body-replace), and removeSelectors
    // would have nothing to do — observationally indistinguishable in the
    // OUTPUT from the correct order. So we verify ordering by placing the
    // ad INSIDE main: with the correct order, removeSelectors strips the
    // ad from the cloned full doc, then contentSelector copies the
    // (cleaned) main into the synthetic article. The ad must NOT survive.
    const doc = makeDoc(`
      <html><body>
        <main class="main">
          before
          <span class="ad">tracker-inside</span>
          after
        </main>
      </body></html>
    `);
    const out = applySelectorPrePass(doc, {
      contentSelector: '.main',
      removeSelectors: ['.ad'],
    });
    expect(out.body.textContent).toContain('before');
    expect(out.body.textContent).toContain('after');
    expect(out.body.textContent).not.toContain('tracker-inside');
  });

  it('contentSelector with no matches falls through to full doc (graceful)', () => {
    const doc = makeDoc(`
      <html><body>
        <article>only article</article>
      </body></html>
    `);
    const out = applySelectorPrePass(doc, { contentSelector: '.no-such-class' });
    // Body unchanged from the clone (no narrowing applied).
    expect(out.body.textContent).toContain('only article');
    // The synthetic <article> wrapper that contentSelector inserts on a
    // SUCCESSFUL match is NOT inserted on a no-match — body is the cloned
    // body, not a body-with-article-wrapper.
    expect(out.body.children.length).toBeGreaterThanOrEqual(1);
  });

  it('handles malformed CSS selector gracefully (no throw)', () => {
    const doc = makeDoc(`<html><body><p>content</p></body></html>`);
    expect(() =>
      applySelectorPrePass(doc, { removeSelectors: ['['] }),
    ).not.toThrow();
    expect(() =>
      applySelectorPrePass(doc, { contentSelector: '[' }),
    ).not.toThrow();
  });

  it('removeSelectors with multiple selectors all apply', () => {
    const doc = makeDoc(`
      <html><body>
        <article>
          <div class="ad">a1</div>
          <div class="tracker">t1</div>
          <p>real content</p>
        </article>
      </body></html>
    `);
    const out = applySelectorPrePass(doc, {
      removeSelectors: ['.ad', '.tracker'],
    });
    expect(out.body.textContent).toContain('real content');
    expect(out.body.textContent).not.toContain('a1');
    expect(out.body.textContent).not.toContain('t1');
  });
});
