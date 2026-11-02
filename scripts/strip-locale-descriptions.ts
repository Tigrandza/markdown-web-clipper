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
// The strip itself lives in `scripts/lib/locale-strip.ts` and also runs from
// the `build:done` hook in `wxt.config.ts`, so `wxt zip` output is stripped
// too (quick-261030-gw7). This CLI stays for callers that run it directly
// on an output folder. Idempotent — a second run over an
// already-stripped directory is a no-op and reports 0 bytes saved.

import { formatStripResult, stripLocaleDescriptions } from './lib/locale-strip';

const root = process.argv[2] ?? '.output/chrome-mv3';

try {
  console.log(formatStripResult(stripLocaleDescriptions(root)));
} catch (err) {
  console.error(`Locale strip FAILED: ${(err as Error).message}`);
  process.exit(1);
}
