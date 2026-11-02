// scripts/lib/locale-strip.ts
//
// Shared core of the locale `description` strip. See
// `scripts/strip-locale-descriptions.ts` for the full rationale (why the
// output and not `public/_locales`, why `en` is kept).
//
// Lives in a module of its own so two callers can share it:
//   - the `build:done` hook in `wxt.config.ts`, which runs on EVERY build —
//     including the one `wxt zip` performs internally. Before quick-261030-gw7
//     the strip only ran from `pnpm build`, so `wxt zip` rebuilt the output
//     without it and every store zip shipped the unstripped catalogs.
//   - the `strip-locale-descriptions.ts` CLI, kept for scripts that call it
//     directly. Idempotent, so running both is harmless.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** `default_locale` in the manifest. Never stripped. */
export const REFERENCE_LOCALE = 'en';

export interface StripResult {
  /** Catalogs that had at least one `description` removed. */
  stripped: number;
  /** Bytes removed across all catalogs. */
  saved: number;
  /** Locales left verbatim (the reference locale). */
  kept: string[];
}

/**
 * Remove `description` from every message in every non-reference catalog
 * under `<root>/_locales`. Throws if the directory is missing.
 */
export function stripLocaleDescriptions(root: string): StripResult {
  const localesDir = join(root, '_locales');
  if (!existsSync(localesDir)) {
    throw new Error(`${localesDir} does not exist. Run a build first.`);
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

  return { stripped, saved: before - after, kept };
}

export function formatStripResult({ stripped, saved, kept }: StripResult): string {
  const kb = (saved / 1024).toFixed(0);
  return (
    `Locale description strip OK: ${stripped} catalogs stripped, ${kb}KB saved ` +
    `(${kept.join(', ') || 'none'} kept verbatim as default_locale)`
  );
}
