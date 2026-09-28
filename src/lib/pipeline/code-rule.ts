import type { TurndownRule } from './types';

/**
 * Custom fenced code-block rule that overrides Joplin's built-in fencedCodeBlock.
 *
 * Filters on <pre> (not <code>) because:
 * 1. Joplin's default fencedCodeBlock rule fires on <pre> whenever firstChild
 *    is <code>; if our rule fires only on <code>, the parent <pre> still gets
 *    double-fenced by the default rule.
 * 2. Filtering on <pre> means addRule's unshift places us BEFORE the default
 *    in the rule array, so we win the rule selector.
 * 3. Inline `<code>` (without a `<pre>` parent) falls through to Turndown's
 *    default backtick handling — exactly what CONV-06 specifies.
 *
 * Language detection (CONV-01, 8 dialects) reads, in order:
 * 1. data-lang   (Shiki, custom)
 * 2. data-language (Pygments, custom)
 * 3. <code> class — language-*, lang-*, hljs-*
 * 4. <pre>  class — same patterns (CSS-on-pre style)
 * 5. <pre>  data-lang / data-language / lang="…" (GitHub `<pre lang="js">`)
 * 6. nearest `div.highlight` ancestor — GitHub's `highlight-source-<lang>` /
 *    `highlight-text-<lang>` linguist scopes (see `githubHighlightLanguage`)
 * 7. fallback: empty fence
 *
 * Steps 5–6 only matter when the wrapper reaches Turndown at all. On the
 * production path Defuddle replaces GitHub's wrapper with a bare
 * `<pre><code>` BEFORE this rule runs, so the language has to be rescued
 * earlier by `restoreGitHubCodeLanguages` (dom-fixups.ts), which stamps
 * `data-lang` — step 1 here. Steps 5–6 cover raw / non-Defuddle input.
 */
export const fencedCodeBlockRule: TurndownRule = {
  filter(node) {
    return node.nodeName === 'PRE' && node.firstChild?.nodeName === 'CODE';
  },
  replacement(_content, node) {
    const pre = node as Element;
    const code = pre.firstElementChild as Element;
    const lang =
      code.getAttribute('data-lang') ||
      code.getAttribute('data-language') ||
      extractLangFromClass(code.className) ||
      extractLangFromClass(pre.className) ||
      pre.getAttribute('data-lang') ||
      pre.getAttribute('data-language') ||
      pre.getAttribute('lang') ||
      githubHighlightLanguage(closestHighlightWrapper(pre)?.className ?? '') ||
      '';
    // CONV-01: textContent preserves exact whitespace — no reflow
    const text = code.textContent ?? '';
    return `\n\n\`\`\`${lang}\n${text}\n\`\`\`\n\n`;
  },
};

/**
 * Extract a language token from a className string.
 *
 * Matches `(language|lang|hljs)-<token>` where the prefix is anchored at the
 * start of the className OR preceded by whitespace. The anchor prevents false
 * matches inside compound class names like "no-lang-here" (where 'lang-here'
 * is a substring but not a real prefix).
 */
export function extractLangFromClass(className: string): string {
  const match = className.match(/(?:^|\s)(?:language|lang|hljs)-([a-z0-9+#.-]+)/i);
  return match?.[1] ?? '';
}

/**
 * The nearest ancestor that looks like GitHub's code wrapper
 * (`div.highlight.highlight-source-js …`). Walks `parentElement` by hand:
 * Turndown's Node-side DOM does not guarantee `closest()`.
 */
function closestHighlightWrapper(pre: Element): Element | null {
  let el: Element | null = pre.parentElement;
  while (el) {
    if (/(?:^|\s)highlight-(?:source|text)-/.test(el.className ?? '')) return el;
    el = el.parentElement;
  }
  return null;
}

/**
 * GitHub linguist scopes (`highlight-source-js`, `highlight-text-html-basic`)
 * carry the language on the README's WRAPPER div, never on `<pre>`/`<code>`
 * (as of 2026-09 there is no `<code>` at all; see
 * `__tests__/pipeline/__fixtures__/github-readme-defuddle.html`).
 *
 * The class is `highlight-<scope>` with the TextMate scope's dots turned into
 * hyphens: `source.js` → `source-js`, `text.html.basic` → `text-html-basic`.
 * Drop the `source-` / `text-` prefix and pass the remainder through; the few
 * scopes whose remainder is not the fence name people expect are aliased
 * explicitly. Unknown scopes pass through unchanged (`source-python` →
 * `python`, `text-md` → `md`) rather than being dropped — a wrong-looking hint
 * is recoverable, a bare fence is not.
 *
 * Returns '' when the class list carries no such scope.
 */
export function githubHighlightLanguage(className: string): string {
  const match = className.match(/(?:^|\s)highlight-(?:source|text)-([a-z0-9+#.-]+)(?=\s|$)/i);
  if (!match?.[1]) return '';
  const scope = match[1].toLowerCase();
  return GITHUB_SCOPE_ALIASES[scope] ?? scope;
}

/** Linguist scope remainders whose fence name differs from the scope itself. */
const GITHUB_SCOPE_ALIASES: Record<string, string> = {
  'html-basic': 'html',
};
