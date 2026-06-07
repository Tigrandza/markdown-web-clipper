import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import { buildTurndown } from '../../src/lib/pipeline/turndown';
import {
  hasRowOrColSpan,
} from '../../src/lib/pipeline/complex-table-rule';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const fixtureDir = join(__dirname, '..', 'fixtures');

function load(name: string): string {
  return readFileSync(join(fixtureDir, name), 'utf-8');
}

function tableEl(html: string): Element {
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`);
  const t = document.querySelector('table');
  if (!t) throw new Error('test setup: no <table> in input');
  return t as unknown as Element;
}

// ============================================================================
// hasRowOrColSpan — helper unit tests (7)
// ============================================================================
describe('hasRowOrColSpan', () => {
  it('returns true when any descendant <td> has colspan="2"', () => {
    const t = tableEl('<table><tr><td colspan="2">x</td></tr></table>');
    expect(hasRowOrColSpan(t)).toBe(true);
  });

  it('returns true when any descendant <td> has rowspan="3"', () => {
    const t = tableEl('<table><tr><td rowspan="3">x</td></tr></table>');
    expect(hasRowOrColSpan(t)).toBe(true);
  });

  it('returns true when any descendant <th> has colspan="4"', () => {
    const t = tableEl('<table><thead><tr><th colspan="4">x</th></tr></thead></table>');
    expect(hasRowOrColSpan(t)).toBe(true);
  });

  it('returns false when all cells have colspan="1" (HTML5 default)', () => {
    const t = tableEl('<table><tr><td colspan="1">a</td><td colspan="1">b</td></tr></table>');
    expect(hasRowOrColSpan(t)).toBe(false);
  });

  it('returns false when no rowspan/colspan attributes are present', () => {
    const t = tableEl('<table><tr><td>a</td><td>b</td></tr></table>');
    expect(hasRowOrColSpan(t)).toBe(false);
  });

  it('returns false for non-numeric span values (treated as 1)', () => {
    const t = tableEl('<table><tr><td colspan="abc">x</td></tr></table>');
    expect(hasRowOrColSpan(t)).toBe(false);
  });

  it('returns false for an empty table (defensive)', () => {
    const t = tableEl('<table><tbody></tbody></table>');
    expect(hasRowOrColSpan(t)).toBe(false);
  });
});

// ============================================================================
// complexTableRule integration — through buildTurndown (4)
// ============================================================================
describe('complexTableRule (integrated via buildTurndown)', () => {
  it('emits raw <table>...</table> HTML for a table with rowspan', () => {
    const td = buildTurndown();
    const html =
      '<table><thead><tr><th>H1</th><th>H2</th></tr></thead>' +
      '<tbody><tr><td rowspan="2">A</td><td>B</td></tr>' +
      '<tr><td>C</td></tr></tbody></table>';
    const out = td.turndown(html);
    expect(out).toContain('<table');
    expect(out).toContain('</table>');
    expect(out).toContain('rowspan="2"');
    // NO GFM separator row (the failure mode this fix prevents).
    expect(out).not.toMatch(/^\|\s*-+\s*\|\s*-+\s*\|/m);
  });

  it('emits raw <table>...</table> HTML for a table with colspan', () => {
    const td = buildTurndown();
    const html =
      '<table><tbody><tr><td colspan="3">spanning</td></tr>' +
      '<tr><td>a</td><td>b</td><td>c</td></tr></tbody></table>';
    const out = td.turndown(html);
    expect(out).toContain('<table');
    expect(out).toContain('colspan="3"');
    expect(out).not.toMatch(/^\|\s*-+\s*\|/m);
  });

  it('does NOT trigger on a simple table (no rowspan/colspan) — flows through GFM', () => {
    const td = buildTurndown();
    const html =
      '<table><thead><tr><th>A</th><th>B</th></tr></thead>' +
      '<tbody><tr><td>1</td><td>2</td></tr></tbody></table>';
    const out = td.turndown(html);
    // GFM pipe-delimited output (matches the existing turndown.test.ts
    // assertion at lines 18-20).
    expect(out).toMatch(/\|\s*A\s*\|/);
    expect(out).toMatch(/\|\s*-+\s*\|/);
    expect(out).not.toContain('<table');
  });

  it('does NOT trigger on a table where all spans are "1" (HTML5 default)', () => {
    const td = buildTurndown();
    const html =
      '<table><thead><tr><th colspan="1">A</th><th colspan="1">B</th></tr></thead>' +
      '<tbody><tr><td colspan="1" rowspan="1">1</td><td>2</td></tr></tbody></table>';
    const out = td.turndown(html);
    expect(out).toMatch(/\|\s*A\s*\|/);
    expect(out).toMatch(/\|\s*-+\s*\|/);
    expect(out).not.toContain('<table');
  });
});

// ============================================================================
// Wikipedia fixture — full round-trip through Turndown directly (1)
// (NOT through Defuddle — that pipeline is exercised by snapshots.test.ts)
// ============================================================================
describe('wikipedia-tables-rowspan.html — full fixture round-trip', () => {
  it('emits raw <table> HTML for the rowspan/colspan-heavy fixture', () => {
    const td = buildTurndown();
    const html = load('wikipedia-tables-rowspan.html');
    const out = td.turndown(html);
    expect(out).toContain('<table');
    expect(out).toContain('</table>');
    expect(out).toContain('rowspan="2"');
    expect(out).toContain('rowspan="4"');
    expect(out).toContain('colspan="8"');
    // No GFM separator row anywhere in the output.
    expect(out).not.toMatch(/^\|\s*-+\s*\|\s*-+\s*\|/m);
  });
});

// ============================================================================
// Regression — the 4 existing GFM fixtures + wikipedia-tables.html still
// emit GFM pipes (belt-and-braces over snapshots.test.ts CONV-03 block) (5)
// ============================================================================
describe('GFM-fixture regression: simple tables still flow through GFM', () => {
  const cases = [
    'gfm-tables-multiline.html',
    'gfm-tables-nested.html',
    'gfm-tables-no-header.html',
    'gfm-tables-pipes-in-cells.html',
    'wikipedia-tables.html',
  ];
  for (const fixture of cases) {
    it(`${fixture} produces GFM pipes (NO raw <table> emission)`, () => {
      const td = buildTurndown();
      const html = load(fixture);
      const out = td.turndown(html);
      // GFM separator row OR at minimum pipe-delimited rows.
      expect(out).toMatch(/\|.*\|/);
      // The new rule MUST NOT over-trigger on these. Use line-start
      // anchors because the rule's emission is `\n\n<table…>\n\n` —
      // a literal opening tag at the start of a line. Plain
      // `not.toContain('<table')` would false-positive on inline
      // `<code>&lt;table&gt;</code>` prose (e.g. gfm-tables-nested.html
      // mentions "<table>" inside a <code> span which renders as
      // `<table>` backtick-quoted in the Markdown).
      expect(out).not.toMatch(/^<table[\s>]/m);
      expect(out).not.toMatch(/^<\/table>/m);
    });
  }
});
