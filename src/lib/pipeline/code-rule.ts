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
 * 5. fallback: empty fence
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
