// CRITICAL: @joplin/turndown, NOT mainline turndown.
// Pitfall 1 (RESEARCH.md lines 664-669): @joplin/turndown-plugin-gfm calls
// `isCodeBlock_()` which only exists on the Joplin fork. Mainline crashes.
import TurndownService from '@joplin/turndown';
import { gfm } from '@joplin/turndown-plugin-gfm';
import { mathRule } from './math-rule';
import { fencedCodeBlockRule } from './code-rule';
import { complexTableRule } from './complex-table-rule';
import {
  footnoteBackrefRule,
  footnoteItemRule,
  footnoteListRule,
  footnoteRefRule,
} from './footnote-rules';
import { buildImgRule, type ImageRuleCtx } from '@/lib/images/turndownRule';

/**
 * Phase 2 BuildOptions (plan 02-05). Caller-supplied image-rule context.
 * When omitted (the bare overload), no image rule is registered and Turndown's
 * default `<img>` handling fires (`![alt](src)` from raw src attribute).
 *
 * Field semantics mirror ImageRuleCtx (see src/lib/images/turndownRule.ts):
 *   - imgMode        Selected image mode (skip / reference / base64)
 *   - imageMap       Per-URL data: base64 or error
 *   - attachmentsRel 'attachments/<safe-title>' relative path prefix
 */
export interface BuildOptions {
  imgMode: ImageRuleCtx['mode'];
  imageMap: ImageRuleCtx['imageMap'];
  attachmentsRel: ImageRuleCtx['attachmentsRel'];
}

/**
 * Bare overload preserves the Phase 1 selection-mode call site
 * (entrypoints/offscreen/main.ts line 52: `const td = buildTurndown();`).
 * When opts is omitted, the image rule is NOT registered → Turndown's
 * default `<img>` handling applies (emits `![alt](src)` from raw src attr).
 *
 * BuildOptions overload is used by the Phase 2 PROCESS_HTML handler (plan
 * 02-07), which always supplies imageMode + imageMap to dispatch the rule.
 */
export function buildTurndown(): TurndownService;
export function buildTurndown(opts: BuildOptions): TurndownService;
export function buildTurndown(opts?: BuildOptions): TurndownService {
  const td = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    fence: '```',
    bulletListMarker: '-',
  });

  // GFM bundle: tables + strikethrough + taskListItems (CONV-03, CONV-06)
  td.use(gfm);

  // Complex-table fix (quick-260524-udm): tables with descendant
  // rowspan/colspan>=2 emit as raw <table> outerHTML. GFM's pipe
  // grammar can't represent rowspan/colspan; flattening them produces
  // pipe-count-mismatched rows that Obsidian renders as literal `|`
  // text. Registration order is AFTER `td.use(gfm)`: Turndown's
  // addRule unshifts → most-recently-added wins selector race →
  // complexTable is checked first on every <table>. Simple tables
  // fall through to gfm's `table` rule because complexTable's filter
  // returns false when hasRowOrColSpan reports no descendant span >= 2.
  td.addRule('complexTable', complexTableRule);

  // CONV-04: <math data-latex=""> elements (Defuddle standardizes math here)
  td.addRule('math', mathRule);

  // CONV-01: 8-dialect code-block language detection
  td.addRule('fencedCodeBlock', fencedCodeBlockRule);

  // Footnotes — Defuddle standardizes every site to `#fn:`/`#fnref:` anchors,
  // which turn into dead links in a Markdown note. Emit GFM/Obsidian
  // `[^n]` + `[^n]: …` instead. Registered after `td.use(gfm)` so the
  // footnote list/item rules win the selector race against gfm's list rules.
  td.addRule('footnoteRef', footnoteRefRule);
  td.addRule('footnoteBackref', footnoteBackrefRule);
  td.addRule('footnoteList', footnoteListRule);
  td.addRule('footnoteItem', footnoteItemRule);

  // Phase 2 image rule (IMG-01..04) — registered ONLY when opts provided
  // so the bare-call overload from offscreen selection-mode keeps Phase 1's
  // default img handling.
  //
  // Note the field-name remap: BuildOptions.imgMode → ImageRuleCtx.mode.
  // BuildOptions uses `imgMode` to make the field self-describing at the
  // call site; ImageRuleCtx uses `mode` because the rule's body only knows
  // about images already (no ambiguity inside that scope).
  if (opts) {
    td.addRule('image', buildImgRule({
      mode: opts.imgMode,
      imageMap: opts.imageMap,
      attachmentsRel: opts.attachmentsRel,
    }));
  }

  // Turndown escapes a leading `=` in EVERY text node (`^(=+)` in its escape
  // table) so it can never be read as a setext-heading underline. The check is
  // per node, not per output line, so a spreadsheet formula inside emphasis
  // comes out as `_\=A1+A2_` — an escape that is meaningless mid-line. Undo it
  // where the `=` is not actually starting a line.
  const convert = td.turndown.bind(td);
  td.turndown = (input: string | HTMLElement | Document) =>
    unescapeMidLineEquals(convert(input));

  return td;
}

/** `_\=A1+A2_` → `_=A1+A2_`, leaving a genuine line-leading `\=` escaped. */
export function unescapeMidLineEquals(markdown: string): string {
  return markdown.replace(/(?<=\S)\\(=+)/g, '$1');
}
