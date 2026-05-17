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
