// __tests__/pipeline/dom-fixups.test.ts
//
// quick-260821 — two Defuddle defects reproduced from a real Wikipedia clip
// (https://en.wikipedia.org/wiki/Formula):
//   1. `{{sfrac|4|3}}` clipped as "43" — Defuddle removes `.sr-only`, where
//      MediaWiki hides the fraction slash.
//   2. `H<sub>2</sub>O` clipped as "H <sub>2</sub> O" — Defuddle injects a
//      space between a text node and an adjacent inline element.

import { describe, it, expect } from 'vitest';
import { parseHTML } from 'linkedom';
import {
  collapseStackedSubSup,
  flattenFractionMarkup,
  hasFractionMarkup,
  hasGitHubCodeBlocks,
  normalizeInjectedWhitespace,
  restoreGitHubCodeLanguages,
  stripInjectedSubSupSpaces,
} from '../../src/lib/pipeline/dom-fixups';

function body(html: string): Element {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  return document.body as unknown as Element;
}

describe('flattenFractionMarkup', () => {
  // Exact markup MediaWiki emits for {{sfrac|4|3}}, word joiners included.
  const SFRAC =
    '<span class="sfrac">⁠<span class="tion">' +
    '<span class="num">4</span><span class="sr-only">/</span><span class="den">3</span>' +
    '</span>⁠</span>';

  it('collapses {{sfrac}} to plain text before Defuddle can strip the slash', () => {
    const el = body(`<p><i>V</i> = ${SFRAC} π</p>`);
    expect(flattenFractionMarkup(el)).toBe(1);
    expect(el.textContent).toBe('V = 4/3 π');
  });

  it('drops the invisible word joiners along with the wrapper', () => {
    const el = body(`<p>${SFRAC}</p>`);
    flattenFractionMarkup(el);
    expect(el.textContent).toBe('4/3');
    expect(el.textContent).not.toMatch(/[⁠​]/);
  });

  it('normalizes the FRACTION SLASH to ASCII', () => {
    const el = body('<p><span class="frac"><span class="num">1</span>⁄<span class="den">2</span></span></p>');
    flattenFractionMarkup(el);
    expect(el.textContent).toBe('1/2');
  });

  it('prefers the .sr-only spoken value for mixed fractions', () => {
    const el = body(
      '<p><span class="frac"><span class="sr-only">2 1/2</span>2' +
        '<span class="num">1</span>⁄<span class="den">2</span></span></p>',
    );
    flattenFractionMarkup(el);
    expect(el.textContent).toBe('2 1/2');
  });

  it('ignores .frac wrappers without a numerator/denominator pair', () => {
    const el = body('<p><span class="frac">not a fraction</span></p>');
    expect(flattenFractionMarkup(el)).toBe(0);
    expect(el.innerHTML).toContain('<span class="frac">');
  });

  it('is a no-op on documents with no fraction markup', () => {
    const el = body('<p>plain text</p>');
    expect(hasFractionMarkup(el)).toBe(false);
    expect(flattenFractionMarkup(el)).toBe(0);
  });

  it('is idempotent', () => {
    const el = body(`<p>${SFRAC}</p>`);
    flattenFractionMarkup(el);
    const once = el.innerHTML;
    expect(flattenFractionMarkup(el)).toBe(0);
    expect(el.innerHTML).toBe(once);
  });
});

