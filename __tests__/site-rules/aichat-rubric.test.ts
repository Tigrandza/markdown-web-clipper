// @vitest-environment happy-dom
//
// __tests__/site-rules/aichat-rubric.test.ts
//
// REQ-AICHAT-01 / D-43 — the AI-chat shipping bar. chatgpt.com, claude.ai AND
// gemini.google.com must EACH pass the same rubric; a failure on any one site
// blocks the release. This file is that rubric, executed.
//
// Rubric (D-43 + D-44), asserted per site:
//   (a) turn count  — one `## ` heading in the Markdown per conversation turn
//                     present in the fixture DOM
//   (b) headings    — every turn is introduced by a `## ` heading carrying the
//                     right speaker (`## User` / `## <model name>`), in order
//   (c) code        — fenced code blocks keep their language tag (```python)
//   (d) tables      — GFM tables keep their `|` pipes
//   (e) math        — math survives as `$` (inline) / `$$` (block)
//
// PIPELINE UNDER TEST: extract → shapeAiChatTurns → buildTurndown. That is the
// production offscreen order (entrypoints/offscreen/main.ts applies
// `shapeAiChatTurns` to `result.content` before the image pre-pass and
// Turndown), so a passing rubric here means a passing clip in the extension.
//
// RELATIONSHIP TO snapshots.test.ts: the snapshot suite freezes EXACT output
// and fails on any drift; this suite asserts SEMANTIC properties and fails
// only when the clip is actually wrong. Both are needed — a snapshot tells you
// something changed, the rubric tells you whether what changed matters.
//
// happy-dom, not linkedom: `shapeAiChatTurns` parses with `DOMParser`, and
// happy-dom mirrors the offscreen document's DOM semantics (linkedom lacks
// `Document.implementation`, which Defuddle's ConversationExtractor prefers).

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import * as DefuddleNode from 'defuddle/node';
import { buildTurndown } from '../../src/lib/pipeline/turndown';
import { shapeAiChatTurns } from '../../src/lib/site-rules/aichat/headings';
import {
  AI_CHAT_TURN_SELECTORS,
  type AiChatSite,
} from '../../src/lib/site-rules/aichat/turnSelectors';
import { BUILTIN_SITE_RULES } from '../../src/lib/site-rules/builtin';
import { applySelectorPrePass } from '../../src/lib/pipeline/defuddle';
import { applyPreExtractionShims } from '../../src/lib/pipeline/dom-fixups';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const fixtureDir = join(__dirname, '__fixtures__');

// defuddle/node exports an ASYNC FUNCTION (named + default), not a class —
// locked by __tests__/_probe/defuddle-node-shape.test.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DefuddleFn: (doc: Document, url: string, opts?: Record<string, unknown>) => Promise<any> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ((DefuddleNode as any).Defuddle ?? (DefuddleNode as any).default) as any;

interface RubricCase {
  /** Fixture basename, without `.html`. */
  fixture: string;
  /** Site key — drives the URL and the site-rule pre-pass. */
  site: AiChatSite;
  /**
   * Real-shaped URL. Defuddle's ExtractorRegistry dispatches on hostname/path;
   * a synthetic URL would silently fall through to the generic extractor and
   * make the whole rubric meaningless.
   */
  url: string;
  /**
   * Selector counting conversation turns in the ORIGINAL fixture DOM. Mirrors
   * the selector the site's own Defuddle extractor uses, so (a) compares the
   * clip against the page rather than against a hardcoded number that would
   * drift silently when a fixture is edited.
   *
   * Sourced from `AI_CHAT_TURN_SELECTORS` — the SAME constant the weekly live
   * canary (`scripts/ai-chat-canary.ts`, D-48) counts with. If these two ever
   * diverged, the canary could report green against a selector this shipping
   * bar no longer uses.
   */
  turnSelector: string;
  /** Expected `## ` headings, in order (rubric b). */
  expectedSpeakers: string[];
  /** Languages that MUST survive on fenced blocks (rubric c). */
  codeLanguages: string[];
  /** Whether the fixture carries a GFM table (rubric d). */
  expectTable: boolean;
  /** Whether the fixture carries math (rubric e). */
  expectMath: boolean;
}

