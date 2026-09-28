// __tests__/site-rules/claude-multi-chunk.test.ts
//
// Regression gate for the claude.ai multi-chunk-drop bug.
//
// Bug shape:
//   Defuddle's ClaudeExtractor (`node_modules/defuddle/dist/extractors/
//   claude.js`) uses `article.querySelector('.standard-markdown')`
//   on each `<div class="font-claude-response">`. `querySelector` returns
//   the FIRST match — so when claude.ai interleaves prose chunks with
//   tool-use collapsibles inside a single assistant turn, only the FIRST
//   .standard-markdown chunk is serialized. Subsequent prose, including the
//   actual long-form answer, is dropped. Still present upstream in 0.19.1.
//
// Fix: `patches/defuddle@0.19.1.patch` replaces the single querySelector
// with `querySelectorAll(...) → concat innerHTML`, with a graceful fallback
// to `serializeHTML(article)` when zero `.standard-markdown` children exist.
// (Carried forward from the original `defuddle@0.18.1.patch`; plan 07-03
// regenerated it against 0.19.1 and added a second hunk for the
// `data-testid="assistant-message"` turn-drop.)
//
// DOM choice — happy-dom NOT linkedom:
//   ConversationExtractor.extract() (defuddle/dist/extractors/_conversation.js)
//   calls `this.document.implementation.createHTMLDocument()`.
//   linkedom does NOT expose `Document.implementation`. Under 0.18.1 that made
//   the extractor throw, and Defuddle silently fell through to its generic
//   article extractor — bypassing the bug surface entirely. 0.19.1 added a
//   `createTemporaryDocument()` DOMParser fallback, so linkedom now reaches
//   the extractor too; happy-dom remains the faithful choice because it
//   exercises the same `implementation.createHTMLDocument` path production
//   uses. Same DOM choice the gemini contentSelector test in
//   __tests__/site-rules/snapshots.test.ts makes for the same reason.
//
// Why this test must keep working:
//   - The patch lives in node_modules; a defuddle minor bump would silently
//     drop the patch if the upstream file shape changed. CI must catch that.
//   - Sentinel-substring assertions (NOT a snapshot) so the test fails
//     ONLY when prose chunks go missing — robust to upstream Markdown
//     formatting drift.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import * as DefuddleNode from 'defuddle/node';
import { buildTurndown } from '../../src/lib/pipeline/turndown';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const fixturePath = join(
  __dirname,
  '__fixtures__',
  'claude-multi-chunk',
  'index.html',
);

// defuddle/node ships a NAMED export `Defuddle` AND a default export — both
// resolve to the same async function per the Wave 0 probe
// (__tests__/_probe/defuddle-node-shape.test.ts). Pick the named export
// first; fall back to default for resilience. Same shape used by
// __tests__/site-rules/snapshots.test.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const DefuddleFn: (doc: Document, url: string, opts?: Record<string, unknown>) => Promise<any> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ((DefuddleNode as any).Defuddle ?? (DefuddleNode as any).default) as any;

describe('ClaudeExtractor multi-chunk regression (patches/defuddle@0.19.1.patch)', () => {
  it('captures every .standard-markdown chunk inside a single .font-claude-response', async () => {
    const html = readFileSync(fixturePath, 'utf-8');
    const url = 'https://claude.ai/chat/e6cc6ea4-1e1e-4bfd-9059-4b543d8dd6f5';

    const win = new Window({ url });
    win.document.write(html);
    const document = win.document as unknown as Document;

    const result = await DefuddleFn(document, url, {});

    const td = buildTurndown();
    const markdown = td.turndown(result.content ?? '');

    // The user's prompt — sanity check: the conversation pipeline still works.
    expect(markdown).toContain('Stripe to accept payments from Armenia');

    // The bug surface: ALL three prose chunks must round-trip into Markdown.
    // Pre-patch defuddle 0.18.1 captures only SENTINEL_ALPHA; the others are
    // dropped because querySelector returns the first match per response.
    expect(markdown).toContain('SENTINEL_ALPHA');
    expect(markdown).toContain('SENTINEL_BETA');
    expect(markdown).toContain('SENTINEL_GAMMA');

    // Confirm the long-form bullet points (from the third chunk) survive
    // — this is the actual user-visible payload that was lost in the bug.
    expect(markdown).toContain('Stripe Atlas');
    expect(markdown).toContain('Paddle');
    expect(markdown).toContain('Lemon Squeezy');
  });
});