describe('stripInjectedSubSupSpaces', () => {
  const text = (html: string): string => {
    const el = body(html);
    stripInjectedSubSupSpaces(el);
    return el.innerHTML;
  };

  it('closes up a subscript inside a chemical formula', () => {
    expect(text('<p>H <sub>2</sub> O is the chemical formula</p>')).toBe(
      '<p>H<sub>2</sub>O is the chemical formula</p>',
    );
  });

  it('closes up a formula with brackets', () => {
    expect(text('<p>formula (CH <sub>3</sub>) <sub>3</sub> CH.</p>')).toBe(
      '<p>formula (CH<sub>3</sub>)<sub>3</sub>CH.</p>',
    );
  });

  it('closes up consecutive element symbols', () => {
    expect(text('<p>C <sub>6</sub> H <sub>12</sub> O <sub>6</sub></p>')).toBe(
      '<p>C<sub>6</sub>H<sub>12</sub>O<sub>6</sub></p>',
    );
  });

  it('keeps the space when prose follows the subscript', () => {
    // "CB<sub>n</sub> is a variable ratio" — lowercase means prose, not a symbol.
    expect(text('<p>CB <sub>n</sub> is a variable ratio</p>')).toBe(
      '<p>CB<sub>n</sub> is a variable ratio</p>',
    );
  });

  it('keeps unit spacing after a superscript', () => {
    // 1.380649×10⁻²³ J⋅K⁻¹ — the space before the unit is genuine.
    expect(text('<p>1.380649×10 <sup>−23</sup> J⋅K <sup>−1</sup>, and</p>')).toBe(
      '<p>1.380649×10<sup>−23</sup> J⋅K<sup>−1</sup>, and</p>',
    );
  });

  it('leaves a lone whitespace-only sibling alone', () => {
    // Footnote refs sit between two <sup> elements with nothing else around.
    const html = '<p>objects.<sup>[6]</sup> <sup>[7]</sup></p>';
    expect(text(html)).toBe(html);
  });

  it('leaves a deliberate multi-space run alone', () => {
    const html = '<p>x  <sub>2</sub></p>';
    expect(text(html)).toBe(html);
  });

  it('is idempotent', () => {
    const el = body('<p>H <sub>2</sub> O</p>');
    expect(stripInjectedSubSupSpaces(el)).toBe(2);
    const once = el.innerHTML;
    expect(stripInjectedSubSupSpaces(el)).toBe(0);
    expect(el.innerHTML).toBe(once);
  });
});

describe('collapseStackedSubSup', () => {
  const run = (html: string): string => {
    const el = body(html);
    collapseStackedSubSup(el);
    return el.innerHTML;
  };

  it('joins a charge stacked over a count (ozone anion)', () => {
    // MediaWiki markup for O₃⁻; the <br> would become a Markdown hard break.
    expect(run('<p>O<span><sup>−</sup><br><sub>3</sub></span> denotes ozone</p>')).toBe(
      '<p>O<span><sup>−</sup><sub>3</sub></span> denotes ozone</p>',
    );
  });

  it('drops the whitespace that framed the line break', () => {
    expect(run('<p>O <sup>−</sup> <br> <sub>3</sub></p>')).toBe('<p>O <sup>−</sup><sub>3</sub></p>');
  });

  it('keeps a <br> between two of the same tag', () => {
    const html = '<p><sub>a</sub><br><sub>b</sub></p>';
    expect(run(html)).toBe(html);
  });

  it('keeps an ordinary line break', () => {
    const html = '<p>first line<br>second line</p>';
    expect(run(html)).toBe(html);
  });

  it('is idempotent', () => {
    const el = body('<p>O<sup>−</sup><br><sub>3</sub></p>');
    expect(collapseStackedSubSup(el)).toBe(1);
    expect(collapseStackedSubSup(el)).toBe(0);
  });
});

describe('normalizeInjectedWhitespace', () => {
  const run = (html: string): string => {
    const el = body(html);
    normalizeInjectedWhitespace(el);
    return el.textContent ?? '';
  };

  it('collapses a thin space wedged between injected spaces', () => {
    // `<i>V</i>` followed by a stripped <span class="nowrap"> holding U+2009.
    expect(run('<p>volume <i>V</i>   is given by</p>')).toBe('volume V is given by');
  });

  it('closes up a space before a contraction', () => {
    expect(run("<p>computing science 's founding generation</p>")).toBe(
      "computing science's founding generation",
    );
  });

  it('handles a curly apostrophe too', () => {
    expect(run('<p>Dijkstra ’s own words</p>')).toBe('Dijkstra’s own words');
  });

  it('closes up a space after an opening quote', () => {
    expect(run('<p>words, " A picture may be worth</p>')).toBe('words, "A picture may be worth');
  });

  it('leaves a closing quote alone', () => {
    expect(run('<p>a thousand pictures." Next sentence</p>')).toBe(
      'a thousand pictures." Next sentence',
    );
  });

  it('leaves non-breaking spaces alone', () => {
    // MediaWiki uses NBSP deliberately: `10 km`, `Fig. 3`.
    expect(run('<p>10 km</p>')).toBe('10 km');
  });

  it('does not touch text inside code or pre', () => {
    const html = '<pre><code>a   b</code></pre>';
    expect(run(html)).toBe('a   b');
  });

  it('is idempotent', () => {
    const el = body("<p>science 's   words</p>");
    expect(normalizeInjectedWhitespace(el)).toBe(1);
    const once = el.textContent;
    expect(normalizeInjectedWhitespace(el)).toBe(0);
    expect(el.textContent).toBe(once);
  });
});

