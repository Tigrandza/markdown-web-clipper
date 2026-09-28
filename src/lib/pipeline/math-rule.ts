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
    const raw = (node as Element).getAttribute('data-latex') ?? '';
    const latex = normalizeLatex(raw);
    const display = (node as Element).getAttribute('display');
    return display === 'block'
      ? `\n\n$$\n${latex}\n$$\n\n`
      : `$${latex}$`;
  },
};

/**
 * Normalize MediaWiki-flavoured LaTeX so it renders in Markdown math engines.
 *
 * MediaWiki's a11y MathML carries `alttext` (which Defuddle copies verbatim
 * into `data-latex`) written for its OWN texvc renderer, not for MathJax or
 * KaTeX. Two wrappers come along that are not part of the source formula:
 *
 *   1. `{\displaystyle …}` on every formula — noise, and it forces
 *      display-size glyphs inside inline `$…$`.
 *   2. `{\ce {…}}` on every `<chem>` extension tag. mhchem cannot parse a
 *      BRACED `{\overset …}` / `{\underset …}` group inside `\ce{}` — both
 *      MathJax and KaTeX fail with "Missing argument for \text". That is
 *      exactly the shape MediaWiki emits for structural formulas (e.g. the
 *      butane diagram on en.wikipedia.org/wiki/Formula), so the clipped
 *      Markdown rendered as a red-on-yellow MathJax error instead of a formula.
 *
 * Exported for unit tests.
 */
export function normalizeLatex(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return trimmed;
  return unwrapUnrenderableCe(stripStyleWrapper(trimmed));
}

/** `{\displaystyle X}` → `X`, when the leading brace spans the whole string. */
const STYLE_WRAPPER_RE = /^\{\\(?:display|text|script|scriptscript)style\b\s*/;

function stripStyleWrapper(latex: string): string {
  const match = STYLE_WRAPPER_RE.exec(latex);
  if (!match) return latex;
  // Only a full-span wrapper is removable: `{\displaystyle a}+{\displaystyle b}`
  // must stay untouched, otherwise the `+` would escape the first group.
  if (matchingBrace(latex, 0) !== latex.length - 1) return latex;
  return latex.slice(match[0].length, -1).trim();
}

/**
 * A braced layout group inside `\ce{}` — the shape mhchem chokes on.
 * `\ce{\overset {0}{Zn}}` (unbraced) parses fine and keeps chemistry
 * typesetting, so it is deliberately NOT matched. MediaWiki always braces
 * these groups, so this covers every MediaWiki structural formula.
 */
const MHCHEM_HOSTILE_RE = /\{\s*\\(?:overset|underset)\b/;

const CE_HEAD_RE = /^\\ce\s*\{/;

/** `{\ce {H-{\overset …}-H}}` → `H-{\overset …}-H` when mhchem would fail. */
function unwrapUnrenderableCe(latex: string): string {
  // MediaWiki wraps chem in a redundant outer group: `{\ce {…}}`.
  let core = latex;
  if (core.startsWith('{') && matchingBrace(core, 0) === core.length - 1) {
    const inner = core.slice(1, -1).trim();
    if (inner.startsWith('\\ce')) core = inner;
  }

  const head = CE_HEAD_RE.exec(core);
  if (!head) return latex;

  const open = head[0].length - 1;
  const close = matchingBrace(core, open);
  // `\ce{…}` must span the rest of the string; anything trailing means the
  // formula mixes chem with other math and is left alone.
  if (close !== core.length - 1) return latex;

  const body = core.slice(open + 1, close);
  return MHCHEM_HOSTILE_RE.test(body) ? body.trim() : latex;
}

/**
 * Index of the `}` matching the `{` at `open`, or -1 when unbalanced.
 * Escaped braces (`\{`, `\}`) and any other escaped char are skipped.
 */
function matchingBrace(s: string, open: number): number {
  if (s[open] !== '{') return -1;
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\') {
      i++; // consume the escaped character
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}
