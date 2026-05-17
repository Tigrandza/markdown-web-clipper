// src/lib/templates/triggers.ts
// RESEARCH.md §Verified trigger forms (lines 244-253) + §Code Examples
// (lines 1070-1083).
//
// Three forms:
//   1. prefix string: "https://chatgpt.com/share" — URL.startsWith() match
//   2. /regex/ slash-delimited: "/^https:\\/\\/.*$/" — RegExp.test() match
//   3. schema:@Type — schema.org @type matches Type
//
// T-TMPL-02 (DoS): /regex/ trigger length-capped at 200 chars; longer
// patterns silently skipped.

const REGEX_MAX_LEN = 200;

export function triggersMatch(
  triggers: string[],
  url: string,
  types: string[],
): boolean {
  for (const trig of triggers) {
    if (trig.startsWith('schema:@')) {
      const wanted = trig.slice('schema:@'.length);
      if (types.includes(wanted)) return true;
      continue;
    }
    if (trig.startsWith('/') && trig.endsWith('/') && trig.length > 1) {
      if (trig.length > REGEX_MAX_LEN) continue; // T-TMPL-02 ReDoS cap
      try {
        if (new RegExp(trig.slice(1, -1)).test(url)) return true;
      } catch {
        // invalid regex — fall through
      }
      continue;
    }
    if (url.startsWith(trig)) return true; // VERIFIED upstream prefix-match
  }
  return false;
}

/**
 * D-09 step 1 tiebreak: among matching user templates, the one with the
 * most-specific URL prefix wins. Score = literal-text length × 10 minus
 * wildcard count. Schema-type and regex triggers contribute 0 because
 * they aren't comparable on the prefix axis.
 *
 * NOTE: this scorer is intentionally distinct from the site-rule glob
 * scorer (src/lib/site-rules/match.ts in plan-02). Templates use
 * prefix-string triggers, not glob match-patterns; duplicating the
 * scorer keeps the templates module self-contained.
 */
export function triggerSpecificity(triggers: string[]): number {
  let max = 0;
  for (const t of triggers) {
    if (t.startsWith('schema:@')) continue;
    if (t.startsWith('/') && t.endsWith('/')) continue;
    const stars = (t.match(/\*/g) ?? []).length;
    const nonWild = t.replace(/\*/g, '').length;
    const score = nonWild * 10 - stars;
    if (score > max) max = score;
  }
  return max;
}