// ---------------------------------------------------------------------------
// github.com — debug session `github-code-fence-lang-lost` (2026-09-15)
// ---------------------------------------------------------------------------

describe('restoreGitHubCodeLanguages', () => {
  const wrapper = (scope: string, inner = '<pre>x</pre>') =>
    `<div class="highlight highlight-${scope} notranslate position-relative overflow-auto" dir="auto">${inner}</div>`;

  it('stamps data-lang on the wrapper AND its <pre> from highlight-source-<lang>', () => {
    const root = body(wrapper('source-js'));
    expect(restoreGitHubCodeLanguages(root)).toBe(1);
    expect(root.querySelector('div.highlight')?.getAttribute('data-lang')).toBe('js');
    expect(root.querySelector('pre')?.getAttribute('data-lang')).toBe('js');
  });

  it('maps highlight-text-html-basic to html', () => {
    const root = body(wrapper('text-html-basic'));
    restoreGitHubCodeLanguages(root);
    expect(root.querySelector('pre')?.getAttribute('data-lang')).toBe('html');
  });

  it('passes an unknown scope through with only the source-/text- prefix dropped', () => {
    const root = body(wrapper('source-python') + wrapper('text-md'));
    expect(restoreGitHubCodeLanguages(root)).toBe(2);
    const langs = Array.from(root.querySelectorAll('pre')).map((p) => p.getAttribute('data-lang'));
    expect(langs).toEqual(['python', 'md']);
  });

  it('reads <pre lang="…"> with no wrapper', () => {
    const root = body('<pre lang="ts">const a = 1;</pre>');
    expect(restoreGitHubCodeLanguages(root)).toBe(1);
    expect(root.querySelector('pre')?.getAttribute('data-lang')).toBe('ts');
  });

  it('never overwrites a language hint that is already on <pre> or <code>', () => {
    const root = body(
      wrapper('source-js', '<pre><code class="language-typescript">x</code></pre>') +
        '<pre lang="js" data-lang="rust">y</pre>',
    );
    expect(restoreGitHubCodeLanguages(root)).toBe(0);
    expect(root.querySelector('div.highlight')?.hasAttribute('data-lang')).toBe(false);
    expect(root.querySelector('pre')?.hasAttribute('data-lang')).toBe(false);
    expect(root.querySelector('pre[lang]')?.getAttribute('data-lang')).toBe('rust');
  });

  it('is a no-op on a plain .highlight wrapper with no linguist scope', () => {
    const root = body('<div class="highlight"><pre><code>x</code></pre></div>');
    expect(restoreGitHubCodeLanguages(root)).toBe(0);
    expect(root.querySelector('pre')?.hasAttribute('data-lang')).toBe(false);
  });
});

describe('hasGitHubCodeBlocks', () => {
  it('fires on a highlight-source-* wrapper', () => {
    expect(hasGitHubCodeBlocks(body('<div class="highlight highlight-source-shell"><pre>x</pre></div>'))).toBe(true);
  });

  it('fires on a highlight-text-* wrapper', () => {
    expect(hasGitHubCodeBlocks(body('<div class="highlight highlight-text-md"><pre>x</pre></div>'))).toBe(true);
  });

  it('fires on <pre lang>', () => {
    expect(hasGitHubCodeBlocks(body('<pre lang="js">x</pre>'))).toBe(true);
  });

  it('stays quiet on ordinary code', () => {
    expect(hasGitHubCodeBlocks(body('<pre><code class="language-js">x</code></pre>'))).toBe(false);
    expect(hasGitHubCodeBlocks(body('<div class="highlight"><pre>x</pre></div>'))).toBe(false);
  });
});
