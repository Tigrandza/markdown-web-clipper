// REQ-I18N-01..03 + REQ-LIST-04 + UI-SPEC §Cross-Component Constraints (D-02 trademark gate).
// Run via: pnpm check:i18n  (i.e. tsx scripts/check-i18n-keys.ts)
//
// Three independent audits run on every invocation:
//
//   1. Key parity:    every non-en locale has the EXACT same top-level keys
//                     as public/_locales/en/messages.json. Missing → fail.
//   2. appName limit: every locale's appName.message ≤ 75 chars (CWS per-locale
//                     limit per RESEARCH §2.3 line 410). Over → fail.
//   3. Trademark gate: scan every messages.json + every src/**/*.tsx +
//                     every entrypoints/**/*.tsx for forbidden trademark
//                     phrasings (D-02; UI-SPEC §Cross-Component Constraints
//                     line 357). Match (case-insensitive) → fail.
//
// Plan-05 will chain `check:i18n` into `pnpm verify`. Pre-translation, this
// script is registered but NOT chained — sibling locales are stubs `{}` and
// will always trip the parity audit. That's intentional.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(process.cwd());
const LOCALES_DIR = join(ROOT, 'public/_locales');
const SOURCE_DIRS = [join(ROOT, 'src'), join(ROOT, 'entrypoints')];

// D-02 forbidden substrings (case-insensitive). Update list when UI-SPEC §6
// trademark guardrail evolves.
//
// Superseded-vendor name gates: the locale catalog + scanned source must
// contain zero references to any superseded third-party vendor name.
// These phrases are kept as regression protection so a future commit
// reintroducing a superseded vendor's branding fails `pnpm verify`. Same
// exit-1 semantics as the trademark gate. (The free edition has no such
// surface at all; these stay as belt-and-braces.)
const FORBIDDEN_SUBSTRINGS = [
  'Obsidian Clipper',
  'Obsidian Web Clipper',
  'by Obsidian',
  'official Obsidian',
  'Obsidian Plugin',
  'Notion Clipper',
  'OpenAI Clipper',
  // Plan 05-13c — post-ExtensionPay-migration name gate (kept as
  // regression protection after the subsequent Dodo migration).
  'extensionpay.com',
  'ExtensionPay',
  // Plan 05-14b — post-Lemon-Squeezy-migration name gate (D-22).
  'lemonsqueezy.com',
  'LemonSqueezy',
  'Lemon Squeezy',
];

const MAX_APPNAME_LENGTH = 75;

const violations: string[] = [];

// ──────────────────────────────────────────────────────────────────
// Step 1+2: Locale audits (key parity + appName length)
// ──────────────────────────────────────────────────────────────────

let en: Record<string, unknown>;
try {
  en = JSON.parse(readFileSync(join(LOCALES_DIR, 'en/messages.json'), 'utf-8'));
} catch (err) {
  console.error('FATAL: cannot read public/_locales/en/messages.json:', (err as Error).message);
  process.exit(2);
}

const enKeys = new Set(Object.keys(en));

let localeDirs: string[];
try {
  localeDirs = readdirSync(LOCALES_DIR).filter(d => {
    try {
      return statSync(join(LOCALES_DIR, d)).isDirectory();
    } catch {
      return false;
    }
  });
} catch (err) {
  console.error('FATAL: cannot read public/_locales/:', (err as Error).message);
  process.exit(2);
}

