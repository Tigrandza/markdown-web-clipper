// scripts/placeholder-shield.ts
//
// quick-260809-obp — DeepL placeholder shield, extracted from
// `translate-locale.ts` so it can be unit-tested.
//
// The extraction is required, not cosmetic: `translate-locale.ts` calls
// `process.exit` at module top level (missing-key check, CLI arg validation),
// so importing it from a vitest worker would kill the worker. This module is
// deliberately side-effect free.
//
// ── What is being shielded ───────────────────────────────────────────────────
//
// Chrome i18n messages carry placeholders in two forms:
//
//   numeric  `$1`, `$2`      — the direct substitution index
//   named    `$COUNT$`       — a name resolved through the entry's sibling
//                              `placeholders` map (`count.content = "$1"`)
//
// …and a literal dollar glyph is written as a DOUBLED dollar (`$$9`), which is
// how the pricing keys hardened in quick-260809-h6j render a real "$".
//
// Not every `$N` in a message is a placeholder, so the caller only applies this
// shield to entries that actually declare a `placeholders` field — that field is
// the authoritative signal in messages.json that the glyphs are markers. Shielded
// text is sent to DeepL with `tag_handling: 'xml'` + `ignore_tags: ['x']`, so the
// `<x/>` void elements pass through the engine untouched and are restored after.
//
// ── Why the named form had to be added ───────────────────────────────────────
//
// `review_banner_body` is the only key in the catalog using the named form. It
// HAS a `placeholders` field, so it was already routed into the xml batch — but
// the numeric-only pattern shielded nothing inside it, handing DeepL the bare
// English word "COUNT" mid-sentence. An uppercase English word inside a sentence
// is exactly what a translation engine rewrites; if it does, Chrome finds no
// matching placeholder name and the live clip count never renders. Repairing
// that after the fact means re-positioning a token inside a Vietnamese, Korean or
// Turkish sentence nobody on the team can verify — so it is prevented here.

/**
 * Named Chrome i18n placeholder: a name wrapped in dollar signs.
 *
 * The name class excludes whitespace and punctuation, which is what keeps a
 * doubled-dollar price pair like `"Pro $$9 / Team $$19"` from being misread as
 * one giant named placeholder spanning the two amounts.
 */
const NAMED_PLACEHOLDER = /\$([A-Za-z0-9_@]+)\$/g;

/** Legacy numeric Chrome i18n placeholder: `$1`, `$2`, … */
const NUMERIC_PLACEHOLDER = /\$(\d+)/g;

/**
 * Restoration patterns. Both stay lenient about how DeepL may re-emit the tag:
 * an extra space before the slash, either quote style, and a separate closing
 * tag all restore correctly.
 */
