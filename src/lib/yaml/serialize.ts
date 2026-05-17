// src/lib/yaml/serialize.ts
// Hand-rolled YAML serializer for the Phase 2 default Article frontmatter
// (TMPL-03). Scope is intentionally minimal:
//   - 7 default keys (D-16): title / source / author / published / created /
//     description / tags
//   - text scalars (quoted-or-bare via NEEDS_QUOTE_RE)
//   - inline arrays (D-20 — `tags: [a, b]`)
//   - literal block scalars (D-22 — multi-line description renders as `key: |`
//     with 2-space-indented continuation lines)
//   - bare numbers, booleans, and `null`
//
// NOT supported (deferred to Phase 3 template engine): block sequences,
// nested mappings, multi-document streams, comments, anchors, aliases, tags.
//
// Reference: 02-RESEARCH.md Pattern 7 (lines 826-873).

import { quoteIfNeeded } from './escape';

export type YamlValue = string | number | boolean | string[] | null;
export type YamlDoc = Record<string, YamlValue>;

function emitValue(key: string, value: YamlValue, lines: string[]): void {
  if (value === null) {
    lines.push(`${key}: null`);
    return;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    lines.push(`${key}: ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    // D-20: tags as inline array `tags: [a, b]`. Each item runs through
    // quoteIfNeeded so items containing whitespace/colons/keywords get quoted
    // individually (round-trips through the inline-array parser branch).
    if (value.length === 0) {
      lines.push(`${key}: []`);
      return;
    }
    const items = value.map(quoteIfNeeded).join(', ');
    lines.push(`${key}: [${items}]`);
    return;
  }
  // string scalar
  if (value.includes('\n')) {
    // D-22: multi-line description → literal block scalar. 2-space indent per
    // YAML 1.2 § 8.1.2; the parser strips the indent on round-trip.
    //
    // W-09 / 02-REVIEW.md — the report flagged "boundary newlines lost"
    // but empirically the round-trip is correct: this loop emits `'  '`
    // (literally 2 spaces) for each empty line segment from the
    // value.split('\n') call, and the parser sees those as indented
    // (`startsWith('  ')` is true), pushes `''` to blockLines, and the
    // join with `\n` reproduces the original. Fixture-tested in
    // __tests__/yaml/parse.test.ts §W-09. DO NOT "optimize" this loop
    // to skip empty segments — that's what would actually drop the
    // boundary newlines.
    lines.push(`${key}: |`);
    for (const ln of value.split('\n')) lines.push(`  ${ln}`);
    return;
  }
  lines.push(`${key}: ${quoteIfNeeded(value)}`);
}

/**
 * Emit a YAML 1.2 frontmatter string with `---` open/close fences. Pure
 * function — no I/O, no chrome APIs, usable from popup AND offscreen contexts.
 *
 * Output shape (always):
 *   ---\n
 *   key: value\n     (one line per key, in Object.entries order)
 *   ...
 *   ---\n            (trailing newline)
 */
export function serializeYaml(doc: YamlDoc): string {
  const lines: string[] = ['---'];
  for (const [k, v] of Object.entries(doc)) emitValue(k, v, lines);
  lines.push('---', '');
  return lines.join('\n');
}
