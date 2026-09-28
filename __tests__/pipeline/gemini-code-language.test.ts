// @vitest-environment happy-dom
//
// __tests__/pipeline/gemini-code-language.test.ts
//
// Debug session `gemini-code-lang-lost` (2026-09-05) — regression gate for the
// PRE-EXTRACTION SHIM GATE, not for the shims themselves.
//
// The bug: a Python block clipped from a logged-in gemini.google.com page came
// out with a bare ``` fence. The shim that fixes Gemini's markup
// (`restoreGeminiCodeLanguages`) was already present and already correct — the
// `gemini-share` snapshot has emitted ```python since it landed. What was wrong
// was its TRIGGER. `runDefuddle` ran the whole shim pass only when
//
//     hasGeminiShareConversation(doc) || hasChatGptMath(doc)
//
// and `hasGeminiShareConversation` is false by construction whenever
// `div.conversation-container` is present — i.e. on every app page. Two of the
// three shims had a probe; the code-language shim had none, so on an app page it
// never ran.
//
// WHY THIS FILE DRIVES `runDefuddle` DIRECTLY, unlike every neighbouring suite:
// the three existing harnesses (`__tests__/site-rules/snapshots.test.ts`,
// `__tests__/site-rules/aichat-rubric.test.ts`, `scripts/ai-chat-canary.ts`) all
// call `applyPreExtractionShims` UNCONDITIONALLY. They mirror the shim LIST but
// not the shim GATE, which is exactly why none of them could see this bug — and
// why a new fixture alone would not have caught it either. A test that
// re-implements the gate can only ever agree with itself. This one calls the
// production function, so the gate is genuinely under test.
//
// The old note in `__tests__/pipeline/defuddle.test.ts` — that `runDefuddle` is
// untestable because `defuddle/full` is "heavy ESM wired for browser execution"
// — no longer holds: under vitest 4 + happy-dom it imports and parses in well
// under a second. That file's `applySelectorPrePass`-only approach is still
// right for what it tests; this file needs the real entry point.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDefuddle } from '../../src/lib/pipeline/defuddle';
import {
  needsPreExtractionShims,
  restoreGeminiCodeLanguages,
} from '../../src/lib/pipeline/dom-fixups';
import { buildTurndown } from '../../src/lib/pipeline/turndown';
import { BUILTIN_SITE_RULES } from '../../src/lib/site-rules/builtin';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtureDir = join(__dirname, '..', 'site-rules', '__fixtures__');

/** Defuddle's GeminiExtractor dispatches on the URL — /app/ is the logged-in family. */
const APP_URL = 'https://gemini.google.com/app/moving-average';
const SHARE_URL = 'https://gemini.google.com/share/9744fd6c6a40';

const geminiRule = BUILTIN_SITE_RULES.find((r) => r.id === 'builtin:gemini');

function loadFixture(name: string): Document {
  const html = readFileSync(join(fixtureDir, `${name}.html`), 'utf-8');
  // happy-dom, not linkedom: `runDefuddle`'s clone step needs
  // `document.implementation.createHTMLDocument`, which linkedom does not ship.
  document.documentElement.innerHTML = html
    .replace(/^[\s\S]*?<html[^>]*>/i, '')
    .replace(/<\/html>[\s\S]*$/i, '');
  return document as unknown as Document;
}

/** The production path: runDefuddle (gate + shims + selector pre-pass) → Turndown. */
function clip(fixture: string, url: string): string {
  const doc = loadFixture(fixture);
  const result = runDefuddle(doc, url, {
    contentSelector: geminiRule?.contentSelector,
  });
  return buildTurndown().turndown(result.content);
}

/** Info strings of every fenced block, in order. '' means a bare fence. */
function fenceLanguages(markdown: string): string[] {
  return markdown
    .split('\n')
    .filter((line) => line.trimStart().startsWith('```'))
    .map((line) => line.trim().slice(3).trim())
    .filter((_, i) => i % 2 === 0); // openers only
}