const NAMED_TAG = /<x\s+id\s*=\s*["']n_([A-Za-z0-9_@]+)["']\s*\/?>(?:<\/x>)?/g;
const NUMERIC_TAG = /<x\s+id\s*=\s*["'](\d+)["']\s*\/?>(?:<\/x>)?/g;

/**
 * Replace every Chrome i18n placeholder with an `<x/>` void element DeepL is
 * told to ignore.
 *
 * The named pass runs BEFORE the numeric pass so the word inside the dollar
 * signs can never be re-read as a numeric marker, and named ids carry an `n_`
 * prefix so {@link unshieldPlaceholders} knows which form to restore. The named
 * pass leaves no dollar sign behind, so the numeric pass cannot touch what it
 * produced.
 */
export function shieldPlaceholders(message: string): string {
  return message
    .replace(NAMED_PLACEHOLDER, '<x id="n_$1"/>')
    .replace(NUMERIC_PLACEHOLDER, '<x id="$1"/>');
}

/**
 * Inverse of {@link shieldPlaceholders} — restores the original placeholder
 * syntax from the tags DeepL echoed back.
 *
 * In a JS replacement string `$$` emits one literal dollar, so `'$$$1$$'` is
 * `$` + capture + `$` (named), and `'$$$1'` is `$` + capture (numeric).
 */
export function unshieldPlaceholders(translated: string): string {
  return translated.replace(NAMED_TAG, '$$$1$$').replace(NUMERIC_TAG, '$$$1');
}

// ── Example substitution — why the tag shield alone is not enough ────────────
//
// The tag shield guarantees the token SURVIVES, but it cannot make the token
// MEAN anything to the engine. `<x id="n_COUNT"/>` is an opaque inline element,
// so DeepL has to guess the part of speech from position alone — and next to the
// word "pages" it guesses proper noun. The first obp fan-out produced, in 12 of
// 15 locales, sentences that read "You've saved pages from the site 12":
//
//   fr     des pages du SITE   <x/>      ru   страницы с САЙТА  <x/>
//   pt_BR  páginas do SITE     <x/>      pl   strony z SERWISU  <x/>
//   tr     <x/> ADRESINDEKI sayfaları
//
// The placeholder rendered fine; the grammar around it was wrong. Only ja, ko
// and zh_CN read it as a quantity.
//
// The fix is to hand DeepL the numeral the metadata already carries
// (`placeholders.count.example = "12"`), translate "You've clipped 12 pages…" as
// ordinary prose, then put the token back. The engine then gets the number
// agreement, classifier and case right on its own — which is the part no one on
// the team could verify by hand across 15 languages.
//
// Both directions refuse to guess: if the substitution is not provably
// reversible, they return `null` and the caller falls back to the tag shield.

/** A reversible example substitution: `token` currently rendered as `example`. */
export interface ExampleSubstitution {
  token: string;
  example: string;
}

export interface PlaceholderMeta {
  content: string;
  example?: string;
}

/**
 * Swap each named placeholder for the example value declared in the entry's
 * `placeholders` metadata, so the engine sees a real numeral in context.
 *
 * Returns `null` — meaning "use the tag shield instead" — unless every named
 * placeholder is provably reversible:
 *
 *  - it declares a non-empty `example`;
 *  - that example does not already occur in the surrounding prose, so the
 *    back-swap cannot bind to the wrong occurrence;
 *  - examples are distinct from one another;
 *  - no other placeholder marker survives the swap, so the result is safe to
 *    send as plain text with no tag handling.
 *
 * Chrome resolves placeholder names case-insensitively (`$COUNT$` binds to the
 * `count` entry), so the metadata lookup is lowercased.
 */
export function substituteNamedExamples(
  message: string,
  placeholders?: Record<string, PlaceholderMeta>,
): { text: string; restore: ExampleSubstitution[] } | null {
  if (!placeholders) return null;

  const names = [...message.matchAll(NAMED_PLACEHOLDER)].map(m => m[1]);
  if (names.length === 0) return null;

  const restore: ExampleSubstitution[] = [];
  const seen = new Set<string>();
  // Prose with every named marker stripped — the surface the back-swap must not collide with.
  const prose = message.replace(NAMED_PLACEHOLDER, '');

  for (const name of names) {
    const meta = placeholders[name.toLowerCase()] ?? placeholders[name];
    const example = meta?.example?.trim();
    if (!example) return null;
    if (prose.includes(example)) return null;
    if (seen.has(example)) return null;
    seen.add(example);
    restore.push({ token: `$${name}$`, example });
  }

  let text = message;
  for (const { token, example } of restore) text = text.split(token).join(example);

  // Any surviving marker means this still needs the xml path.
  if (NAMED_PLACEHOLDER.test(text) || NUMERIC_PLACEHOLDER.test(text)) {
    NAMED_PLACEHOLDER.lastIndex = 0;
    NUMERIC_PLACEHOLDER.lastIndex = 0;
    return null;
  }
  NAMED_PLACEHOLDER.lastIndex = 0;
  NUMERIC_PLACEHOLDER.lastIndex = 0;

  return { text, restore };
}

/**
 * Inverse of {@link substituteNamedExamples} — put the placeholder tokens back
 * into the translated prose.
 *
 * Returns `null` if any example does not appear exactly once in the result. That
 * is the fail-loud case: a locale that spelled the numeral out or reformatted its
 * digits must be caught here rather than shipped as a broken literal.
 */
export function restoreNamedExamples(
  translated: string,
  restore: ExampleSubstitution[],
): string | null {
  let text = translated;
  for (const { token, example } of restore) {
    const parts = text.split(example);
    if (parts.length !== 2) return null;
    text = parts.join(token);
  }
  return text;
}