// NOTE ON `text` AS A LANGUAGE: Defuddle normalises ```text to a bare fence,
// because "text" carries no highlighting information. That is lossless, so
// `text` is never listed in `codeLanguages` — only real languages are.
const CASES: RubricCase[] = [
  {
    fixture: 'chatgpt',
    site: 'chatgpt',
    url: 'https://chatgpt.com/share/abc-xyz',
    turnSelector: AI_CHAT_TURN_SELECTORS.chatgpt,
    expectedSpeakers: ['User', 'ChatGPT', 'User', 'ChatGPT'],
    codeLanguages: [],
    expectTable: false,
    expectMath: false,
  },
  {
    fixture: 'claude',
    site: 'claude',
    url: 'https://claude.ai/share/xyz',
    turnSelector: AI_CHAT_TURN_SELECTORS.claude,
    expectedSpeakers: ['User', 'Claude', 'User', 'Claude'],
    codeLanguages: [],
    expectTable: false,
    expectMath: false,
  },
  {
    fixture: 'gemini',
    site: 'gemini',
    url: 'https://gemini.google.com/app/aaa',
    turnSelector: AI_CHAT_TURN_SELECTORS.gemini,
    expectedSpeakers: ['User', 'Gemini', 'User', 'Gemini'],
    codeLanguages: [],
    expectTable: false,
    expectMath: false,
  },

  // REAL CAPTURE: chatgpt.com's SHARE page, fetched logged-out on 2026-08-22
  // by the D-48 live canary. ChatGPT renders math with KaTeX in HTML-only mode
  // — `.katex-html` glyph spans with NO `.katex-mathml` and no
  // `<annotation encoding="application/x-tex">` — so Defuddle's math
  // standardization had nothing to recover and every formula was deleted
  // outright. The LaTeX survives only in `data-math-source`.
  {
    fixture: 'chatgpt-share',
    site: 'chatgpt',
    url: 'https://chatgpt.com/share/6a896606-1a00-83eb-b458-b107fe0f1b9e',
    turnSelector: AI_CHAT_TURN_SELECTORS.chatgpt,
    expectedSpeakers: ['User', 'ChatGPT', 'User', 'ChatGPT'],
    codeLanguages: [],
    expectTable: true,
    expectMath: true,
  },

  // REAL CAPTURE, not synthetic: gemini.google.com's SHARE page, fetched
  // logged-out on 2026-08-22 by the D-48 live canary. Its DOM is a different
  // shape from the logged-in app the `gemini` fixture above models — no
  // `div.conversation-container`, no `model-response` — which is exactly why
  // the first live canary run clipped it with zero turn headings.
  {
    fixture: 'gemini-share',
    site: 'gemini',
    url: 'https://gemini.google.com/share/9744fd6c6a40',
    turnSelector: AI_CHAT_TURN_SELECTORS.gemini,
    expectedSpeakers: ['User', 'Gemini', 'User', 'Gemini'],
    codeLanguages: ['python'],
    expectTable: true,
    expectMath: false,
  },

  // REAL CAPTURE: claude.ai's SHARE page — the CANARY_CLAUDE_URL conversation,
  // fetched logged-out on 2026-09-28 (debug session `claude-share-turn-loss`,
  // GitHub issue #45). Since 2026-09-22 claude.ai nests `div.font-claude-response`
  // INSIDE `div[data-testid="assistant-message"]`, and BOTH match the claude
  // turn selector: the extractor emitted every answer twice, and a raw
  // `querySelectorAll` count saw 6 turns in a 4-turn conversation. The only
  // claude fixture with that nesting — every other one is synthetic.
  {
    fixture: 'claude-share',
    site: 'claude',
    url: 'https://claude.ai/share/eee7961a-819d-49e9-81af-28a224374270',
    turnSelector: AI_CHAT_TURN_SELECTORS.claude,
    expectedSpeakers: ['User', 'Claude', 'User', 'Claude'],
    codeLanguages: ['python'],
    expectTable: true,
    expectMath: true,
  },

  // Debug session `gemini-code-lang-lost` (2026-09-05): the LOGGED-IN app shape
  // carrying Gemini's real `<code-block>` markup — verbatim wrapper, header
  // label instead of a class. Neither existing Gemini case covered it:
  // `gemini-share` has the real markup in the SHARE shape, `gemini-long` has the
  // app shape with a synthetic `<pre><code class="language-javascript">`. Two
  // languages on purpose, so (c) proves the shim tags every block rather than
  // just the first.
  {
    fixture: 'gemini-code',
    site: 'gemini',
    url: 'https://gemini.google.com/app/moving-average',
    turnSelector: AI_CHAT_TURN_SELECTORS.gemini,
    expectedSpeakers: ['User', 'Gemini', 'User', 'Gemini'],
    codeLanguages: ['python', 'bash'],
    expectTable: false,
    expectMath: false,
  },

  // D-46 long-conversation corpus. These are the cases that actually exercise
  // the FULL rubric — the short fixtures above carry no table, no math and no
  // language-tagged code, so (c)/(d)/(e) only mean something here.
  //
  // PROVENANCE: structure-faithful SYNTHETIC long conversations, not captures
  // of real share URLs. See each fixture's header comment.
  {
    fixture: 'chatgpt-long',
    site: 'chatgpt',
    url: 'https://chatgpt.com/share/long-abc-xyz',
    turnSelector: AI_CHAT_TURN_SELECTORS.chatgpt,
    expectedSpeakers: [
      'User', 'ChatGPT', 'User', 'ChatGPT', 'User',
      'ChatGPT', 'User', 'ChatGPT', 'User', 'ChatGPT',
    ],
    codeLanguages: ['python', 'lua'],
    expectTable: true,
    expectMath: true,
  },
  {
    fixture: 'claude-long',
    site: 'claude',
    url: 'https://claude.ai/share/long-xyz',
    turnSelector: AI_CHAT_TURN_SELECTORS.claude,
    expectedSpeakers: ['User', 'Claude', 'User', 'Claude', 'User', 'Claude', 'User', 'Claude'],
    codeLanguages: ['sql'],
    expectTable: true,
    expectMath: true,
  },
  {
    fixture: 'gemini-long',
    site: 'gemini',
    url: 'https://gemini.google.com/app/long-aaa',
    turnSelector: AI_CHAT_TURN_SELECTORS.gemini,
    expectedSpeakers: ['User', 'Gemini', 'User', 'Gemini', 'User', 'Gemini', 'User', 'Gemini'],
    codeLanguages: ['javascript'],
    expectTable: true,
    expectMath: true,
  },
];