describe('Gemini code-fence languages survive the production pipeline', () => {
  it('exists as a rule with a contentSelector (non-vacuity guard)', () => {
    // Without this, a renamed rule id would make `clip` silently skip the
    // selector pre-pass and the assertions below would test a different path.
    expect(geminiRule?.contentSelector).toBeTruthy();
  });

  it('tags the fence on an APP page — the reported bug', () => {
    const markdown = clip('gemini-code', APP_URL);
    // Non-vacuity: an empty clip would trivially contain no bare fence.
    expect(markdown).toContain('moving_average');
    expect(markdown).toContain('```python');
  });

  it('tags EVERY fence on an app page, not just the first', () => {
    // Boundary neighbour: `restoreGeminiCodeLanguages` loops over `code-block`
    // elements. A fix that tagged only `querySelector` (singular) would pass the
    // test above and fail here.
    const markdown = clip('gemini-code', APP_URL);
    expect(fenceLanguages(markdown)).toEqual(['python', 'bash']);
  });

  it('leaves no bare fence anywhere in an app-page clip', () => {
    const markdown = clip('gemini-code', APP_URL);
    expect(fenceLanguages(markdown)).not.toContain('');
  });

  it('still tags the fence on a SHARE page (no regression on the path that worked)', () => {
    const markdown = clip('gemini-share', SHARE_URL);
    expect(markdown).toContain('```python');
  });
});

describe('needsPreExtractionShims — one probe per shim', () => {
  function docFrom(html: string): Document {
    document.body.innerHTML = html;
    return document as unknown as Document;
  }

  it('fires on the Gemini APP shape, where the share probe cannot', () => {
    // The exact shape that broke: `div.conversation-container` PRESENT (so
    // `hasGeminiShareConversation` is false) and a `<code-block>` needing the
    // language shim.
    const doc = docFrom(`
      <div class="conversation-container">
        <code-block>
          <div class="code-block-decoration"><span>Python</span></div>
          <pre><code class="code-container formatted">print(1)</code></pre>
        </code-block>
      </div>
    `);
    expect(needsPreExtractionShims(doc)).toBe(true);
  });

  it('fires on the Gemini SHARE shape', () => {
    const doc = docFrom(
      '<share-turn-viewer><user-query></user-query></share-turn-viewer>',
    );
    expect(needsPreExtractionShims(doc)).toBe(true);
  });

  it('fires on ChatGPT KaTeX-without-annotation math', () => {
    const doc = docFrom('<span data-math-source="x^2"></span>');
    expect(needsPreExtractionShims(doc)).toBe(true);
  });

  it('stays false on an ordinary page — the clone must not be paid for', () => {
    const doc = docFrom(
      '<article><p>Nothing to shim.</p><pre><code class="language-go">x := 1</code></pre></article>',
    );
    expect(needsPreExtractionShims(doc)).toBe(false);
  });

  it('covers every shim `applyPreExtractionShims` runs (drift guard)', () => {
    // The root cause was a gate that covered 2 of 3 shims. Assert the count
    // directly: adding a fourth shim without a fourth probe fails HERE, with a
    // message that says why, instead of silently never running in production.
    const shimSource = readFileSync(
      join(__dirname, '..', '..', 'src', 'lib', 'pipeline', 'dom-fixups.ts'),
      'utf-8',
    );
    const body = shimSource.slice(
      shimSource.indexOf('export function applyPreExtractionShims'),
    );
    const shimCalls = (body.match(/^ {2}[a-zA-Z]+\(root\);$/gm) ?? []).length;
    const gate = shimSource.slice(
      shimSource.indexOf('export function needsPreExtractionShims'),
      shimSource.indexOf('export function applyPreExtractionShims'),
    );
    const probes = (gate.match(/has[A-Za-z]+\(root\)/g) ?? []).length;
    expect(shimCalls, 'shim call parsing broke — fix this guard').toBeGreaterThan(0);
    expect(
      probes,
      'every shim in applyPreExtractionShims needs a probe in needsPreExtractionShims',
    ).toBe(shimCalls);
  });
});

