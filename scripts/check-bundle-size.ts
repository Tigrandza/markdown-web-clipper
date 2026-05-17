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
//   Future raises require explicit justification in the bumping plan's
//   SUMMARY.md (cumulative cost tied to a feature/fix list, not "just fits").
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? '.output/chrome-mv3';
const LIMIT_MB = 3.0;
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

const bytes = dirSize(root);
const mb = (bytes / (1024 * 1024)).toFixed(2);

if (bytes > LIMIT_BYTES) {
  console.error(`Bundle size audit FAILED: ${mb}MB exceeds ${LIMIT_MB}MB unpacked limit (${root})`);
  process.exit(1);
}
console.log(`Bundle size audit OK: ${mb}MB / ${LIMIT_MB}MB unpacked (${root})`);
