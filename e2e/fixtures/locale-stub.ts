// e2e/fixtures/locale-stub.ts
//
// Deterministic locale override for e2e tests. `chrome.i18n.getUILanguage()`
// reflects the browser's real UI language, set at Chrome launch — normally
// via the OS locale or a `--lang=<code>` flag. Verified 2026-08-09: under
// headless Chromium on macOS CI, `--lang` is silently ignored and
// `getUILanguage()` always resolves to `en-US` regardless of the flag. Real
// locale switching is therefore not a reliable e2e lever here.
//
// Instead we monkey-patch `chrome.i18n` via `context.addInitScript` — the
// same pattern this repo already uses for FSA pickers, permission outcomes,
// and IPC (see e2e/fixtures/mock-fsa.ts and CLAUDE.md §Testing). The stub
// loads a real shipped `public/_locales/<code>/messages.json` and serves it
// through `getMessage`/`getUILanguage`, so the extension renders its actual
// translated copy — this is what drives the layout we're checking — without
// depending on flaky OS/Chromium locale resolution.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext } from '@playwright/test';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LOCALES_DIR = path.resolve(__dirname, '..', '..', 'public', '_locales');

// Every directory under public/_locales/, sorted for stable test ordering.
export const SHIPPED_LOCALES = fs
  .readdirSync(LOCALES_DIR)
  .filter((entry) => fs.statSync(path.join(LOCALES_DIR, entry)).isDirectory())
  .sort();

export interface LocaleMessageEntry {
  message: string;
  description?: string;
  placeholders?: Record<string, { content: string; example?: string }>;
}

export type LocaleMessages = Record<string, LocaleMessageEntry>;

export function readMessages(locale: string): LocaleMessages {
  const messagesPath = path.join(LOCALES_DIR, locale, 'messages.json');
  return JSON.parse(fs.readFileSync(messagesPath, 'utf-8')) as LocaleMessages;
}

export function getMessageText(locale: string, key: string): string {
  const entry = readMessages(locale)[key];
  if (!entry?.message) {
    throw new Error(`Locale "${locale}" is missing key "${key}"`);
  }
  return entry.message;
}

/**
 * Make every page created on `context` render as if the extension's UI
 * language were `locale`. Must be called before `context.newPage()` /
 * `page.goto()` for the pages that should see it.
 */
export async function stubLocale(context: BrowserContext, locale: string): Promise<void> {
  const messages = readMessages(locale);

  // Chrome's _locales directories use an underscore for region (pt_BR), but
  // getUILanguage() returns a BCP-47 tag with a hyphen (pt-BR) — and the
  // underscore form is not a valid language tag, so Intl consumers such as
  // toLocaleDateString throw RangeError on it. Serve the tag, read the dir.
  const uiLanguage = locale.replace(/_/g, '-');

  await context.addInitScript(
    ({ uiLanguage, messages }) => {
      // chrome.i18n's real substitution resolves named $PLACEHOLDER$ tokens
      // through the `placeholders` map to positional $1/$2/... references;
      // every message in this codebase uses the positional form directly,
      // so a plain $N replace covers real usage.
      const applySubstitutions = (message: string, subs?: string[]) => {
        if (!subs || subs.length === 0) return message;
        return message.replace(/\$(\d+)/g, (whole, n) => subs[Number(n) - 1] ?? whole);
      };

      const chromeApi = (globalThis as { chrome?: { i18n?: Record<string, unknown> } }).chrome;
      if (!chromeApi?.i18n) return;

      chromeApi.i18n.getUILanguage = () => uiLanguage;
      chromeApi.i18n.getMessage = (key: string, substitutions?: string | string[]) => {
        const entry = (messages as Record<string, { message: string }>)[key];
        if (!entry) return '';
        const subs = Array.isArray(substitutions)
          ? substitutions
          : substitutions
            ? [substitutions]
            : undefined;
        return applySubstitutions(entry.message, subs);
      };
    },
    { uiLanguage, messages },
  );
}