describe('restoreGeminiCodeLanguages — shim behaviour at the boundaries', () => {
  function block(inner: string): Element {
    document.body.innerHTML = `<div>${inner}</div>`;
    return document.body.firstElementChild as unknown as Element;
  }

  it('never overwrites a language Gemini already supplied', () => {
    const root = block(`
      <code-block>
        <div class="code-block-decoration"><span>Python</span></div>
        <pre><code class="language-rust">fn main() {}</code></pre>
      </code-block>
    `);
    expect(restoreGeminiCodeLanguages(root)).toBe(0);
    expect(root.querySelector('code')?.getAttribute('data-language')).toBeNull();
  });

  it('is a no-op on a block with no header label — no empty attribute', () => {
    const root = block(
      '<code-block><pre><code class="code-container">x</code></pre></code-block>',
    );
    expect(restoreGeminiCodeLanguages(root)).toBe(0);
    expect(root.querySelector('code')?.hasAttribute('data-language')).toBe(false);
  });

  it('ignores the header button chrome — the HYDRATED live shape', () => {
    // The `gemini-share` fixture is a logged-out fetch of the SERVER html, so
    // its `<mat-icon>` elements are empty. In the live app those are Angular
    // Material LIGATURE icons (`fonticon` + `data-mat-icon-type="font"`) and
    // render their name as text, with no whitespace before the label — so the
    // header reads `Pythonarrow_circle_downcontent_copy` as ONE token. Reading
    // the header's whole textContent would tag the fence
    // ```pythonarrowcircledowncontentcopy.
    const root = block(`
      <code-block>
        <div class="code-block-decoration header-formatted"><span>Python</span><div class="buttons"><gem-icon-button><button aria-label="Download code"><mat-icon fonticon="arrow_circle_down" data-mat-icon-type="font">arrow_circle_down</mat-icon></button></gem-icon-button><gem-icon-button><button aria-label="Copy code"><mat-icon fonticon="content_copy" data-mat-icon-type="font">content_copy</mat-icon></button></gem-icon-button></div></div>
        <pre><code class="code-container">x</code></pre>
      </code-block>
    `);
    expect(restoreGeminiCodeLanguages(root)).toBe(1);
    expect(root.querySelector('code')?.getAttribute('data-language')).toBe('python');
  });

  it('reads a bare text label with no wrapping span', () => {
    // Boundary neighbour: nothing guarantees Gemini keeps the `<span>`.
    const root = block(`
      <code-block>
        <div class="code-block-decoration">Python<div class="buttons"><mat-icon>content_copy</mat-icon></div></div>
        <pre><code class="code-container">x</code></pre>
      </code-block>
    `);
    expect(restoreGeminiCodeLanguages(root)).toBe(1);
    expect(root.querySelector('code')?.getAttribute('data-language')).toBe('python');
  });

  it('does not mistake button chrome for a label when the header has no language', () => {
    // If Gemini ever drops the label, a bare fence is the correct outcome —
    // ```contentcopy is not.
    const root = block(`
      <code-block>
        <div class="code-block-decoration"><div class="buttons"><mat-icon>content_copy</mat-icon></div></div>
        <pre><code class="code-container">x</code></pre>
      </code-block>
    `);
    expect(restoreGeminiCodeLanguages(root)).toBe(0);
    expect(root.querySelector('code')?.hasAttribute('data-language')).toBe(false);
  });

  it('is idempotent — a second pass changes nothing', () => {
    const root = block(`
      <code-block>
        <div class="code-block-decoration"><span>Bash</span></div>
        <pre><code class="code-container">ls</code></pre>
      </code-block>
    `);
    expect(restoreGeminiCodeLanguages(root)).toBe(1);
    expect(restoreGeminiCodeLanguages(root)).toBe(0);
    expect(root.querySelector('code')?.getAttribute('data-language')).toBe('bash');
  });
});
