# Fixture Inventory

**Plan:** 01-conversion-engine-mvp / 01-02
**Total fixtures:** 30 (CONV-08 ship-blocker target met)
**Last updated:** 2026-05-03

This file is the contract between the fixtures committed in
`__tests__/fixtures/` and the snapshot tests written by Plan 05. Each
fixture exists to exercise a specific code path inside the conversion
pipeline. Plan 05 reads this table to know which fixture to run against
which Turndown / Defuddle assertion.

## Source policy

All fixtures in this initial drop are **hand-crafted minimal HTML**.
Rationale: (1) the threat model treats fixtures as untrusted input; minimal
hand-built HTML reduces the attack surface from random sites; (2) every
fixture only needs to exercise one specific code path, so synthetic HTML is
sufficient and is faster to debug; (3) real-world captures can be added
incrementally as Plan 05 finds dialects that the synthetic fixtures don't
cover. The plan explicitly authorizes this approach: "FALL BACK to a
hand-crafted minimal HTML file — every fixture only needs to exercise the
specific code path."

If a fixture is later replaced with a real-world capture, update the
"Source" column to a URL.

## Inventory

| File | REQ IDs | Source | Purpose |
|------|---------|--------|---------|
| github-code-prism.html | CONV-01 | hand-crafted | Prism `language-*` class on `<code>` inside `<pre>` |
| github-code-hljs.html | CONV-01 | hand-crafted | highlight.js `hljs language-*` class detection |
| github-code-shiki.html | CONV-01 | hand-crafted | Shiki `data-lang="*"` attribute on `<pre>` (no language-* class) |
| github-code-rouge.html | CONV-01 | hand-crafted | Rouge `language-* highlighter-rouge` class on wrapper div |
| github-code-pygments.html | CONV-01 | hand-crafted | Pygments `data-language="*"` attribute on wrapper div |
| github-code-github.html | CONV-01 | hand-crafted (shape verified against live kepano/defuddle README, 2026-09-15) | GitHub README rendered code: language only on the `div.highlight.highlight-source-*` / `highlight-text-*` wrapper (no `<code>`), plus `<pre lang>`; Copy button must be excluded |
| github-code-codemirror.html | CONV-01 | hand-crafted | CodeMirror 6 `cm-line` divs (no `<pre>`); language via `data-language` on `cm-editor` |
| github-code-plain.html | CONV-01 | hand-crafted | Plain `<pre><code>` no language indicator (bare-fence fallback) |
| gfm-tables-pipes-in-cells.html | CONV-03 | hand-crafted | Cells contain literal `|`; must escape as `\|` |
| gfm-tables-multiline.html | CONV-03 | hand-crafted | Cells contain `<br>`; must emit literal `<br>` (not newline) |
| gfm-tables-no-header.html | CONV-03 | hand-crafted | Table without `<thead>`; converter must synthesize header row |
| gfm-tables-nested.html | CONV-03 | hand-crafted | Outer table contains nested table; inner must be flattened |
| mathjax-v2.html | CONV-04 | hand-crafted | MathJax v2 `script[type="math/tex"]` LaTeX source |
| mathjax-v3.html | CONV-04 | hand-crafted | MathJax v3 `<mjx-container>` with `mjx-assistive-mml` |
| katex.html | CONV-04 | hand-crafted | KaTeX `span.katex` with `katex-mathml > math > annotation[encoding="application/x-tex"]` |
| mathml-native.html | CONV-04 | hand-crafted | Bare `<math>` (no library); requires temml/mathml-to-latex conversion |
| footnotes.html | CONV-05 | hand-crafted | `sup > a[href^="#fn"]` body refs + `section[role="doc-endnotes"]` definitions |
| task-lists.html | CONV-06 | hand-crafted | GFM `<ul> > <li> > <input type="checkbox">` checked + unchecked |
| strikethrough.html | CONV-06 | hand-crafted | `<del>`, `<s>`, `<strike>` siblings (all → `~~text~~`) |
| inline-code.html | CONV-06 | hand-crafted | Inline `<code>` spans incl. backtick-containing content (adaptive fence) |
| wikipedia-article.html | CONV-08 | hand-crafted | Long-form (~1k+ word) Wikipedia-shaped article; hatnote, headings, references, prose |
| wikipedia-tables.html | CONV-03, CONV-08 | hand-crafted | Three wikitables in one article (sortable + plain) |
| arxiv-math.html | CONV-04, CONV-08 | hand-crafted | arXiv abstract page with inline + block math (KaTeX-rendered) |
| medium-article.html | CONV-08 | hand-crafted | Typical Medium-style article: byline, h1/h2, paragraphs, blockquote, ol, ul |
| blog-mixed-content.html | CONV-08 | hand-crafted | Mixed elements: ol, code block, image, blockquote, table, hr |
| headings-hierarchy.html | CONV-08 | hand-crafted | h1 through h6 hierarchy + re-entry to upper levels |
| lists-mixed.html | CONV-06, CONV-08 | hand-crafted | Deeply-nested ol/ul/task-list interleaving |
| links-images.html | CONV-08 | hand-crafted | External, relative, anchored, srcset, image-in-link, title-bearing |
| blockquotes.html | CONV-08 | hand-crafted | Single, multi-paragraph, deeply-nested, quote-with-list-and-code |
| short-content-fallback.html | CONV-07 | hand-crafted | Word count < 200 → triggers extraction-fallback signal in plan 06 |

## REQ-ID coverage summary

| REQ | Count | Required | Met? |
|-----|-------|----------|------|
| CONV-01 | 8 | ≥ 8 | yes |
| CONV-03 | 5 | ≥ 4 | yes |
| CONV-04 | 5 | ≥ 3 | yes |
| CONV-05 | 1 | ≥ 1 | yes |
| CONV-06 | 4 | ≥ 1 | yes |
| CONV-07 | 1 | ≥ 1 | yes |
| CONV-08 | 9 | the whole 30+ corpus | yes (30 total) |

## How Plan 05 should consume this

```typescript
// __tests__/pipeline/snapshots.test.ts (Plan 05)
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseHTML } from 'linkedom';
import { Defuddle } from 'defuddle/node';                  // A2 PROBE: async fn (verified 2026-05-03)

const FIXTURES_DIR = '__tests__/fixtures';
const fixtures = readdirSync(FIXTURES_DIR).filter((f) => f.endsWith('.html'));

describe.each(fixtures)('fixture %s', (filename) => {
  it('extracts and converts to stable Markdown', async () => {
    const html = readFileSync(join(FIXTURES_DIR, filename), 'utf-8');
    const { document } = parseHTML(html);
    const result = await Defuddle(document, `https://example.com/${filename}`, {});  // ASYNC FUNCTION shape
    // ... pipe through Turndown, snapshot, etc.
    expect(result.content).toMatchSnapshot();
  });
});
```

The `Defuddle(document, url, opts)` async-function signature is locked by
`__tests__/_probe/defuddle-node-shape.test.ts`. Do NOT call
`new Defuddle(...)` from the node entry point — it throws
`TypeError: not a constructor`.
