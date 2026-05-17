import type { TurndownRule } from './types';

/**
 * Custom Turndown rule converting Defuddle's standardized <math> elements
 * into Markdown math syntax: inline `$...$`, block `$$\n...\n$$`.
 *
 * Defuddle's full pipeline (mathml-to-latex + temml) produces
 *   <math display="inline|block" data-latex="LaTeX source">
 *     <semantics>...<annotation encoding="application/x-tex">LATEX</annotation></semantics>
 *   </math>
 *
 * Defuddle's <math> always has children — Turndown's blank-node selector
 * preempts custom rules on truly empty nodes (since <math> is not in
 * meaningful-when-blank). This rule reads ONLY data-latex; children content
 * is intentionally ignored.
 */
export const mathRule: TurndownRule = {
  filter(node) {
    // <math> belongs to the MathML namespace; HTML parsers (jsdom, browser
    // DOMParser, linkedom) preserve its original case as 'math' (lowercase),
    // unlike HTML elements which are uppercased. Match case-insensitively.
    return (
      node.nodeName.toUpperCase() === 'MATH' &&
      (node as Element).hasAttribute('data-latex')
    );
  },
  replacement(_content, node) {
    const latex = (node as Element).getAttribute('data-latex') ?? '';
    const display = (node as Element).getAttribute('display');
    return display === 'block'
      ? `\n\n$$\n${latex}\n$$\n\n`
      : `$${latex}$`;
  },
};