function readFixture(name: string): string {
  return readFileSync(join(fixtureDir, `${name}.html`), 'utf-8');
}

/**
 * Run the production pipeline for one case: extract → shape → Turndown.
 *
 * Mirrors __tests__/site-rules/snapshots.test.ts, including the gemini-only
 * `contentSelector` pre-pass that promotes the conversation body (and
 * `h1.conversation-title`) into the extracted scope — which is what the
 * offscreen `runDefuddle` does in production for a rule carrying a
 * contentSelector.
 */
async function runPipeline(testCase: RubricCase): Promise<string> {
  const html = readFixture(testCase.fixture);
  const win = new Window({ url: testCase.url });
  win.document.write(html);

  let document = win.document as unknown as Document;

  // Mirrors `runDefuddle`: upstream shims run BEFORE the selector pre-pass,
  // and run for EVERY site — chatgpt's rule carries no `contentSelector`, so a
  // shim hidden inside the pre-pass would never fire for it.
  applyPreExtractionShims(document);

  const rule = BUILTIN_SITE_RULES.find((r) => r.id === `builtin:${testCase.site}`);
  if (rule?.contentSelector) {
    document = applySelectorPrePass(document, rule);
  }

  const result = await DefuddleFn(document, testCase.url, {});
  const shaped = shapeAiChatTurns(result.content ?? '');
  return buildTurndown().turndown(shaped);
}

