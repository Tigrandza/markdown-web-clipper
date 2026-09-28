// __tests__/pipeline/footnote-rules.test.ts
//
// quick-260821 — Defuddle standardizes footnotes to `#fn:`/`#fnref:` anchors.
// Straight through Turndown those become `<sup>[9](#fn:9)</sup>` and
// `[↩](#fnref:9)` — dead links, because the anchors exist nowhere in the note.
// These rules emit GFM/Obsidian footnote syntax instead.

import { describe, it, expect } from 'vitest';
import { buildTurndown } from '../../src/lib/pipeline/turndown';

const md = (html: string): string => buildTurndown().turndown(html);

// Exact shape Defuddle emits (verified against a real Wikipedia clip).
const REF = '<sup id="fnref:9"><a href="#fn:9">9</a></sup>';
const ITEM = (n: string, body: string) =>
  `<li id="fn:${n}"><p>${body} <a class="footnote-backref" title="return to article" href="#fnref:${n}">↩</a></p></li>`;
const LIST = (items: string) => `<div id="footnotes"><ol>${items}</ol></div>`;

describe('footnote rules', () => {
  it('converts an inline reference to [^n]', () => {
    expect(md(`<p>and minus (−) signs.${REF}</p>`)).toBe('and minus (−) signs.[^9]');
  });

  it('converts a footnote item to a [^n]: definition', () => {
    const out = md(LIST(ITEM('9', 'Atkins, P.W. <i>Inorganic chemistry</i>')));
    expect(out).toBe('[^9]: Atkins, P.W. _Inorganic chemistry_');
  });

  it('drops the ↩ back-link', () => {
    const out = md(LIST(ITEM('1', 'Dijkstra, E.W. (July 1996)')));
    expect(out).not.toContain('↩');
    expect(out).not.toContain('#fnref:');
  });

  it('does not number the footnote list', () => {
    const out = md(LIST(ITEM('1', 'First') + ITEM('2', 'Second')));
    expect(out).toBe('[^1]: First\n\n[^2]: Second');
    expect(out).not.toMatch(/^\s*1\./m);
  });

  it('keeps links inside a footnote definition', () => {
    const out = md(LIST(ITEM('3', 'See <a href="https://example.com/a">the source</a>')));
    expect(out).toBe('[^3]: See [the source](https://example.com/a)');
  });

  it('indents continuation lines so they stay in the footnote', () => {
    const out = md(LIST('<li id="fn:4"><p>First paragraph.</p><p>Second paragraph.</p></li>'));
    expect(out).toBe('[^4]: First paragraph.\n\n    Second paragraph.');
  });

  it('reads the label from the anchor when the sup carries no id', () => {
    expect(md('<p>text<sup><a href="#fn:12">12</a></sup></p>')).toBe('text[^12]');
  });

  it('sanitizes labels that would break the reference syntax', () => {
    expect(md('<p>text<sup id="fnref:note 3]"><a href="#fn:note 3]">a</a></sup></p>')).toBe(
      'text[^note-3-]',
    );
  });

  it('leaves ordinary superscripts and lists alone', () => {
    expect(md('<p>E=mc<sup>2</sup></p>')).toBe('E=mc<sup>2</sup>');
    expect(md('<ol><li>one</li><li>two</li></ol>')).toBe('1.  one\n2.  two');
  });

  it('round-trips a reference and its definition', () => {
    const out = md(`<p>Fact.${REF}</p>${LIST(ITEM('9', 'The source'))}`);
    expect(out).toBe('Fact.[^9]\n\n[^9]: The source');
  });
});
