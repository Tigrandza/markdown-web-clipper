// Plan 05-05 — REQ-I18N-01.
// Reproducible DeepL fan-out: translates public/_locales/en/messages.json
// into a single target locale (de, ja, zh_CN, fr, es, pt_BR, ru).
//
// Usage:
//   pnpm translate:locale -- --target de
//   pnpm translate:locale -- --target ja --dry-run
//   pnpm translate:locales                    # runs all 7 sequentially
//
// Design notes (recorded so plan-12's regression cycle can re-run cleanly):
//
// 1. Reads DEEPL_API_KEY from .env.local. We load that file EXPLICITLY (not the
//    bare `import 'dotenv/config'` which only loads `.env`). The Free-tier API
//    key ends in `:fx` and routes to `api-free.deepl.com`; Pro keys route to
//    `api.deepl.com`. We pick the endpoint by suffix. (DeepL docs:
//    developers.deepl.com/docs/api-reference/translate)
//
// 2. Idempotent. We READ the existing target locale file first; for every key
//    that already has a non-empty `message`, we PRESERVE it verbatim. Only
//    missing/empty entries get a DeepL call. This makes partial runs resumable
//    after rate-limit / network errors AND satisfies the plan's "running twice
//    produces no diff" must-have.
//
// 3. appName + appDesc are SKIPPED here. The orchestrator/operator hand-sets
//    appName per the verbatim per-locale table in the plan body (Task 2 lines
//    160-167) and verifies appDesc length post-translation. Both are
//    SEO-critical strings; DeepL won't preserve "Markdown Web Clipper" as a
//    brand name without manual intervention.
//
// 4. Placeholder protection — Chrome i18n placeholders are `$1`, `$2`, … but
//    NOT every `$N` in a message is a placeholder. Pricing strings like
//    "Buy Pro — $9" or "$19 lifetime" use literal dollar signs. We
//    DISTINGUISH them: only entries that have a sibling `placeholders` field
//    get tag-handling. For those, we replace each `$N` with `<x id="N"/>` and
//    pass `tag_handling: 'xml'` + `ignore_tags: ['x']` so DeepL leaves the
//    markers untouched; we restore `$N` after the response. Without this
//    guard, naive substitution would corrupt 59 dollar-amount strings the
//    plan's hand-rolled rule didn't anticipate.
//
// 5. Batch DeepL requests. The endpoint accepts `text: string[]` (≤50 per
//    request). Without batching, 406 keys × 7 locales would be ~2,800
//    round-trips against the Free-tier rate limit. We batch 50 at a time —
//    ~10 requests per locale.
//
// 6. Char accounting. We sum the bytes (in chars, not UTF-8 bytes) sent to
//    DeepL across the run and report at the end. Free tier cap is
//    500,000 chars / month.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import {
  shieldPlaceholders,
  unshieldPlaceholders,
  substituteNamedExamples,
  restoreNamedExamples,
  type ExampleSubstitution,
} from './placeholder-shield';

// Load .env.local explicitly. Bare `import 'dotenv/config'` only loads `.env`.
loadDotenv({ path: resolve(process.cwd(), '.env.local') });

interface MessageEntry {
  message: string;
  description?: string;
  placeholders?: Record<string, { content: string; example?: string }>;
}

type Catalog = Record<string, MessageEntry>;

const SUPPORTED_LOCALES = [
  'de', 'ja', 'zh_CN', 'fr', 'es', 'pt_BR', 'ru',
  // Plan 06-04 (D-12) — tier-2 locale fan-out.
  'it', 'ko', 'nl', 'pl', 'tr', 'vi', 'id', 'zh_TW',
] as const;
type Locale = (typeof SUPPORTED_LOCALES)[number];

// Chrome locale code → DeepL target_lang.
const DEEPL_LANG_MAP: Record<Locale, string> = {
  de: 'DE',
  ja: 'JA',
  // DeepL distinguishes Simplified (ZH-HANS) vs Traditional (ZH-HANT).
  // Chrome zh_CN = Simplified.
  zh_CN: 'ZH-HANS',
  fr: 'FR',
  es: 'ES',
  pt_BR: 'PT-BR',
  ru: 'RU',
  // Plan 06-04 (D-12) — tier-2 locales. zh_TW = Traditional Chinese (ZH-HANT),
  // mirroring the existing zh_CN → ZH-HANS (Simplified) pair.
  it: 'IT',
  ko: 'KO',
  nl: 'NL',
  pl: 'PL',
  tr: 'TR',
  vi: 'VI',
  id: 'ID',
  zh_TW: 'ZH-HANT',
};

