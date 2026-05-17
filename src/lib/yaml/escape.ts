// src/lib/yaml/escape.ts
// Internal helpers shared by serialize.ts. Exported for direct testing.
//
// Pattern source: 02-RESEARCH.md Pattern 7 (line 839) — the NEEDS_QUOTE_RE
// regex is the canonical Phase 2 quoting heuristic for the 7-key Article doc.
// It deliberately over-quotes (e.g. ISO dates with hyphens become `"2026-05-04"`)
// to keep the parser side trivially round-trippable; YAML 1.2 still accepts
// the quoted form.

/**
 * Triggers double-quoting in serializeYaml when ANY of:
 *   - char class: `:`, whitespace, `{}` `[]`, `,`, `&`, `*`, `#`, `?`,
 *     `|`, `<>`, `=`, `!`, `%`, `@`, backslash, hyphen, `"` (BL-05)
 *   - leading digit
 *   - case-insensitive YAML reserved word: true / false / null / yes / no /
 *     on / off
 *
 * Mitigates T-YAML-02 (injection via title/description containing YAML-special
 * chars or keywords).
 *
 * BL-05 / 02-REVIEW.md: `"` is in the char class so a value like
 * `'"foo"'` (literal double-quotes around foo) gets re-quoted to
 * `"\"foo\""`. Without this, the serializer emitted `key: "foo"` which the
 * parser then stripped back to `foo`, silently dropping the outer quotes.
 */
export const NEEDS_QUOTE_RE =
  /[:\s\{\}\[\],&*#?|<>=!%@\\\-"]|^[0-9]|^(true|false|null|yes|no|on|off)$/i;

/** Escape inner `"` chars by prefixing with a backslash (YAML double-quoted form). */
export function escapeDoubleQuotes(s: string): string {
  return s.replace(/"/g, '\\"');
}

/**
 * Wrap a scalar in YAML quotes only when the value would otherwise be ambiguous,
 * matching D-16 (empty string renders as `''`) and the NEEDS_QUOTE_RE heuristic.
 *
 *   ''         -> "''"               (single-quoted empty per D-16)
 *   'Foo: Bar' -> '"Foo: Bar"'       (colon → quote)
 *   '2026'     -> '"2026"'           (leading digit → quote)
 *   'yes'      -> '"yes"'            (YAML keyword → quote)
 *   'plain'    -> 'plain'            (no quoting needed)
 */
export function quoteIfNeeded(s: string): string {
  if (s === '') return "''";
  if (NEEDS_QUOTE_RE.test(s)) return `"${escapeDoubleQuotes(s)}"`;
  return s;
}
