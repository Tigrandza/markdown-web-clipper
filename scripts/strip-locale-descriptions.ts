// scripts/strip-locale-descriptions.ts
//
// Post-build DCE for the locale catalogs. Flagged since the v5 cap-history
// note in `scripts/check-bundle-size.ts`, finally measured at the v7 raise:
// every one of the 16 shipped catalogs carries an IDENTICAL 43,017 bytes of
// English `description` fields — the notes written for translators. Chrome's
// i18n runtime reads `message` and `placeholders` only; `description` is
// documentation. In the 15 non-en catalogs it is pure download weight.
//
// Why strip in the OUTPUT and not in `public/_locales`:
//   - The descriptions are genuinely useful where they live. They tell a
//     translator (and `scripts/translate-locale.ts`) what each string is for,
//     and several carry LOCKED character budgets that CWS enforces
//     (appName ≤75, appDesc ≤132 per locale).
//   - Editing the sources would also mean teaching `translate-locale.ts` not
//     to write them back — the same script that has previously clobbered
//     `appName`/`appDesc` descriptions on an `--all` run. Not worth coupling
//     a size fix to that.
// So: sources keep every note, the shipped package carries none it cannot use.
//
// `en` is deliberately untouched. It is `default_locale`, the fallback Chrome
// resolves against, and the reference copy a human reads when auditing the
// catalog. Its ~43KB is the price of that.
//
// Runs from `pnpm build` after `wxt build`. Idempotent — a second run over an
// already-stripped directory is a no-op and reports 0 bytes saved.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? '.output/chrome-mv3';
const localesDir = join(root, '_locales');

/** `default_locale` in the manifest. Never stripped — see header. */
const REFERENCE_LOCALE = 'en';

if (!existsSync(localesDir)) {
  console.error(`Locale strip FAILED: ${localesDir} does not exist. Run a build first.`);
  process.exit(1);
}

let before = 0;
let after = 0;
let stripped = 0;
const kept: string[] = [];

for (const locale of readdirSync(localesDir).sort()) {
  const file = join(localesDir, locale, 'messages.json');
  if (!existsSync(file)) continue;

  const raw = readFileSync(file, 'utf8');
  before += Buffer.byteLength(raw);

  if (locale === REFERENCE_LOCALE) {
    after += Buffer.byteLength(raw);
    kept.push(locale);
    continue;
  }

  const catalog: Record<string, unknown> = JSON.parse(raw);
  let removed = 0;

  for (const entry of Object.values(catalog)) {
    // Only ever touch `description`. `message` is the string Chrome renders
    // and `placeholders` is what its $1$-style substitution needs — dropping
    // either would break the locale silently, since a malformed catalog just
    // falls back to en rather than erroring.
    if (entry && typeof entry === 'object' && 'description' in entry) {
      delete (entry as { description?: unknown }).description;
      removed += 1;
    }
  }

  // Compact: the indentation is for the same human audience as the
  // descriptions, and Chrome parses either form.
  const out = JSON.stringify(catalog);
  writeFileSync(file, out, 'utf8');
  after += Buffer.byteLength(out);
  if (removed > 0) stripped += 1;
}

const saved = before - after;
const kb = (saved / 1024).toFixed(0);
console.log(
  `Locale description strip OK: ${stripped} catalogs stripped, ${kb}KB saved ` +
    `(${kept.join(', ') || 'none'} kept verbatim as default_locale)`,
);
