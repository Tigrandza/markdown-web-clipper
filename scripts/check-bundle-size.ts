// Bundle size CI gate: rejects builds where .output/chrome-mv3/ exceeds the
// internal-headroom cap. Run via: tsx scripts/check-bundle-size.ts .output/chrome-mv3
//
// Cap history:
//   v1   1.80MB — Phase 1/2 baseline.
//   v2   1.85MB — Phase 3 plan-15 (gap-closure cycle close). Raised 50KB to
//                 absorb cumulative G1-G4 + V1-V3 fixes (theme bootstrap +
//                 picker resolveTargetTab + TooltipProvider scope + 7
//                 destination-aware setLastDestination wirings). The user-
//                 facing constraint per CLAUDE.md remains ≤2MB; this cap is
//                 the project's internal headroom and at 1.85MB still leaves
//                 ~150KB of margin against the user constraint.
//   v3   1.95MB — Phase 4 Wave-0. Raised 100KB to absorb new batch entrypoint (React root + UI ~30KB), Gist client (~5KB), 5th destination icon, SW keepalive module (~3KB), polished Shortcuts cards, Privacy section row, Destinations Gist subsection (~10KB), and headroom for unforeseen integration cost. CLAUDE.md hard ceiling 2.0MB; ~50KB margin remains.
//   v4   2.00MB — Phase 5 plan-05-03a-rev2 (i18n catalog extension). Raised
//                 50KB to land on the CLAUDE.md hard ceiling. Bytes total at
//                 2,045,215 (492 bytes above the 1.95MB cap, ~52KB below the
//                 2.0MB cap). Drivers, in order of contribution:
//                  • en/messages.json grew from 171 keys (24,828 bytes) to
//                    ~395 keys (~72,000 bytes) — +47KB. AST-based extractor
//                    in 05-03a-rev2 surfaced ~80-220 user-facing strings the
//                    regex extractor in 05-03a missed; every one is a hard
//                    prerequisite for plan-05-03b's mechanical TSX codemod
//                    AND for plan-05's DeepL fan-out (REQ-I18N-01..03 +
//                    REQ-LIST-04 traceable).
//                 We remain well inside CWS unpacked (10MB) and zipped
//                 (35MB) hard limits. ~52KB headroom remains for
//                 plan-05-03b's chrome.i18n.getMessage call-site overhead
//                 (string-substitution refactor, ~1-2KB net per file × 22
//                 files = ~30KB). After plan-05-03b lands, expect to hold
//                 within the 2.0MB cap; if the codemod overshoots we'll
//                 either tighten DCE on un-used translations or audit the
//                 offscreen.js (749KB — Defuddle + Turndown) for further
//                 reduction.
//   v5   3.00MB — Phase 5 plan-05-05 (DeepL fan-out for 7 sibling locales).
//                 Raised 1.0MB to absorb the locale catalogs. Drivers:
//                  • Each non-en messages.json carries ~70KB at 406-key
//                    parity with en (sibling locales also include
//                    `description` fields per @wxt-dev/i18n catalog
//                    convention). 7 locales × ~70KB = ~490KB net add.
//                  • CWS unpacked hard limit is 10MB — at 3.00MB we
//                    retain ~7MB headroom. Pre-approved by user in the
//                    plan-05-05 execution dispatch as a one-shot raise
//                    to accommodate launch-locale coverage (REQ-I18N-01;
//                    Phase 5 cannot ship without 8 fully-populated
//                    locale catalogs per CWS listing-quality signal).
//                  • Future raises beyond 3.0MB SHOULD trigger a DCE
//                    audit (drop the `description` field from non-en
//                    locales — it's developer-internal documentation,
//                    not user-facing copy — would shave ~50% off each
//                    sibling catalog).
//   v6   4.00MB — Phase 6 plan-06-04 (tier-2 DeepL fan-out: +8 locales →
//                 16 total). Raised 1.0MB to absorb the 8 new catalogs.
//                 Drivers:
//                  • 8 tier-2 locales (it/ko/nl/pl/tr/vi/id/zh_TW) ×
//                    ~70KB at 476-key parity = ~560KB net add; measured
//                    build landed at 3.74MB (755KB over the 3.0MB cap).
//                  • `_locales/*/messages.json` are loaded per-locale by
//                    Chrome at runtime (only the active locale) — this
//                    grows the UNPACKED/download size, NOT runtime SW/popup
//                    RAM or the perf budget. The cap governs package size.
//                  • CWS unpacked hard limit is 10MB — at 3.74MB we retain
//                    ~6.3MB headroom; the 4.0MB cap leaves ~260KB internal
//                    margin for future key growth.
//                  • The v5-flagged DCE audit (strip developer-facing
//                    `description` fields from non-en catalogs, ~50% each)
//                    was evaluated and DEFERRED by user decision in the
//                    06-04 execution dispatch: description-strip lands
//                    ~3.00MB but with near-zero headroom (re-breaks on the
//                    next key add) and adds a WXT build-hook maintenance
//                    surface. Raising the cap matches the v5 per-fan-out
//                    precedent and keeps the build path simple. DCE remains
//                    available if a future raise would approach the 10MB
//                    CWS limit.
//   v7   5.00MB — quick-260906-gej (one-click rescue of a degraded clip into
//                 the vault). Raised 1.0MB, larger than the immediate need, on
//                 the owner's explicit call. Drivers:
//                  • The rescue fix landed at 4,194,406 bytes — 102 bytes over
//                    the 4.0MB cap. The feature itself costs ~5KB, of which
//                    ~1.1KB is esbuild identifier-rename churn in chunks that
//                    contain none of the new code.
//                  • The v6 note promised ~260KB of internal headroom. Phase
//                    07.1's own locale additions consumed it, so a 4KB bug fix
//                    no longer fit. A 102-byte bump would have re-broken on the
//                    next small change; this is sized to stop that recurring.
//                  • CWS unpacked hard limit is 10MB — at a 4.19MB build the
//                    5.0MB cap still leaves ~5MB of real headroom.
//                  • The v5/v6-flagged DCE audit is now DONE, in the same
//                    session as this raise: scripts/strip-locale-descriptions.ts
//                    runs after `wxt build` and drops the identical 43,017 bytes
//                    of English `description` fields from each of the 15 non-en
//                    catalogs (Chrome's i18n runtime reads `message` and
//                    `placeholders` only). Output only — public/_locales keeps
//                    every note for translators and for translate-locale.ts, and
//                    `en` is untouched as default_locale. Measured 4.00MB →
//                    3.10MB, 921KB saved. So this cap is NOT nearly consumed:
//                    the build sits ~1.9MB under it, and a v8 should be hard to
//                    justify. If one is ever proposed, check first that the
//                    strip still runs — the saving is silent if the build
//                    script loses its post-step.
//   Future raises require explicit justification in the bumping plan's
//   SUMMARY.md (cumulative cost tied to a feature/fix list, not "just fits").
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CONTENT_SCRIPT_FILE } from '../src/lib/observe/fromLoad';

