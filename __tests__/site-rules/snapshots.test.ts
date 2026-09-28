// __tests__/site-rules/snapshots.test.ts
//
// RULES-03 — CI ship-blocker. Wires every site fixture in
// __tests__/site-rules/__fixtures__/ through defuddle/node + buildTurndown
// and freezes the resulting Markdown via Vitest snapshots. A future
// Defuddle upgrade that drifts on any of these sites fails this test.
//
// Plan 07-03 (defuddle 0.18.1 → 0.19.1): the `claude` snapshot changed
// deliberately. 0.19.1's ConversationExtractor added a `createTemporaryDocument()`
// DOMParser fallback, so under linkedom (no `Document.implementation`) the
// ClaudeExtractor now actually RUNS instead of throwing and falling through to
// generic extraction. The pre-0.19.1 claude snapshot was therefore never
// exercising ClaudeExtractor at all. The new snapshot shows real extractor
// output: per-turn speaker labels + `<hr>` separators. Verified NOT a product
// regression — under happy-dom (which mirrors the production offscreen DOM)
// 0.18.1 and 0.19.1 produce identical output, because the two versions'
// extractors/claude.js are byte-identical.
//
// API SHAPE — locked by Wave 0 probe (__tests__/_probe/defuddle-node-shape.test.ts).
//   defuddle/node export is an ASYNC FUNCTION, not a class.
//     const result = await DefuddleFn(document, url, opts);
//   Mirrors __tests__/pipeline/snapshots.test.ts (Phase 1 CONV-08 pattern)
//   verbatim — same dynamic-function-or-default resolution + bare
//   buildTurndown() overload.
//
// CRITICAL: Defuddle's ExtractorRegistry dispatches by URL hostname/path.
// Synthetic URLs would let every site fall through to the generic extractor;
// drift on a specific extractor (e.g. ChatGPTExtractor's selectors) would
// not be caught. The URL map below points each fixture at a real-shaped
// URL the corresponding extractor will recognize.
//
// HERMETICITY (quick-260821): every fixture is extracted with
// `useAsync: false`. Defuddle's RedditExtractor reports `prefersAsync()` for a
// /r/*/comments/* URL outside a browser, and its async path FETCHES
// old.reddit.com over the real network. That made this test depend on what
// reddit.com happened to serve: the recorded snapshot came from a run where
// the fetch failed and extraction fell back to the generic path, and it broke
// once the request started succeeding (returning a page with no post body, so
// the fixture's Markdown came out empty). Extraction here must be a pure
// function of the fixture — and a test suite for a local-first, no-analytics
// clipper has no business calling reddit.com.
//
// CI policy:
//   - `pnpm vitest run __tests__/site-rules/snapshots.test.ts` (no -u) MUST pass.
//   - Snapshot regressions are intentionally a HARD FAIL.
//   - Updates must be deliberate: re-run with -u and review the .snap diff.

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseHTML } from 'linkedom';
import { Window } from 'happy-dom';
import * as DefuddleNode from 'defuddle/node';
import { buildTurndown } from '../../src/lib/pipeline/turndown';
import { BUILTIN_SITE_RULES } from '../../src/lib/site-rules/builtin';
import { applySelectorPrePass } from '../../src/lib/pipeline/defuddle';
import { applyPreExtractionShims } from '../../src/lib/pipeline/dom-fixups';

// Resolve to __tests__/site-rules/__fixtures__/ regardless of cwd.
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const fixtureDir = join(__dirname, '__fixtures__');

// defuddle/node ships a NAMED export `Defuddle` AND a default export — both
// resolve to the same async function per the probe. Pick the named export
// first; fall back to default for resilience.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DefuddleFn: (doc: Document, url: string, opts?: Record<string, unknown>) => Promise<any> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ((DefuddleNode as any).Defuddle ?? (DefuddleNode as any).default) as any;

