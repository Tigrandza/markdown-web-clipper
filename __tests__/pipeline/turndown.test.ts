import { describe, it, expect } from 'vitest';
import TurndownService from '@joplin/turndown';
import { buildTurndown } from '../../src/lib/pipeline/turndown';

describe('buildTurndown factory', () => {
  it('returns a TurndownService instance', () => {
    const td = buildTurndown();
    expect(td).toBeInstanceOf(TurndownService);
  });

  it('converts GFM tables (CONV-03)', () => {
    const td = buildTurndown();
    const html =
      '<table><thead><tr><th>A</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>';
    const out = td.turndown(html);
    // GFM plugin pads cells to column width — match with regex tolerant of
    // intra-cell whitespace.
    expect(out).toMatch(/\|\s*A\s*\|/);
    expect(out).toMatch(/\|\s*-+\s*\|/);
    expect(out).toMatch(/\|\s*1\s*\|/);
  });

  it('converts <del> to ~~strikethrough~~ (CONV-06)', () => {
    const td = buildTurndown();
    const out = td.turndown('<del>old</del>');
    expect(out).toContain('~~old~~');
  });

  it('converts task list checked items to GFM `- [x]` (CONV-06)', () => {
    const td = buildTurndown();
    const out = td.turndown(
      '<ul><li><input type="checkbox" checked>done</li></ul>',
    );
    expect(out).toContain('- [x] done');
  });

  it('routes math through mathRule (inline)', () => {
    const td = buildTurndown();
    const html =
      '<math display="inline" data-latex="x"><annotation>x</annotation></math>';
    const out = td.turndown(html);
    expect(out).toContain('$x$');
  });

  it('routes code blocks through fencedCodeBlockRule', () => {
    const td = buildTurndown();
    const html = '<pre><code class="language-ts">x</code></pre>';
    const out = td.turndown(html).trim();
    expect(out).toBe('```ts\nx\n```');
  });

  it('handles inline <code> via Turndown default (CONV-06)', () => {
    const td = buildTurndown();
    const out = td.turndown('<p>say <code>hi</code></p>');
    expect(out).toContain('`hi`');
  });

  it('emits ATX headings', () => {
    const td = buildTurndown();
    const out = td.turndown('<h2>Title</h2>').trim();
    expect(out).toBe('## Title');
  });

  it('does NOT throw "this.isCodeBlock_ is not a function" — Pitfall 1 sentinel', () => {
    // If mainline turndown ever leaks into the dependency tree, the gfm
    // plugin's `isCodeBlock_()` call (a Joplin-fork-only helper) crashes
    // with TypeError. This test exercises the gfm code path through table
    // conversion to surface that crash if it ever returns.
    let caught: unknown = null;
    try {
      const td = buildTurndown();
      td.turndown(
        '<table><thead><tr><th>H</th></tr></thead><tbody><tr><td>v</td></tr></tbody></table>',
      );
    } catch (err) {
      caught = err;
    }
    if (caught instanceof TypeError) {
      expect(caught.message).not.toContain('isCodeBlock_');
    }
    // Either no throw (pass) or a non-TypeError (still a pass — we only guard
    // the specific Pitfall 1 signature).
    expect(caught === null || !(caught instanceof TypeError && /isCodeBlock_/.test(caught.message))).toBe(true);
  });
});

// ---- Phase 2 BuildOptions overload (Tests 13–16) ---------------------------
//
// buildTurndown() — bare overload — preserves the Phase 1 selection-mode call
// site (entrypoints/offscreen/main.ts line 52). The image rule is registered
// ONLY when opts is provided; otherwise Turndown's default img handling fires,
// producing `![alt](src)` from raw src attribute.

describe('buildTurndown(opts) — Phase 2 BuildOptions overload', () => {
  it('Test 13: bare buildTurndown() returns a TurndownService (Phase 1 back-compat)', () => {
    const td = buildTurndown();
    expect(td).toBeInstanceOf(TurndownService);
    // Phase 1 default: <img> emits ![alt](src) from raw src
    const out = td.turndown('<img alt="A" src="https://x/y.png">');
    expect(out).toContain('![A](https://x/y.png)');
  });

  it('Test 14: buildTurndown({imgMode:"skip", ...}) registers the image rule and emits empty for img', () => {
    const td = buildTurndown({
      imgMode: 'skip',
      imageMap: {},
      attachmentsRel: '',
    });
    const out = td.turndown('<img src="https://x/y.png">').trim();
    expect(out).toBe('');
  });

  it('Test 15: bare overload still emits ![alt](src) for img (selection-mode path unchanged)', () => {
    // Sentinel for entrypoints/offscreen/main.ts line 52: when offscreen runs
    // selection mode it calls bare buildTurndown() with no opts. Image rule
    // must NOT register; default Turndown img handling must produce a
    // reference-URL image.
    const td = buildTurndown();
    const out = td.turndown('<img alt="A" src="https://x/y.png">').trim();
    expect(out).toBe('![A](https://x/y.png)');
  });

  it('Test 16: full integration — base64 mode embeds the data URL', () => {
    const td = buildTurndown({
      imgMode: 'base64',
      imageMap: {
        'https://x/y.png': { base64: 'data:image/png;base64,iVBORw0KGgo=' },
      },
      attachmentsRel: 'attachments/Slug',
    });
    const out = td.turndown('<img src="https://x/y.png" alt="A">');
    expect(out).toContain('![A](data:image/png;base64,iVBORw0KGgo=)');
  });
});

describe('mid-line escape cleanup', () => {
  it('drops the meaningless `\\=` escape inside emphasis', () => {
    // Turndown escapes a leading `=` per TEXT NODE; inside <i> it never
    // starts a line, so the escape is noise.
    expect(buildTurndown().turndown('<p><i>=A1+A2</i></p>')).toBe('_=A1+A2_');
  });

  it('keeps the escape when the = really does start a line', () => {
    // Otherwise `===` would turn the previous line into a setext heading.
    expect(buildTurndown().turndown('<p>===</p>')).toBe('\\===');
  });
});
