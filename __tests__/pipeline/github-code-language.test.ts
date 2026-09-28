// @vitest-environment happy-dom
//
// __tests__/pipeline/github-code-language.test.ts
//
// Debug session `github-code-fence-lang-lost` (2026-09-15) — regression gate
// for code-fence languages on GitHub README pages.
//
// The bug: every fence clipped from https://github.com/kepano/defuddle came
// out as a bare ``` while MarkSnip produced ```js / ```shell for the same page.
// GitHub puts the language on the WRAPPER, not on `<code>` (there is no `<code>`
// at all):
//
//   <div class="highlight highlight-source-js notranslate …"><pre>…</pre></div>
//
// Defuddle's own code-block standardizer runs before Turndown, replaces that
// wrapper with `<pre><code>`, and looks the language up with
// `/^highlight-(\w+)$/` — which cannot match `highlight-source-js` because `\w`
// excludes the hyphen. So the wrapper class is gone by the time
// `code-rule.ts` runs, and a Turndown-only fix cannot work. The fix is a
// pre-extraction shim (`restoreGitHubCodeLanguages`) that stamps `data-lang`,
// which Defuddle reads first and propagates onto the `<code>` it creates.
//
// Like gemini-code-language.test.ts, this drives the production `runDefuddle`
// (gate + shims) under happy-dom rather than the shim-less defuddle/node
// snapshot harness, so the shim's PROBE is under test too.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDefuddle } from '../../src/lib/pipeline/defuddle';
import { needsPreExtractionShims } from '../../src/lib/pipeline/dom-fixups';
import { buildTurndown } from '../../src/lib/pipeline/turndown';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(__dirname, '__fixtures__', 'github-readme-defuddle.html');
const README_URL = 'https://github.com/kepano/defuddle';

function loadFixture(): Document {
  const html = readFileSync(fixturePath, 'utf-8');
  // happy-dom, not linkedom: `runDefuddle`'s clone step needs
  // `document.implementation.createHTMLDocument`.
  document.documentElement.innerHTML = html
    .replace(/^[\s\S]*?<html[^>]*>/i, '')
    .replace(/<\/html>[\s\S]*$/i, '');
  return document as unknown as Document;
}

/** The production path: runDefuddle (gate + shims) → Turndown. */
function clip(): string {
  const result = runDefuddle(loadFixture(), README_URL);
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

describe('GitHub README code-fence languages survive the production pipeline', () => {
  it('fixture still has the live shape (non-vacuity guard)', () => {
    const doc = loadFixture();
    // Language on the wrapper only, no <code> child — the shape that broke.
    expect(doc.querySelectorAll('div.highlight[class*="highlight-source-"] > pre').length).toBeGreaterThan(0);
    expect(doc.querySelectorAll('pre > code').length).toBe(0);
    expect(doc.querySelectorAll('[class*="language-"]').length).toBe(0);
  });

  it('the gate fires on a GitHub README page', () => {
    expect(needsPreExtractionShims(loadFixture())).toBe(true);
  });

  it('emits ```js for a highlight-source-js block — the reported bug', () => {
    const markdown = clip();
    // Non-vacuity: an empty clip would trivially contain no bare fence.
    expect(markdown).toContain('new Defuddle(document)');
    expect(markdown).toContain('```js');
  });

  it('maps every GitHub linguist scope on the page', () => {
    const langs = fenceLanguages(clip());
    expect(langs).toHaveLength(18);
    expect(new Set(langs)).toEqual(new Set(['js', 'ts', 'shell', 'html', 'md']));
  });

  it('leaves no bare fence anywhere in the clip', () => {
    expect(fenceLanguages(clip())).not.toContain('');
  });
});