// Real-shaped URLs that hit each Defuddle extractor's URL dispatch logic.
// chatgpt.com/share/* triggers ChatGPTExtractor; arxiv.org/abs/* is what
// our own arxivRule's contentSelector targets.
const URLS: Record<string, string> = {
  chatgpt: 'https://chatgpt.com/share/abc-xyz',
  'chatgpt-share': 'https://chatgpt.com/share/6a896606-1a00-83eb-b458-b107fe0f1b9e',
  claude: 'https://claude.ai/share/xyz',
  // REAL CAPTURE (debug session `claude-share-turn-loss`, issue #45): the
  // canary's claude.ai share conversation, whose assistant turns nest
  // `.font-claude-response` inside `[data-testid="assistant-message"]`.
  'claude-share': 'https://claude.ai/share/eee7961a-819d-49e9-81af-28a224374270',
  // G2 (UAT.md, plan 03-12): Defuddle's GeminiExtractor dispatches on
  // /^https?:\/\/gemini\.google\.com\/(app|share)\/.*/ — upstream ships
  // `/app/` only, and `patches/defuddle@0.19.1.patch` adds `/share/` because a
  // share page otherwise fell through to the generic extractor and clipped with
  // no speaker headings at all. Both URL families are exercised: `/app/` by the
  // `gemini` fixture, `/share/` by `gemini-share`.
  gemini: 'https://gemini.google.com/app/aaa',
  'gemini-share': 'https://gemini.google.com/share/9744fd6c6a40',
  reddit: 'https://www.reddit.com/r/programming/comments/abc/title',
  hackernews: 'https://news.ycombinator.com/item?id=12345',
  github: 'https://github.com/owner/repo/issues/1',
  arxiv: 'https://arxiv.org/abs/2401.12345',

  // D-46 long-conversation regression corpus (plan 07-03). Same real-shaped
  // URL families as the short fixtures above, so the SAME site extractor
  // dispatches — a long fixture that quietly fell through to the generic
  // extractor would prove nothing about long-conversation handling.
  //
  // PROVENANCE: these three fixtures are structure-faithful SYNTHETIC long
  // conversations, not captures of real share URLs. Each file's header
  // comment states exactly what is and is not faithful. Plan 07-07's live
  // canary (D-48) cannot reuse these URLs and must source its own.
  'chatgpt-long': 'https://chatgpt.com/share/long-abc-xyz',
  'claude-long': 'https://claude.ai/share/long-xyz',
  'gemini-long': 'https://gemini.google.com/app/long-aaa',

  // Debug session `gemini-code-lang-lost` (2026-09-05). An /app/ URL on
  // purpose: the fixture is the LOGGED-IN shape carrying Gemini's real
  // `<code-block>` markup, a combination that existed nowhere in this corpus —
  // `gemini-share` had the markup but the share shape, `gemini-long` had the
  // app shape but synthetic `<pre><code class="language-…">`.
  'gemini-code': 'https://gemini.google.com/app/moving-average',
};

/**
 * Fixture basename → site key.
 *
 * The `-long` and `-code` corpora reuse each site's URL map entry, site rule
 * and extraction path; only the conversation content differs (length, and
 * code-block markup respectively). Stripping the suffix keeps one code path for
 * all of them, so a variant fixture cannot drift away from the base one's
 * extraction behaviour.
 */
function siteKeyFor(fixtureName: string): string {
  return fixtureName.replace(/-(?:long|code)$/, '');
}

/**
 * Fixture → substring its extracted title must contain.
 *
 * Guards Defuddle's GeminiExtractor.extractTitle fallback, which returns the
 * literal page `<title>` ("Gemini"). Both Gemini fixtures deliberately keep
 * that useless `<title>`, so the assertion only passes when the
 * `h1.conversation-title` pre-pass actually worked.
 */
const EXPECTED_TITLE_SUBSTRING: Record<string, string> = {
  gemini: 'Explain photosynthesis',
  'gemini-long': 'Big-O',
  // Note for whoever adds the next Gemini fixture: `GeminiExtractor.getTitle`
  // does NOT read `h1.conversation-title`. Its chain is page `<title>` (skipped
  // when it contains "Gemini") → `.title-text` → the FIRST `.query-text`,
  // truncated at 50 chars. The two rows above pass because each fixture's h1
  // and its opening question say nearly the same thing. So the expected
  // substring has to come from the opening question.
  'gemini-code': 'moving-average',
};

// Extraction options shared by every fixture — see HERMETICITY above.
const DEFUDDLE_OPTS = { useAsync: false } as const;

