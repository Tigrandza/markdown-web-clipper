// @vitest-environment happy-dom
//
// Unit tests for `shapeAiChatTurns` (D-44 — `##` heading per turn).
//
// happy-dom, not the default `node` environment: the transform parses string
// input with `DOMParser`, which only exists in a DOM environment. happy-dom
// also mirrors the offscreen document's DOM semantics (the production caller).
//
// These tests exercise the transform in ISOLATION on hand-written markup that
// mirrors what Defuddle's ConversationExtractor emits after its nested
// re-parse (flat `<p><strong>Speaker</strong></p>` + `<hr>` separators).
// End-to-end coverage against real fixtures lives in
// __tests__/site-rules/aichat-rubric.test.ts.

import { describe, it, expect } from 'vitest';
import { shapeAiChatTurns } from '../headings';

/** Extractor-shaped markup: bold speaker paragraphs split by `<hr>`. */
const CONVERSATION = `
<p><strong>You</strong></p>
<p>What is the chain rule?</p>
<hr>
<p><strong>Claude</strong></p>
<p>It differentiates composite functions.</p>
<hr>
<p><strong>You</strong></p>
<p>And higher-order chains?</p>
<hr>
<p><strong>Claude</strong></p>
<p>Apply it recursively.</p>
`;

describe('shapeAiChatTurns (D-44 headings-per-turn)', () => {
  it('inserts one h2 per conversation turn', () => {
    const out = shapeAiChatTurns(CONVERSATION);
    const headings = out.match(/<h2>/g) ?? [];
    expect(headings).toHaveLength(4);
  });

  it('labels the human side "User" and keeps the model name verbatim', () => {
    const out = shapeAiChatTurns(CONVERSATION);
    expect(out).toContain('<h2>User</h2>');
    expect(out).toContain('<h2>Claude</h2>');
    // The original bold speaker markers are gone — replaced, not duplicated.
    expect(out).not.toContain('<strong>You</strong>');
    expect(out).not.toContain('<strong>Claude</strong>');
  });

  it('preserves turn order and turn content', () => {
    const out = shapeAiChatTurns(CONVERSATION);
    const order = (out.match(/<h2>([^<]+)<\/h2>/g) ?? []).map((h) =>
      h.replace(/<\/?h2>/g, ''),
    );
    expect(order).toEqual(['User', 'Claude', 'User', 'Claude']);
    expect(out).toContain('What is the chain rule?');
    expect(out).toContain('It differentiates composite functions.');
    expect(out).toContain('And higher-order chains?');
    expect(out).toContain('Apply it recursively.');
  });

  it('drops the now-redundant <hr> separator above each heading', () => {
    const out = shapeAiChatTurns(CONVERSATION);
    expect(out).not.toContain('<hr>');
  });

  it('normalises every human-side alias to "User"', () => {
    for (const alias of ['You', 'user', 'ME']) {
      const out = shapeAiChatTurns(`<p><strong>${alias}</strong></p><p>hi</p>`);
      expect(out).toContain('<h2>User</h2>');
    }
  });

  it('keeps an arbitrary model name as the heading (D-44 "or model name")', () => {
    const out = shapeAiChatTurns(
      '<p><strong>You</strong></p><p>hi</p><hr><p><strong>Gemini 2.5 Pro</strong></p><p>hello</p>',
    );
    expect(out).toContain('<h2>Gemini 2.5 Pro</h2>');
  });

  // A model answer that structures itself with `##` collides head-on with the
  // turn headings: both land at level 2 and become indistinguishable, so the
  // clip no longer folds by turn (D-44's whole point) and an outline shows
  // phantom turns. Measured on a live 24-turn chatgpt.com conversation
  // 2026-08-22 — 24 turns produced 32 `## ` lines, the extra eight being the
  // model's own "## Option 1: …" sections.
  it('demotes headings inside a turn so `##` means "turn" and nothing else', () => {
    const withSections = [
      '<p><strong>You</strong></p>',
      '<p>Compare the options.</p>',
      '<hr>',
      '<p><strong>ChatGPT</strong></p>',
      '<h2>Option 1: keep rows</h2>',
      '<p>First.</p>',
      '<h3>Trade-offs</h3>',
      '<p>Second.</p>',
    ].join('\n');

    const out = shapeAiChatTurns(withSections);

    // Exactly the two turn headings survive at level 2.
    expect(out.match(/<h2>/g) ?? []).toHaveLength(2);
    expect(out).toContain('<h2>User</h2>');
    expect(out).toContain('<h2>ChatGPT</h2>');
    // The model's own structure survives, one level deeper.
    expect(out).toContain('Option 1: keep rows');
    expect(out).toMatch(/<h3>Option 1: keep rows<\/h3>/);
    expect(out).toMatch(/<h4>Trade-offs<\/h4>/);
  });

  it('clamps demotion at h6 rather than emitting an invalid h7', () => {
    const deep = [
      '<p><strong>You</strong></p>',
      '<p>Go deep.</p>',
      '<hr>',
      '<p><strong>ChatGPT</strong></p>',
      '<h5>five</h5>',
      '<h6>six</h6>',
    ].join('\n');

    const out = shapeAiChatTurns(deep);
    expect(out).toMatch(/<h6>five<\/h6>/);
    expect(out).toMatch(/<h6>six<\/h6>/);
    expect(out).not.toContain('<h7');
  });

  it('leaves headings alone when the markup is not conversation-shaped', () => {
    // A plain article must pass through untouched — no turns, no demotion.
    const article = '<h2>An article section</h2><p>Body.</p>';
    expect(shapeAiChatTurns(article)).toBe(article);
  });

  it('is idempotent — a second pass changes nothing', () => {
    const once = shapeAiChatTurns(CONVERSATION);
    const twice = shapeAiChatTurns(once);
    expect(twice).toBe(once);
  });

  it('strips a trailing colon from the speaker label', () => {
    const out = shapeAiChatTurns('<p><strong>ChatGPT:</strong></p><p>hi</p>');
    expect(out).toContain('<h2>ChatGPT</h2>');
  });

  it('strips ChatGPT\'s "said" suffix from sr-only-derived labels', () => {
    // Defuddle's ChatGPTExtractor reads the author from `h6.sr-only`
    // ("You said:" / "ChatGPT said:") and only removes the colon.
    const out = shapeAiChatTurns(
      '<p><strong>You said</strong></p><p>q</p><hr><p><strong>ChatGPT said</strong></p><p>a</p>',
    );
    expect(out).toContain('<h2>User</h2>');
    expect(out).toContain('<h2>ChatGPT</h2>');
    expect(out).not.toContain('said');
  });

  describe('false-positive discipline', () => {
    it('leaves a fully-bold paragraph mid-turn alone', () => {
      // Bold-only, but NOT at a turn boundary (no <hr> before it, not first).
      const out = shapeAiChatTurns(
        '<p><strong>You</strong></p><p>intro</p><p><strong>Important warning.</strong></p>',
      );
      expect(out).toContain('<strong>Important warning.</strong>');
      expect(out.match(/<h2>/g) ?? []).toHaveLength(1);
    });

    it('ignores a paragraph mixing bold with other prose', () => {
      const out = shapeAiChatTurns('<p><strong>You</strong> said this</p>');
      expect(out).not.toContain('<h2>');
    });

    it('ignores a bold run longer than a plausible speaker label', () => {
      const long = 'x'.repeat(80);
      const out = shapeAiChatTurns(`<p><strong>${long}</strong></p>`);
      expect(out).not.toContain('<h2>');
    });

    it('leaves generic (non-conversation) article markup untouched', () => {
      const article = '<h1>Title</h1><p>Body text.</p><p>More body text.</p>';
      expect(shapeAiChatTurns(article)).toBe(article);
    });
  });

  describe('safety (T-07-03-01 — untrusted page DOM)', () => {
    it('renders a markup-bearing speaker label as inert text', () => {
      const out = shapeAiChatTurns(
        '<p><strong>&lt;img src=x onerror=alert(1)&gt;</strong></p><p>hi</p>',
      );
      // Escaped into the heading's text, never re-parsed into a live element.
      expect(out).toContain('<h2>');
      expect(out).not.toContain('<img');
      expect(out).toContain('&lt;img');
    });
  });

  describe('input handling', () => {
    it('accepts a Document without mutating it', () => {
      const doc = new DOMParser().parseFromString(
        `<html><body>${CONVERSATION}</body></html>`,
        'text/html',
      );
      const before = doc.body.innerHTML;
      const out = shapeAiChatTurns(doc);

      expect(out).toContain('<h2>User</h2>');
      // Caller's Document is untouched — same invariant applySelectorPrePass holds.
      expect(doc.body.innerHTML).toBe(before);
    });

    it('returns empty string for a Document with no body', () => {
      expect(shapeAiChatTurns({} as unknown as Document)).toBe('');
    });

    it('returns empty-ish input unchanged', () => {
      expect(shapeAiChatTurns('')).toBe('');
    });
  });
});
