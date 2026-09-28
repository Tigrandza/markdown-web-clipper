import { describe, it, expect } from 'vitest';
import TurndownService from '@joplin/turndown';
import {
  fencedCodeBlockRule,
  extractLangFromClass,
  githubHighlightLanguage,
} from '../../src/lib/pipeline/code-rule';

/**
 * Construct a fresh TurndownService instance with codeBlockStyle: 'fenced'
 * and ONLY the fenced-code-block rule attached. Keeps these unit tests
 * independent of the buildTurndown() factory wiring (Task 2).
 */
function tdWithCode(): TurndownService {
  const td = new TurndownService({ codeBlockStyle: 'fenced' });
  td.addRule('fencedCodeBlock', fencedCodeBlockRule);
  return td;
}

describe('fencedCodeBlockRule', () => {
  it('detects Prism language-* class on <code>', () => {
    const td = tdWithCode();
    const html = '<pre><code class="language-typescript">const x=1;</code></pre>';
    const out = td.turndown(html).trim();
    expect(out).toBe('```typescript\nconst x=1;\n```');
  });

  it('detects data-lang attribute (Shiki style)', () => {
    const td = tdWithCode();
    const html = '<pre><code data-lang="rust">fn x()</code></pre>';
    const out = td.turndown(html).trim();
    expect(out).toBe('```rust\nfn x()\n```');
  });

  it('detects data-language attribute', () => {
    const td = tdWithCode();
    const html = '<pre><code data-language="python">print(1)</code></pre>';
    const out = td.turndown(html).trim();
    expect(out).toBe('```python\nprint(1)\n```');
  });

  it('falls back to parent <pre> class for language-* (CSS-on-pre style)', () => {
    const td = tdWithCode();
    const html = '<pre class="highlight language-go"><code>x := 1</code></pre>';
    const out = td.turndown(html).trim();
    expect(out).toBe('```go\nx := 1\n```');
  });

  it('detects hljs-* class on <code>', () => {
    const td = tdWithCode();
    const html = '<pre><code class="hljs language-java">x</code></pre>';
    const out = td.turndown(html).trim();
    // language-java wins over hljs because the regex is greedy across
    // multiple class tokens, but either yields a valid Java fence.
    expect(out).toBe('```java\nx\n```');
  });

  it('emits empty-lang fence for plain <pre><code>', () => {
    const td = tdWithCode();
    const html = '<pre><code>plain text</code></pre>';
    const out = td.turndown(html).trim();
    expect(out).toBe('```\nplain text\n```');
  });

  it('preserves whitespace exactly (CONV-01: no reflow)', () => {
    const td = tdWithCode();
    const html = '<pre><code class="language-py">def f():\n    x  =  1\n    y\n\n    return x</code></pre>';
    const out = td.turndown(html).trim();
    expect(out).toBe('```py\ndef f():\n    x  =  1\n    y\n\n    return x\n```');
  });

  it('does NOT match inline <code> outside <pre>', () => {
    const td = tdWithCode();
    const html = '<p>say <code>hi</code></p>';
    const out = td.turndown(html);
    // inline code falls through to Turndown's default: backticks
    expect(out).toContain('`hi`');
    // and importantly: no triple-fence emitted
    expect(out).not.toContain('```');
  });
});

describe('extractLangFromClass', () => {
  it('extracts typescript from language-typescript', () => {
    expect(extractLangFromClass('language-typescript')).toBe('typescript');
  });

  it('extracts py from lang-py', () => {
    expect(extractLangFromClass('lang-py')).toBe('py');
  });

  it('extracts bash from hljs hljs-bash', () => {
    expect(extractLangFromClass('hljs hljs-bash')).toBe('bash');
  });

  it('returns empty string for class with no language hint', () => {
    expect(extractLangFromClass('no-lang-here')).toBe('');
  });

  it('extracts c++ from language-c++ (special chars allowed)', () => {
    expect(extractLangFromClass('language-c++')).toBe('c++');
  });
});

// GitHub README markup — debug session `github-code-fence-lang-lost`
// (2026-09-15). On the production path Defuddle strips the wrapper before this
// rule runs (see restoreGitHubCodeLanguages); these cover raw input.
describe('fencedCodeBlockRule — GitHub README markup', () => {
  it('reads <pre lang="…">', () => {
    const out = tdWithCode().turndown('<pre lang="js"><code>let a</code></pre>').trim();
    expect(out).toBe('```js\nlet a\n```');
  });

  it('reads data-lang on <pre>', () => {
    const out = tdWithCode().turndown('<pre data-lang="shell"><code>ls</code></pre>').trim();
    expect(out).toBe('```shell\nls\n```');
  });

  it('reads highlight-source-<lang> from an ancestor div.highlight', () => {
    const html =
      '<div class="highlight highlight-source-ts notranslate position-relative overflow-auto">' +
      '<pre><code>const a: number = 1;</code></pre></div>';
    expect(tdWithCode().turndown(html).trim()).toBe('```ts\nconst a: number = 1;\n```');
  });

  it('maps highlight-text-html-basic to html', () => {
    const html = '<div class="highlight highlight-text-html-basic"><pre><code>&lt;p&gt;</code></pre></div>';
    expect(tdWithCode().turndown(html).trim()).toBe('```html\n<p>\n```');
  });

  it('prefers a language-* class on <code> over the wrapper', () => {
    const html = '<div class="highlight highlight-source-js"><pre><code class="language-typescript">x</code></pre></div>';
    expect(tdWithCode().turndown(html).trim()).toBe('```typescript\nx\n```');
  });
});

describe('githubHighlightLanguage', () => {
  it.each([
    ['highlight highlight-source-js notranslate', 'js'],
    ['highlight highlight-source-ts', 'ts'],
    ['highlight highlight-source-shell', 'shell'],
    ['highlight highlight-text-html-basic', 'html'],
    ['highlight highlight-text-md', 'md'],
    ['highlight highlight-source-python', 'python'],
    ['highlight highlight-source-c++', 'c++'],
    ['highlight-source-C', 'c'],
  ])('%s → %s', (className, expected) => {
    expect(githubHighlightLanguage(className)).toBe(expected);
  });

  it('returns empty for a plain .highlight or unrelated classes', () => {
    expect(githubHighlightLanguage('highlight')).toBe('');
    expect(githubHighlightLanguage('highlight-source')).toBe('');
    expect(githubHighlightLanguage('no-highlight-source-js')).toBe('');
    expect(githubHighlightLanguage('')).toBe('');
  });
});