const FIXTURES = readdirSync(fixtureDir)
  .filter((f) => f.endsWith('.html'))
  .sort(); // stable ordering for stable .snap file diffs

describe('RULES-03: site-rule snapshots (CI ship-blocker)', () => {
  for (const fixture of FIXTURES) {
    const site = fixture.replace(/\.html$/, '');
    // `-long` fixtures share the site's rule + extraction path (see siteKeyFor).
    const siteKey = siteKeyFor(site);
    it(`${site} pipeline produces stable Markdown`, async () => {
      const html = readFileSync(join(fixtureDir, fixture), 'utf-8');
      const url = URLS[site] ?? `https://${site}.example/test`;

      // G2 (UAT.md, plan 03-12): scope the selector pre-pass to gemini only.
      // The matching built-in rule's contentSelector promotes the conversation
      // body (and `h1.conversation-title`) into the extracted scope, mirroring
      // what production (offscreen `runDefuddle`) does. Other fixtures keep
      // the legacy linkedom path so their plan-02 snapshots remain byte-
      // identical (running pre-pass on arxiv would duplicate `.ltx_abstract`
      // because of nested-selector overlap with `#abs` — out of scope for G2).
      //
      // Parser routing: linkedom does NOT expose `Document.implementation`,
      // which `applySelectorPrePass` requires for the clone step. Use
      // happy-dom only for the pre-passed branch.
      //
      // `applyPreExtractionShims` runs for EVERY fixture, mirroring
      // `runDefuddle`. Each shim probes for its own broken case first, so it is
      // a no-op on the fixtures that predate them — and without it this suite
      // would freeze the pre-fix output of `chatgpt-share` and `gemini-share`
      // as the expected result, turning a ship-blocker into a bug guard.
      const rule = BUILTIN_SITE_RULES.find((r) => r.id === `builtin:${siteKey}`);
      let document: Document;
      if (siteKey === 'gemini' && rule?.contentSelector) {
        const win = new Window({ url });
        win.document.write(html);
        const parsed = win.document as unknown as Document;
        // BEFORE the pre-pass: the Gemini shim creates the
        // `div.conversation-container` elements the rule narrows to.
        applyPreExtractionShims(parsed);
        document = applySelectorPrePass(parsed, rule);
      } else {
        document = parseHTML(html).document as unknown as Document;
        applyPreExtractionShims(document);
      }

      const result = await DefuddleFn(document, url, DEFUDDLE_OPTS);

      const expectedTitle = EXPECTED_TITLE_SUBSTRING[site];
      if (expectedTitle) {
        // G2 (UAT.md): defends against the GeminiExtractor.extractTitle
        // fallback that returns the literal page <title> 'Gemini'. With the
        // contentSelector pre-pass promoting <h1 class="conversation-title">,
        // the extracted title now contains the conversation-specific text.
        expect(result.title).not.toBe('Gemini');
        expect(result.title).toContain(expectedTitle);
      }

      if (site === 'reddit') {
        // quick-260821: the fixture is shaped like production reddit.com
        // (shreddit-post / shreddit-comment) so RedditExtractor's canExtract()
        // actually passes. Before that it was a plain <article>, which failed
        // canExtract() and fell through to generic Defuddle — the row asserted
        // nothing about the extractor it exists to guard.
        expect(result.extractorType).toBe('reddit');
        expect(result.author).toBe('dev_anon');
        expect(result.site).toBe('r/programming');
      }

      const td = buildTurndown();
      const markdown = td.turndown(result.content ?? '');

      if (site === 'claude-share') {
        // Debug session `claude-share-turn-loss`: this fixture's pre-fix output
        // carries every assistant answer TWICE. A snapshot written from that
        // output would freeze the bug as the expected result, so refuse to
        // snapshot anything but the one-copy-per-answer clip.
        expect(markdown.split('def moving_average(').length - 1).toBe(1);
        expect(markdown.split('Initialization is a convention').length - 1).toBe(1);
      }

      expect(markdown).toMatchSnapshot();
    });
  }

  it('Gemini extractor surfaces conversation-specific title (G2 regression gate)', async () => {
    // G2 (UAT.md, plan 03-12): dedicated, focused regression gate.
    // Independently fails if Defuddle's GeminiExtractor stops dispatching
    // on /app/ URLs, OR if the fixture's <h1 class="conversation-title">
    // is removed, OR if the URLS map regresses to /share/. Complements the
    // in-loop snapshot diff with a standalone, fast-failing assertion that
    // only fires for title-extraction reasons (the snapshot can fail for
    // many unrelated body-formatting reasons; this gate has a single
    // signal).
    const html = readFileSync(join(fixtureDir, 'gemini.html'), 'utf-8');
    const url = URLS.gemini!;
    const win = new Window({ url });
    win.document.write(html);
    const rule = BUILTIN_SITE_RULES.find((r) => r.id === 'builtin:gemini');
    expect(rule, 'builtin:gemini rule must exist').toBeDefined();
    const document = applySelectorPrePass(
      win.document as unknown as Document,
      rule!,
    );
    const result = await DefuddleFn(document, url, DEFUDDLE_OPTS);
    expect(result.title).not.toBe('Gemini');
    expect(result.title).toContain('Explain photosynthesis');
  });

  it('extracts fixtures without touching the network (hermeticity gate)', async () => {
    // Fails deterministically if `useAsync: false` is ever dropped: Defuddle's
    // RedditExtractor would fetch old.reddit.com, making the snapshot depend
    // on what a third-party server returns that day.
    const realFetch = globalThis.fetch;
    const attempted: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      attempted.push(String(input));
      throw new Error('network access is not allowed in this test');
    }) as typeof fetch;

    try {
      for (const fixture of FIXTURES) {
        const site = fixture.replace(/\.html$/, '');
        const html = readFileSync(join(fixtureDir, fixture), 'utf-8');
        const url = URLS[site] ?? `https://${site}.example/test`;
        const document = parseHTML(html).document as unknown as Document;
        await DefuddleFn(document, url, DEFUDDLE_OPTS);
      }
    } finally {
      globalThis.fetch = realFetch;
    }

    expect(attempted, `fixtures attempted network calls: ${attempted.join(', ')}`).toEqual([]);
  });

  it('covers all 7 built-in site rules + the 3 long AI-chat fixtures (RULES-03 CI gate)', () => {
    // 7 short site fixtures (RULES-03) + 3 long AI-chat fixtures (D-46,
    // plan 07-03) + `chatgpt-share` and `gemini-share`, the two REAL captures
    // in the corpus, + `gemini-code` (debug session `gemini-code-lang-lost`:
    // the Gemini APP shape carrying real `<code-block>` markup) + `claude-share`
    // (debug session `claude-share-turn-loss`: the real claude.ai share shape
    // with `.font-claude-response` nested in the assistant-message wrapper). A
    // fixture added without a URLS entry would silently fall through to the
    // generic extractor, so this count is deliberately exact.
    expect(FIXTURES.length).toBe(14);

    // The D-46 long-conversation corpus must cover ALL THREE sites (D-43).
    const longFixtures = FIXTURES.filter((f) => f.endsWith('-long.html')).sort();
    expect(longFixtures).toEqual([
      'chatgpt-long.html',
      'claude-long.html',
      'gemini-long.html',
    ]);

    // Sanity: every fixture maps to the URL of a built-in rule via the URLS
    // table, and that URL matches at least one built-in rule's glob.
    const fixtureSites = FIXTURES.map((f) => f.replace(/\.html$/, ''));
    for (const site of fixtureSites) {
      const url = URLS[site];
      expect(url, `fixture ${site} has no URL mapping`).toBeDefined();
      // The URL must match at least one BUILTIN_SITE_RULES glob (via globToRegex)
      // or — for sanity-only sites where the test URL hits a host-specific rule —
      // one of the rule patterns must contain the URL host as a literal substring.
      const matched = BUILTIN_SITE_RULES.some((r) => {
        // re-create a minimal glob test inline to avoid coupling to match.ts
        const escaped = r.urlPattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
        return new RegExp('^' + escaped + '$').test(url!);
      });
      expect(matched, `fixture ${site} URL "${url}" matches no built-in rule`).toBe(true);
    }
  });
});