/**
 * Count conversation turns in the untouched fixture DOM.
 *
 * Innermost match wins: a match that CONTAINS another match is a container of
 * turns, not a turn — the capture accumulator's nesting guard (CR-01) and the
 * live canary's `IN_PAGE_COLLECT_FACTS` apply the same rule. claude-share nests
 * `div.font-claude-response` inside `div[data-testid="assistant-message"]`, and
 * both match the claude selector, so a raw `querySelectorAll` count reads 6
 * turns in a 4-turn conversation (debug session `claude-share-turn-loss`).
 */
function countTurns(testCase: RubricCase): number {
  const win = new Window({ url: testCase.url });
  win.document.write(readFixture(testCase.fixture));
  const matches = Array.from(win.document.querySelectorAll(testCase.turnSelector));
  // Document order + a stack of still-open ancestors: one pass finds every container.
  type Match = (typeof matches)[number];
  const containers = new Set<Match>();
  const open: Match[] = [];
  for (const el of matches) {
    while (open.length > 0 && !open[open.length - 1]!.contains(el)) open.pop();
    const ancestor = open[open.length - 1];
    if (ancestor !== undefined) containers.add(ancestor);
    open.push(el);
  }
  return matches.filter((el) => !containers.has(el)).length;
}

/** The ordered `## ` headings of a Markdown document. */
function turnHeadings(markdown: string): string[] {
  return markdown
    .split('\n')
    .filter((line) => line.startsWith('## '))
    .map((line) => line.slice(3).trim());
}