for (const locale of localeDirs) {
  const path = join(LOCALES_DIR, locale, 'messages.json');
  let raw: string;
  try {
    raw = readFileSync(path, 'utf-8');
  } catch {
    violations.push(`Locale dir ${locale} missing messages.json`);
    continue;
  }

  let parsed: Record<string, { message?: string }>;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    violations.push(`Locale ${locale} messages.json is invalid JSON: ${(err as Error).message}`);
    continue;
  }

  // Key parity (skip the en source-of-truth from this audit — it IS the truth).
  if (locale !== 'en') {
    for (const key of enKeys) {
      if (!(key in parsed)) {
        violations.push(`Missing key in ${locale}: ${key}`);
      }
    }
    // Also flag keys the locale has that en doesn't (over-translation drift).
    for (const key of Object.keys(parsed)) {
      if (!enKeys.has(key)) {
        violations.push(`Extra key in ${locale} not present in en: ${key}`);
      }
    }
  }

  // appName length audit (per-locale CWS limit).
  const appNameEntry = parsed.appName;
  if (appNameEntry && typeof appNameEntry.message === 'string') {
    const len = appNameEntry.message.length;
    if (len > MAX_APPNAME_LENGTH) {
      violations.push(
        `appName too long in ${locale}: ${len} chars (max ${MAX_APPNAME_LENGTH})`,
      );
    }
  }

  // Trademark gate over messages.json content.
  for (const [key, entry] of Object.entries(parsed)) {
    const msg = (entry as { message?: string }).message;
    if (typeof msg !== 'string') continue;
    const lower = msg.toLowerCase();
    for (const phrase of FORBIDDEN_SUBSTRINGS) {
      if (lower.includes(phrase.toLowerCase())) {
        violations.push(
          `Trademark violation in ${locale}: '${phrase}' found in key '${key}'`,
        );
      }
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// Step 3: Source tree trademark gate (src/**/*.tsx + entrypoints/**/*.tsx)
// ──────────────────────────────────────────────────────────────────

function walkTsx(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      out.push(...walkTsx(full));
    } else if (st.isFile() && full.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Strip JS/TS comments from source so the trademark gate scans user-facing
 * string literals only — not internal documentation referencing third-party
 * format-compat targets (e.g. "Obsidian Web Clipper JSON I/O" in TMPL-06
 * file headers). D-02 polices user-visible copy + locale catalogs; comments
 * about interop with real third-party tools are factually accurate and not
 * affiliation claims. Replace each comment with same-length spaces so line
 * + column references remain stable for any non-comment match.
 */
function stripComments(src: string): string {
  let out = '';
  let i = 0;
  let inString: '"' | "'" | '`' | null = null;
  let inLineComment = false;
  let inBlockComment = false;
  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (c === '\n') {
        inLineComment = false;
        out += c;
      } else {
        out += ' ';
      }
      i++;
      continue;
    }
    if (inBlockComment) {
      if (c === '*' && next === '/') {
        inBlockComment = false;
        out += '  ';
        i += 2;
      } else {
        out += c === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    if (inString) {
      out += c;
      if (c === '\\' && i + 1 < src.length) {
        out += src[i + 1];
        i += 2;
        continue;
      }
      if (c === inString) inString = null;
      i++;
      continue;
    }
    if (c === '/' && next === '/') {
      inLineComment = true;
      out += '  ';
      i += 2;
      continue;
    }
    if (c === '/' && next === '*') {
      inBlockComment = true;
      out += '  ';
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      inString = c;
    }
    out += c;
    i++;
  }
  return out;
}

for (const sourceDir of SOURCE_DIRS) {
  const files = walkTsx(sourceDir);
  for (const file of files) {
    let src: string;
    try {
      src = readFileSync(file, 'utf-8');
    } catch {
      continue;
    }
    const stripped = stripComments(src);
    const lower = stripped.toLowerCase();
    for (const phrase of FORBIDDEN_SUBSTRINGS) {
      const lowerPhrase = phrase.toLowerCase();
      let idx = 0;
      while ((idx = lower.indexOf(lowerPhrase, idx)) !== -1) {
        // Compute 1-based line number of the match.
        const lineNumber = stripped.slice(0, idx).split('\n').length;
        violations.push(
          `Trademark violation in ${relative(ROOT, file)}:${lineNumber}: '${phrase}'`,
        );
        idx += lowerPhrase.length;
      }
    }
  }
}

// ──────────────────────────────────────────────────────────────────
// Report
// ──────────────────────────────────────────────────────────────────

if (violations.length > 0) {
  console.error('i18n + trademark audit FAILED:');
  for (const v of violations) console.error('  -', v);
  process.exit(1);
}

console.log(
  `i18n + trademark audit OK. ${enKeys.size} en keys; ${localeDirs.length} locale(s) audited; trademark scan clean across messages.json + src/**/*.tsx + entrypoints/**/*.tsx.`,
);
