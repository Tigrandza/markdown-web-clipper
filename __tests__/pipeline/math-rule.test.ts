import { describe, it, expect } from 'vitest';
import TurndownService from '@joplin/turndown';
import { mathRule } from '../../src/lib/pipeline/math-rule';

/**
 * Construct a fresh TurndownService instance with ONLY the math rule attached.
 * Keeps these unit tests independent of the buildTurndown() factory wiring
 * (Task 2). The rule under test is the unit, not the factory.
 *
 * NOTE: <math> elements in tests intentionally include <annotation>...</annotation>
 * children to mirror Defuddle's actual output shape. Defuddle's full pipeline
 * (mathml-to-latex + temml) emits `<math><semantics>...<annotation
 * encoding="application/x-tex">LATEX</annotation></semantics></math>`. Without
 * non-blank children, Turndown's blank-node selector preempts custom rules
 * because <math> is not in the meaningful-when-blank list. This is library
 * behavior, not a bug in the rule. The replacement() reads ONLY data-latex,
 * so the children's content is ignored.
 */
function tdWithMath(): TurndownService {
  const td = new TurndownService();
  td.addRule('math', mathRule);
  return td;
}

describe('mathRule', () => {
  it('converts inline math <math display="inline" data-latex="..."> to $...$', () => {
    const td = tdWithMath();
    const html = '<math display="inline" data-latex="E=mc^2"><annotation>E=mc^2</annotation></math>';
    const out = td.turndown(html);
    // Tolerate Turndown's surrounding whitespace by using toContain
    expect(out).toContain('$E=mc^2$');
  });

  it('converts block math <math display="block" data-latex="..."> to $$...$$', () => {
    const td = tdWithMath();
    const html = '<math display="block" data-latex="\\int_0^1 x dx"><annotation>x</annotation></math>';
    const out = td.turndown(html);
    // Match the $$ envelope with leading/trailing newlines from Turndown's
    // surrounding-whitespace logic via .toMatch on a regex.
    expect(out).toMatch(/\$\$\n\\int_0\^1 x dx\n\$\$/);
  });

  it('does NOT match <math> elements without data-latex attribute', () => {
    const td = tdWithMath();
    const html = '<math display="inline"><annotation>x</annotation></math>';
    const out = td.turndown(html);
    // Without data-latex, the filter returns false and Turndown's default
    // applies — no $ delimiters should appear.
    expect(out).not.toContain('$');
  });

  it('still emits $$ envelope when data-latex is empty (defensive)', () => {
    const td = tdWithMath();
    const html = '<math display="block" data-latex=""><annotation>x</annotation></math>';
    const out = td.turndown(html);
    // Empty latex still produces the block envelope
    expect(out).toMatch(/\$\$\n\n\$\$/);
  });
});

/**
 * Wikipedia / MediaWiki LaTeX normalization (bug: clipped en.wikipedia.org/wiki/Formula).
 *
 * MediaWiki emits a11y MathML whose `alttext` — which Defuddle copies verbatim
 * into `data-latex` — wraps every formula in `{\displaystyle …}` and, for
 * `<chem>` extension tags, additionally in `{\ce {…}}`. Both wrappers are
 * rendering hints for MediaWiki's own texvc renderer, not part of the source
 * formula, and the `\ce` one makes structural formulas unrenderable: mhchem
 * (MathJax AND KaTeX) fails on a braced `{\overset …}` group inside `\ce{}`
 * with "Missing argument for \text".
 */
describe('mathRule — MediaWiki LaTeX normalization', () => {
  const run = (latex: string): string => {
    const td = tdWithMath();
    const el = `<math display="inline" data-latex="LATEX"><annotation>x</annotation></math>`
      .replace('LATEX', latex.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'));
    return td.turndown(el).trim();
  };

  it('strips the outer {\\displaystyle …} wrapper', () => {
    expect(run('{\\displaystyle 8x-5}')).toBe('$8x-5$');
  });

  it('strips the outer {\\textstyle …} wrapper', () => {
    expect(run('{\\textstyle \\sum _{i}a_{i}}')).toBe('$\\sum _{i}a_{i}$');
  });

  it('keeps \\displaystyle that is NOT a full-span wrapper', () => {
    // Two sibling groups — the leading `{` does not close at the final `}`.
    expect(run('{\\displaystyle a}+{\\displaystyle b}')).toBe('${\\displaystyle a}+{\\displaystyle b}$');
  });

  it('keeps inner \\displaystyle inside the formula body', () => {
    expect(run('{\\displaystyle {\\overset {\\displaystyle H}{C}}}')).toBe('${\\overset {\\displaystyle H}{C}}$');
  });

  it('unwraps \\ce when its body has a braced \\overset/\\underset group (mhchem cannot parse it)', () => {
    const unit = '{\\overset {\\displaystyle H \\atop |}{\\underset {| \\atop \\displaystyle H}{C}}}';
    expect(run(`{\\displaystyle {\\ce {H-${unit}-H}}}`)).toBe(`$H-${unit}-H$`);
  });

  it('keeps \\ce for ordinary chemistry (mhchem renders it)', () => {
    expect(run('{\\displaystyle {\\ce {CO2 + C -> 2CO}}}')).toBe('${\\ce {CO2 + C -> 2CO}}$');
  });

  it('keeps \\ce for an unbraced \\overset oxidation number (mhchem renders it)', () => {
    expect(run('{\\displaystyle {\\ce {\\overset {0}{Zn}}}}')).toBe('${\\ce {\\overset {0}{Zn}}}$');
  });

  it('leaves non-MediaWiki LaTeX untouched', () => {
    expect(run('E=mc^2')).toBe('$E=mc^2$');
  });

  it('block math strips the wrapper too', () => {
    const td = tdWithMath();
    const out = td.turndown('<math display="block" data-latex="{\\displaystyle F=ma}"><annotation>x</annotation></math>');
    expect(out).toMatch(/\$\$\nF=ma\n\$\$/);
  });
});