describe('D-43 AI-chat rubric — all three sites must pass', () => {
  for (const testCase of CASES) {
    describe(`${testCase.fixture} (${testCase.site})`, () => {
      it('(a) emits one ## heading per conversation turn', async () => {
        const turns = countTurns(testCase);
        // Non-vacuity guard: if `turnSelector` ever stops matching (a fixture
        // edit, or a DOM shape change), `turns` would fall to 0 and this
        // assertion would pass against an EMPTY clip. Multi-turn is the
        // premise of the whole rubric, so require it explicitly.
        expect(turns).toBeGreaterThan(1);
        expect(turns).toBe(testCase.expectedSpeakers.length);

        const markdown = await runPipeline(testCase);
        expect(turnHeadings(markdown)).toHaveLength(turns);
      });

      it('(a) emits every turn exactly once — no turn repeated under another heading', async () => {
        // Debug session `claude-share-turn-loss`: a nested wrapper made the
        // extractor emit each answer twice. The heading count alone cannot see
        // that class of bug reliably (one copy lost its speaker marker and was
        // glued under the preceding `## User`), so assert it directly: no
        // turn's body may reappear inside another turn's body.
        //
        // The length floor keeps a legitimately short reply ("Yes.") from
        // matching by coincidence inside a longer turn.
        const markdown = await runPipeline(testCase);
        const sections = markdown
          .split(/^## .*$/m)
          .slice(1)
          .map((s) => s.trim());
        for (let j = 0; j < sections.length; j++) {
          if (sections[j]!.length < 40) continue;
          for (let i = 0; i < sections.length; i++) {
            if (i === j) continue;
            expect(
              sections[i]!.includes(sections[j]!),
              `turn ${j + 1} is repeated inside turn ${i + 1}`,
            ).toBe(false);
          }
        }
      });

      it('(b) labels every turn with the right speaker, in order', async () => {
        const markdown = await runPipeline(testCase);
        expect(turnHeadings(markdown)).toEqual(testCase.expectedSpeakers);
      });

      it('(b) opens the clip with a turn heading', async () => {
        const markdown = await runPipeline(testCase);
        const firstLine = markdown.split('\n').find((l) => l.trim() !== '');
        expect(firstLine).toBe(`## ${testCase.expectedSpeakers[0]}`);
      });

      it('(b) carries content under every turn heading', async () => {
        const markdown = await runPipeline(testCase);
        // Split on turn headings; every resulting section must be non-empty.
        const sections = markdown
          .split(/^## .*$/m)
          .slice(1)
          .map((s) => s.trim());
        expect(sections).toHaveLength(testCase.expectedSpeakers.length);
        for (const section of sections) expect(section).not.toBe('');
      });

      it('(b) leaves no bold speaker markers behind', async () => {
        const markdown = await runPipeline(testCase);
        // `**You**` / `**ChatGPT said**` are the pre-shaping markers; if any
        // survive, a turn was missed by shapeAiChatTurns.
        for (const speaker of ['You', 'User', 'ChatGPT', 'Claude', 'Gemini']) {
          expect(markdown).not.toContain(`**${speaker}**`);
          expect(markdown).not.toContain(`**${speaker} said**`);
        }
      });

      it('(c) keeps the language tag on every fenced code block', async () => {
        const markdown = await runPipeline(testCase);
        if (testCase.codeLanguages.length === 0) return;
        for (const language of testCase.codeLanguages) {
          expect(markdown).toContain('```' + language);
        }
      });

      it('(d) keeps table pipes', async () => {
        const markdown = await runPipeline(testCase);
        if (!testCase.expectTable) return;
        const tableRows = markdown
          .split('\n')
          .filter((line) => line.trim().startsWith('|'));
        // header + delimiter + at least one body row
        expect(tableRows.length).toBeGreaterThanOrEqual(3);
        expect(tableRows.some((row) => /^\|\s*[-: |]+\|$/.test(row.trim()))).toBe(
          true,
        );
      });

      it('(e) keeps math as $ / $$', async () => {
        const markdown = await runPipeline(testCase);
        if (!testCase.expectMath) return;
        expect(markdown).toMatch(/\$\$[\s\S]+\$\$/); // block
        expect(markdown).toMatch(/(^|[^$])\$[^$\n]+\$([^$]|$)/); // inline
      });
    });
  }

  it('covers chatgpt, claude AND gemini (D-43 shipping bar)', () => {
    const sites = new Set(CASES.map((c) => c.site));
    expect(sites).toEqual(new Set(['chatgpt', 'claude', 'gemini']));
  });

  it('exercises the full rubric (code + table + math) on all three sites', () => {
    // Guards against the rubric quietly degrading into a turn-count-only
    // check: (c)/(d)/(e) must each be exercised for every site, or a
    // formatting regression on one site would pass unnoticed.
    for (const site of ['chatgpt', 'claude', 'gemini'] as const) {
      const full = CASES.filter(
        (c) =>
          c.site === site &&
          c.codeLanguages.length > 0 &&
          c.expectTable &&
          c.expectMath,
      );
      expect(full.length, `${site} has no full-rubric case`).toBeGreaterThan(0);
    }
  });

  it('keeps every prose chunk of a multi-chunk Claude turn (patch guard)', async () => {
    // claude-long puts several `.standard-markdown` chunks around tool-use
    // collapsibles inside ONE `.font-claude-response`, which is the shape of
    // the upstream first-match-only bug patches/defuddle@0.19.1.patch fixes.
    // claude-multi-chunk.test.ts is the focused repro; this asserts the fix
    // still holds at long-conversation scale, where a dropped chunk is much
    // easier to miss by eye.
    const testCase = CASES.find((c) => c.fixture === 'claude-long')!;
    const markdown = await runPipeline(testCase);

    // Chunk 1 and chunk 2 of the SAME assistant turn, separated in the fixture
    // by a tool-use collapsible.
    expect(markdown).toContain('Selectivity is the fraction of rows');
    expect(markdown).toContain("You can read Postgres's own estimate directly");
    expect(markdown).toContain('FROM pg_stats');

    // Both chunks must land under ONE heading — a dropped chunk would also
    // shift the turn count, but this pins the actual failure mode.
    const secondTurn = markdown.split(/^## /m)[4] ?? '';
    expect(secondTurn).toContain('Selectivity is the fraction of rows');
    expect(secondTurn).toContain("You can read Postgres's own estimate directly");
  });
});