// Hand-curated SEO strings. The DeepL pass SKIPS these keys; this script
// writes them verbatim instead. Sourced from the plan body (Task 2 lines
// 160-167) — verified ≤75 chars per locale per RESEARCH §2.3 line 410.
const HAND_CURATED_APPNAME: Record<Locale, string> = {
  de: 'Markdown Web Clipper — Webseiten in Obsidian speichern',
  ja: 'Markdown Web Clipper — ウェブページをObsidianに保存',
  zh_CN: 'Markdown 网页剪辑器 — 保存网页到 Obsidian',
  fr: 'Markdown Web Clipper — Enregistrer pages dans Obsidian',
  es: 'Markdown Web Clipper — Guardar páginas en Obsidian',
  pt_BR: 'Markdown Web Clipper — Salvar páginas no Obsidian',
  ru: 'Markdown Web Clipper — Сохранение страниц в Obsidian',
  // Plan 06-04 (D-12) — tier-2 locales. Same "Markdown Web Clipper — <save to
  // Obsidian>" SEO pattern; native/idiomatic per locale; each ≤75 chars
  // (enforced by check-i18n-keys.ts MAX_APPNAME_LENGTH).
  it: 'Markdown Web Clipper — Salva pagine web in Obsidian',
  ko: 'Markdown Web Clipper — 웹페이지를 Obsidian에 저장',
  nl: 'Markdown Web Clipper — Webpagina\'s opslaan in Obsidian',
  pl: 'Markdown Web Clipper — Zapisuj strony w Obsidianie',
  tr: 'Markdown Web Clipper — Sayfaları Obsidian\'a kaydet',
  vi: 'Markdown Web Clipper — Lưu trang web vào Obsidian',
  id: 'Markdown Web Clipper — Simpan halaman ke Obsidian',
  zh_TW: 'Markdown 網頁剪輯器 — 儲存網頁到 Obsidian',
};

// Keys to MANUALLY review post-translation. The script writes a placeholder
// (the en value) for these so the file is parity-complete after the run; the
// human (or the orchestrator script driver) then overrides them.
const MANUAL_REVIEW_KEYS = new Set(['appName', 'appDesc']);

// API key + endpoint selection.
const API_KEY = process.env.DEEPL_API_KEY;
if (!API_KEY) {
  console.error(
    'ERROR: DEEPL_API_KEY missing. Add it to .env.local or export it before running.\n' +
      '  See .env.local.example for the expected shape.',
  );
  process.exit(1);
}

// Free-tier DeepL keys end in ":fx" — route to api-free.deepl.com.
// Paid-tier DeepL keys do not — route to api.deepl.com.
const ENDPOINT = API_KEY.endsWith(':fx')
  ? 'https://api-free.deepl.com/v2/translate'
  : 'https://api.deepl.com/v2/translate';

// CLI parsing.
const args = process.argv.slice(2);
const targetIdx = args.indexOf('--target');
const dryRun = args.includes('--dry-run');
const allFlag = args.includes('--all');

if (!allFlag && (targetIdx === -1 || !args[targetIdx + 1])) {
  console.error(
    'Usage: pnpm translate:locale -- --target <de|ja|zh_CN|fr|es|pt_BR|ru> [--dry-run]\n' +
      '       pnpm translate:locale -- --all                                 (runs all 7)',
  );
  process.exit(2);
}

interface TranslateOptions {
  target: Locale;
  dryRun: boolean;
}

interface RunStats {
  charsSent: number;
  apiCalls: number;
  preserved: number;
  translated: number;
  manualPlaceholders: number;
}

// ──────────────────────────────────────────────────────────────────────────
// DeepL batch translate.
// ──────────────────────────────────────────────────────────────────────────

/**
 * Domain context sent with every DeepL request so product terms are read as
 * product terms. See the note in `deeplTranslateBatch` for what these strings
 * looked like without it.
 *
 * Kept short and factual: `context` steers disambiguation, it is not a
 * glossary and cannot force an exact term.
 */