const root = process.argv[2] ?? '.output/chrome-mv3';
const LIMIT_MB = 5.0;
const LIMIT_BYTES = Math.round(LIMIT_MB * 1024 * 1024);

function dirSize(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(p);
    else if (entry.isFile()) total += statSync(p).size;
  }
  return total;
}

// ---------------------------------------------------------------------------
// WR-07 (phase 07.1 plan 06) — the content-script bundle path must be REAL.
//
// `CONTENT_SCRIPT_FILE` is the path both `chrome.scripting.executeScript`
// (sendToTabWithInjection, every clip gesture) and
// `chrome.scripting.registerContentScripts` (observe-from-load) hand to Chrome.
// Nothing used to check it against WXT's actual output, and both calls fail at
// RUNTIME if it drifts — the registration failure in particular surfaces to the
// user as a "denied" toast for a host grant that actually succeeded (WR-01).
//
// De-duplicating the literal alone would have moved the problem rather than
// fixed it. The value of this check is that it reads the real build, so a WXT
// output-layout change fails CI here instead of in a user's browser.
if (!existsSync(join(root, CONTENT_SCRIPT_FILE))) {
  console.error(
    `Content-script path audit FAILED: CONTENT_SCRIPT_FILE is '${CONTENT_SCRIPT_FILE}',\n` +
      `but the build at ${root} does not emit it. Every clip gesture injects that\n` +
      `path and observe-from-load registers it — both would fail at runtime.`,
  );
  process.exit(1);
}

const bytes = dirSize(root);
const mb = (bytes / (1024 * 1024)).toFixed(2);

if (bytes > LIMIT_BYTES) {
  console.error(`Bundle size audit FAILED: ${mb}MB exceeds ${LIMIT_MB}MB unpacked limit (${root})`);
  process.exit(1);
}
console.log(`Bundle size audit OK: ${mb}MB / ${LIMIT_MB}MB unpacked (${root})`);
console.log(`Content-script path audit OK: ${CONTENT_SCRIPT_FILE} is emitted`);
