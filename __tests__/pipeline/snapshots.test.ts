// __tests__/pipeline/snapshots.test.ts
//
// CONV-08 — CI ship-blocker. Wires every fixture in __tests__/fixtures/ through
// defuddle/node + buildTurndown and freezes the resulting Markdown via
// Vitest snapshots. Plus per-REQ structural assertions for CONV-01 (8 code
// dialects), CONV-03 (GFM tables), CONV-04 (math), and CONV-07 (short-content
// fallback wordCount < 200).
//
// API SHAPE — locked by Plan 02's Wave 0 probe:
//   __tests__/_probe/defuddle-node-shape.test.ts (RECORDED A2 RESULT)
//   defuddle/node export is an ASYNC FUNCTION, not a class.
//   Use:  const result = await Defuddle(document, url, opts);
//   Do NOT:  new Defuddle(document, opts).parse()
//
// CI policy:
//   - `pnpm vitest run __tests__/pipeline/snapshots.test.ts` (no -u) MUST pass.
//   - Snapshot regressions are intentionally a HARD FAIL.
//   - Updates must be deliberate: `pnpm vitest run __tests__/pipeline/snapshots.test.ts -u`
//     followed by a code review of the .snap diff.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import * as DefuddleNode from 'defuddle/node';
import { buildTurndown } from '../../src/lib/pipeline/turndown';
import { applyPreExtractionShims } from '../../src/lib/pipeline/dom-fixups';

// Resolve to __tests__/fixtures/ regardless of where vitest is invoked from.
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const fixtureDir = join(__dirname, '..', 'fixtures');

// defuddle/node ships a NAMED export `Defuddle` AND a default export — both
// resolve to the same async function per the probe. Pick the named export
// first; fall back to default for resilience.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DefuddleFn: (doc: Document, url: string, opts?: Record<string, unknown>) => Promise<any> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ((DefuddleNode as any).Defuddle ?? (DefuddleNode as any).default) as any;

function loadFixture(name: string): string {
  return readFileSync(join(fixtureDir, name), 'utf-8');
}

interface PipelineRun {
  markdown: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  result: any;
}

async function runPipeline(name: string, url: string): Promise<PipelineRun> {
  const html = loadFixture(name);
  const { document } = parseHTML(html);
  // Mirror the production path (`runDefuddle`): the pre-extraction shims run
  // BEFORE Defuddle. Without this the GitHub README fixture snapshots a bare
  // fence that the extension never produces (debug session
  // `github-code-fence-lang-lost`). Same as the site-rules harness.
  applyPreExtractionShims(document as unknown as Document);
  // === A2 PROBE OUTCOME (Plan 02): async-function shape, NOT class ===
  const result = await DefuddleFn(document as unknown as Document, url, {});
  const td = buildTurndown();
  // Defuddle returns cleaned HTML in result.content — pipe directly to Turndown.
  const markdown = td.turndown(result.content ?? '');
  return { markdown, result };
}

const FIXTURES = readdirSync(fixtureDir)
  .filter((f) => f.endsWith('.html'))
  .sort(); // stable ordering for stable snapshot file diffs

// ============================================================================
// CONV-08: snapshot suite — every fixture, frozen Markdown
// ============================================================================
describe('CONV-08: fixture snapshot suite (CI ship-blocker)', () => {
  for (const fixture of FIXTURES) {
    it(`converts ${fixture} to expected Markdown`, async () => {
      const { markdown } = await runPipeline(fixture, `https://example.com/${fixture}`);
      expect(markdown).toMatchSnapshot();
    });
  }

  it('covers >= 30 fixtures (CONV-08 CI gate)', () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(30);
  });
});

// ============================================================================
// CONV-01: code highlighter language detection — 8 dialects
// ============================================================================
describe('CONV-01: code highlighter language detection', () => {
  const cases: Array<[string, string]> = [
    ['github-code-prism.html', 'language tag from Prism class'],
    ['github-code-hljs.html', 'language tag from hljs class'],
    ['github-code-shiki.html', 'language tag from data-lang'],
    ['github-code-rouge.html', 'language tag from parent <pre> class'],
    ['github-code-pygments.html', 'language tag from parent <pre> class'],
    ['github-code-github.html', 'language tag from GitHub wrapper class / <pre lang>'],
    ['github-code-codemirror.html', 'language tag (or empty) from CodeMirror DOM'],
    ['github-code-plain.html', 'empty language tag for plain pre/code'],
  ];
  for (const [fixture, label] of cases) {
    it('emits a ``` fence for ' + label + ' (' + fixture + ')', async () => {
      const { markdown } = await runPipeline(fixture, `https://example.com/${fixture}`);
      // At minimum a fenced code block must be produced.
      expect(markdown).toMatch(/```/);
    });
  }
});

// ============================================================================
// CONV-07: short-content fallback signal
// ============================================================================
describe('CONV-07: short-content fallback signal', () => {
  it('short-content-fallback.html has wordCount < 200', async () => {
    const { result } = await runPipeline(
      'short-content-fallback.html',
      'https://example.com/short',
    );
    expect(typeof result.wordCount).toBe('number');
    expect(result.wordCount).toBeLessThan(200);
  });

  it('short-content fallback would trigger downstream signal (wordCount < 200)', async () => {
    const { result } = await runPipeline(
      'short-content-fallback.html',
      'https://example.com/short',
    );
    // Plan 06's offscreen.ts will compute fallbackTriggered = wordCount < 200.
    // We assert the predicate here so the contract is locked at the test layer.
    const fallbackTriggered = result.wordCount < 200;
    expect(fallbackTriggered).toBe(true);
  });
});

// ============================================================================
// CONV-04: math preservation — $ delimiters in output
// ============================================================================
describe('CONV-04: math preservation', () => {
  for (const fixture of [
    'mathjax-v2.html',
    'mathjax-v3.html',
    'katex.html',
    'mathml-native.html',
  ]) {
    it(`${fixture} produces $-delimited math`, async () => {
      const { markdown } = await runPipeline(fixture, `https://example.com/${fixture}`);
      expect(markdown).toMatch(/\$/);
    });
  }
});

// ============================================================================
// CONV-03: GFM tables — pipe-delimited rows
// ============================================================================
describe('CONV-03: GFM tables', () => {
  for (const fixture of [
    'gfm-tables-pipes-in-cells.html',
    'gfm-tables-multiline.html',
    'gfm-tables-no-header.html',
    'gfm-tables-nested.html',
  ]) {
    it(`${fixture} produces a pipe-delimited table`, async () => {
      const { markdown } = await runPipeline(fixture, `https://example.com/${fixture}`);
      expect(markdown).toMatch(/\|.*\|/);
    });
  }
});