const PRODUCT_CONTEXT =
  'Clipper is a Chrome browser extension that saves a web page as a Markdown ' +
  'note in the user\'s local notes folder. "Clipper" is the product name and is ' +
  'never translated. To "clip" a page means to save or capture it as a note — ' +
  'it never means to cut, trim, close, pin, fasten or clamp. A "clip" is the ' +
  'saved note that results. A "tab" is a browser tab. A "vault" is the local ' +
  'folder of notes. This text is user-interface copy for that extension.';

async function deeplTranslateBatch(
  texts: string[],
  targetLang: string,
  hasMarkup: boolean,
  stats: RunStats,
): Promise<string[]> {
  if (texts.length === 0) return [];
  if (texts.length > 50) {
    throw new Error(`DeepL batch size exceeds 50 (got ${texts.length}). Caller must chunk.`);
  }
  for (const t of texts) stats.charsSent += t.length;
  stats.apiCalls += 1;

  const body: Record<string, unknown> = {
    text: texts,
    target_lang: targetLang,
    source_lang: 'EN',
    // Without this, DeepL translates every product term as generic English and
    // the results are not merely awkward, they are WRONG. Audited 2026-08-22:
    // "Clip all tabs" shipped as "Close all tabs" in it/pl/tr/id/ko/zh_TW and
    // "Pin all tabs" in ru/nl/vi/pt_BR — none of the 15 locales conveyed the
    // real action. "Tabs to clip" became "Links to save" in eight of them, and
    // the progress status "Clipping" became the NOUN for a newspaper clipping
    // (Recorte / Ritaglio / Вырезка / 剪报).
    //
    // `context` is never itself translated and does not count toward the
    // character quota. It is supported on the Free tier, unlike glossaries,
    // which cover only a subset of language pairs.
    context: PRODUCT_CONTEXT,
  };
  if (hasMarkup) {
    body.tag_handling = 'xml';
    body.ignore_tags = ['x'];
  }

  // Exponential backoff on 429.
  const MAX_RETRIES = 3;
  let lastErr: Error | undefined;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const delayMs = 2 ** attempt * 1000;
      console.warn(`  Retry ${attempt} after ${delayMs}ms…`);
      await new Promise(r => setTimeout(r, delayMs));
    }

    let resp: Response;
    try {
      resp = await fetch(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `DeepL-Auth-Key ${API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      lastErr = err as Error;
      continue;
    }

    if (resp.status === 429) {
      lastErr = new Error(`DeepL 429 rate limit on attempt ${attempt}`);
      continue;
    }
    if (resp.status === 401 || resp.status === 403) {
      throw new Error(
        `DeepL auth failed (HTTP ${resp.status}). Rotate DEEPL_API_KEY in .env.local.`,
      );
    }
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      throw new Error(`DeepL ${resp.status}: ${text.slice(0, 200)}`);
    }
    const data = (await resp.json()) as { translations: { text: string }[] };
    if (!Array.isArray(data.translations) || data.translations.length !== texts.length) {
      throw new Error(
        `DeepL unexpected shape: expected ${texts.length} translations, got ${data.translations?.length}`,
      );
    }
    return data.translations.map(t => t.text);
  }
  throw lastErr ?? new Error('DeepL: all retries exhausted');
}

// ──────────────────────────────────────────────────────────────────────────
// Placeholder shielding.
//
// Chrome i18n placeholders look like `$1`, `$2` or `$COUNT$`, but a literal
// dollar sign in a price ("Buy Pro — $$9") is NOT a placeholder. We only shield
// messages that have a sibling `placeholders` field on the entry — that's the
// authoritative signal in messages.json that the glyphs are markers.
//
// The shield itself lives in ./placeholder-shield so it can be unit-tested:
// this module calls `process.exit` at top level, which would kill a vitest
// worker on import. See scripts/placeholder-shield.test.ts for the round-trip
// regression guard.
// ──────────────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────────────
// Per-locale translation orchestration.
// ──────────────────────────────────────────────────────────────────────────

async function translateLocale({ target, dryRun }: TranslateOptions): Promise<RunStats> {
  const stats: RunStats = {
    charsSent: 0,
    apiCalls: 0,
    preserved: 0,
    translated: 0,
    manualPlaceholders: 0,
  };

  const cwd = process.cwd();
  const enPath = resolve(cwd, 'public/_locales/en/messages.json');
  const targetPath = resolve(cwd, `public/_locales/${target}/messages.json`);

  const en: Catalog = JSON.parse(readFileSync(enPath, 'utf-8'));

  let existing: Catalog = {};
  if (existsSync(targetPath)) {
    const raw = readFileSync(targetPath, 'utf-8').trim();
    if (raw && raw !== '{}') {
      try {
        existing = JSON.parse(raw);
      } catch {
        existing = {};
      }
    }
  }

  // Pass 1 — partition keys.
  // - skip[]: appName/appDesc → write hand-curated (appName) or en (appDesc) placeholder
  // - keep[]: already present in existing target (idempotency)
  // - todo[]: needs a DeepL call (split into placeholders[] vs plain[])
  const out: Catalog = {};
  const todoPlain: { key: string; message: string }[] = [];
  const todoMarkup: { key: string; message: string; shielded: string }[] = [];
  // Placeholder-bearing entries sent as plain prose with the example value inlined.
  const todoExample: {
    key: string;
    message: string;
    text: string;
    restore: ExampleSubstitution[];
  }[] = [];

  for (const [key, entry] of Object.entries(en)) {
    if (MANUAL_REVIEW_KEYS.has(key)) {
      // Idempotency contract: if the target already has a non-empty message
      // for a manual key, PRESERVE it. This protects hand-trimmed appDesc
      // values from being clobbered by the en placeholder on rerun (the
      // translation pass should be a no-op once a locale is finalized).
      // Only seed with the hand-curated table (appName) or en placeholder
      // (appDesc) when the target is empty / stub.
      const existingMsg = existing[key]?.message;
      let manualMessage: string;
      if (existingMsg && existingMsg.trim().length > 0) {
        manualMessage = existingMsg;
      } else if (key === 'appName') {
        manualMessage = HAND_CURATED_APPNAME[target];
      } else {
        // appDesc: seed with en value; operator hand-trims to fit ≤132 chars.
        manualMessage = entry.message;
      }
      out[key] = {
        message: manualMessage,
        ...(entry.description ? { description: entry.description } : {}),
        ...(entry.placeholders ? { placeholders: entry.placeholders } : {}),
      };
      stats.manualPlaceholders += 1;
      continue;
    }

    const existingMsg = existing[key]?.message;
    if (existingMsg && existingMsg.trim().length > 0) {
      out[key] = {
        message: existingMsg,
        ...(entry.description ? { description: entry.description } : {}),
        ...(entry.placeholders ? { placeholders: entry.placeholders } : {}),
      };
      stats.preserved += 1;
      continue;
    }

    // Needs translation. Branch on placeholders presence.
    if (entry.placeholders) {
      // Prefer handing DeepL the example numeral over an opaque <x/> tag: the tag
      // survives translation but reads as a proper noun, which is how the first
      // obp fan-out produced "pages from the site 12" in 12 of 15 locales. Falls
      // back to the tag shield whenever the swap is not provably reversible.
      const substituted = substituteNamedExamples(entry.message, entry.placeholders);
      if (substituted) {
        todoExample.push({
          key,
          message: entry.message,
          text: substituted.text,
          restore: substituted.restore,
        });
      } else {
        todoMarkup.push({
          key,
          message: entry.message,
          shielded: shieldPlaceholders(entry.message),
        });
      }
    } else {
      todoPlain.push({ key, message: entry.message });
    }
  }

  console.log(
    `[${target}] keep=${stats.preserved} todo=${todoPlain.length + todoMarkup.length + todoExample.length} manual=${stats.manualPlaceholders}`,
  );

  if (dryRun) {
    console.log(`[${target}] --dry-run: skipping DeepL calls.`);
    return stats;
  }

  const deeplLang = DEEPL_LANG_MAP[target];

  // Batch translate plain.
  for (let i = 0; i < todoPlain.length; i += 50) {
    const slice = todoPlain.slice(i, i + 50);
    const translated = await deeplTranslateBatch(
      slice.map(s => s.message),
      deeplLang,
      false,
      stats,
    );
    for (let j = 0; j < slice.length; j++) {
      const enEntry = en[slice[j].key];
      out[slice[j].key] = {
        message: translated[j],
        ...(enEntry.description ? { description: enEntry.description } : {}),
        ...(enEntry.placeholders ? { placeholders: enEntry.placeholders } : {}),
      };
      stats.translated += 1;
    }
  }

  // Batch translate placeholder-bearing entries that were inlined as plain prose.
  // No tag handling: the engine sees an ordinary numeral and gets number
  // agreement, classifiers and case right by itself.
  for (let i = 0; i < todoExample.length; i += 50) {
    const slice = todoExample.slice(i, i + 50);
    const translated = await deeplTranslateBatch(
      slice.map(s => s.text),
      deeplLang,
      false,
      stats,
    );
    for (let j = 0; j < slice.length; j++) {
      const enEntry = en[slice[j].key];
      const restored = restoreNamedExamples(translated[j], slice[j].restore);
      if (restored === null) {
        throw new Error(
          `[${target}] ${slice[j].key}: could not put the placeholder back — the example ` +
            `value did not survive translation exactly once. Returned: ${translated[j]}`,
        );
      }
      out[slice[j].key] = {
        message: restored,
        ...(enEntry.description ? { description: enEntry.description } : {}),
        ...(enEntry.placeholders ? { placeholders: enEntry.placeholders } : {}),
      };
      stats.translated += 1;
    }
  }

  // Batch translate markup-bearing (placeholder-shielded).
  for (let i = 0; i < todoMarkup.length; i += 50) {
    const slice = todoMarkup.slice(i, i + 50);
    const translated = await deeplTranslateBatch(
      slice.map(s => s.shielded),
      deeplLang,
      true,
      stats,
    );
    for (let j = 0; j < slice.length; j++) {
      const enEntry = en[slice[j].key];
      const restored = unshieldPlaceholders(translated[j]);
      out[slice[j].key] = {
        message: restored,
        ...(enEntry.description ? { description: enEntry.description } : {}),
        ...(enEntry.placeholders ? { placeholders: enEntry.placeholders } : {}),
      };
      stats.translated += 1;
    }
  }

  // Re-key `out` in en's iteration order so the output is diff-friendly.
  const ordered: Catalog = {};
  for (const k of Object.keys(en)) {
    if (out[k]) ordered[k] = out[k];
  }

  writeFileSync(targetPath, JSON.stringify(ordered, null, 2) + '\n', 'utf-8');
  console.log(
    `[${target}] wrote ${targetPath} (translated=${stats.translated}, ` +
      `preserved=${stats.preserved}, manual=${stats.manualPlaceholders}, ` +
      `chars=${stats.charsSent}, calls=${stats.apiCalls})`,
  );

  // Manual-review reminder per acceptance criteria.
  console.log(
    `[${target}] MANUAL REVIEW REQUIRED: verify appName.message ≤75 and ` +
      `appDesc.message ≤132 in public/_locales/${target}/messages.json before commit.`,
  );

  return stats;
}

// ──────────────────────────────────────────────────────────────────────────
// Main.
// ──────────────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const targets: Locale[] = allFlag
    ? [...SUPPORTED_LOCALES]
    : [args[targetIdx + 1] as Locale];

  for (const t of targets) {
    if (!SUPPORTED_LOCALES.includes(t)) {
      console.error(
        `ERROR: unsupported target '${t}'. Use one of: ${SUPPORTED_LOCALES.join(', ')}`,
      );
      process.exit(2);
    }
  }

  const totals: RunStats = {
    charsSent: 0,
    apiCalls: 0,
    preserved: 0,
    translated: 0,
    manualPlaceholders: 0,
  };

  for (const t of targets) {
    const s = await translateLocale({ target: t, dryRun });
    totals.charsSent += s.charsSent;
    totals.apiCalls += s.apiCalls;
    totals.preserved += s.preserved;
    totals.translated += s.translated;
    totals.manualPlaceholders += s.manualPlaceholders;
  }

  console.log('────────────────────────────────────────');
  console.log(
    `Run totals: chars=${totals.charsSent} apiCalls=${totals.apiCalls} ` +
      `translated=${totals.translated} preserved=${totals.preserved} ` +
      `manual=${totals.manualPlaceholders}`,
  );
  console.log(
    `DeepL Free-tier monthly cap is 500,000 chars; this run consumed ${totals.charsSent}.`,
  );
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
