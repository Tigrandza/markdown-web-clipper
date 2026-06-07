import type { TurndownRule } from './types';

/**
 * Returns true iff the given <table> Element has ANY descendant <td> or
 * <th> with a `rowspan` or `colspan` attribute whose numeric value is >= 2.
 *
 * Why >= 2 (not "attribute present"):
 *   HTML5 default is `colspan="1"` / `rowspan="1"`. Some MediaWiki
 *   templates redundantly emit `colspan="1"` on every cell of every row;
 *   treating those as "complex" would force EVERY wikitable through the
 *   raw-HTML path and silently regress the existing wikipedia-tables.html
 *   snapshot. Non-numeric / "0" / negative values are treated as 1 (the
 *   browser default) via parseInt → NaN → falls under the < 2 branch.
 *   Empty attribute (no value) also resolves to NaN → simple.
 */
export function hasRowOrColSpan(table: Element): boolean {
  const cells = table.querySelectorAll('td, th');
  // for-of over NodeList: TS infers `cell` as `Element` (no undefined),
  // unlike numeric indexing which is `Element | undefined` under
  // noUncheckedIndexedAccess.
  for (const cell of cells) {
    const colspan = parseInt(cell.getAttribute('colspan') ?? '1', 10);
    const rowspan = parseInt(cell.getAttribute('rowspan') ?? '1', 10);
    if (colspan >= 2 || rowspan >= 2) return true;
  }
  return false;
}

/**
 * Custom Turndown rule that emits a <table>'s raw outerHTML whenever it
 * contains ANY descendant <td>/<th> with `rowspan>=2` or `colspan>=2`.
 *
 * Why raw HTML for complex tables:
 *   Markdown's GFM tables grammar has NO syntax for rowspan/colspan.
 *   @joplin/turndown-plugin-gfm's `table` rule tries to flatten
 *   rowspan/colspan continuation cells into one-cell rows, producing
 *   output where the header row has N pipes, the separator row has
 *   N+M pipes, and "continuation" rows have 1 pipe — structurally
 *   invalid GFM. Obsidian (and every strict-GFM viewer) sees the
 *   pipe-count mismatch, gives up on table parsing, and renders the
 *   literal `|` characters as text. The user's clipped
 *   "First Lords of the Admiralty UK (1801-1964)" table is the
 *   pathological case: header has 8 columns, separator emits 11
 *   `---` cells, some data rows have 8 cells, others have 1.
 *
 *   Raw HTML round-trips losslessly: HTML <table> is valid CommonMark
 *   (and valid GFM) — Markdown-it, marked, Obsidian, GitHub all
 *   render embedded HTML tables natively. The cost is "no editing
 *   convenience inside the .md", which is acceptable for the
 *   <1% of pages where rowspan/colspan appears.
 *
 * Rule-order priority (see PLAN.md C-3 decision matrix):
 *   This rule MUST be registered AFTER `td.use(gfm)` in turndown.ts.
 *   Turndown's `addRule` unshifts → most-recently-added wins selector
 *   race → complexTable is checked first on every TABLE node. On a
 *   complex table, hasRowOrColSpan returns true and complexTable
 *   fires. On a simple table, hasRowOrColSpan returns false →
 *   filter returns false → Turndown falls through to gfm's `table`
 *   rule (which matches `nodeName === 'TABLE'` unconditionally).
 *   Registering BEFORE gfm would cause gfm to win on EVERY table
 *   (including complex ones) and our rule would never run.
 */
export const complexTableRule: TurndownRule = {
  filter(node) {
    return node.nodeName === 'TABLE' && hasRowOrColSpan(node);
  },
  replacement(_content, node) {
    // outerHTML returns the table + all descendants verbatim. Surround
    // with blank lines so the HTML block sits as its own Markdown block
    // (CommonMark requires a blank line before an HTML block for it to
    // parse as HTML rather than inline content).
    return `\n\n${node.outerHTML}\n\n`;
  },
};
