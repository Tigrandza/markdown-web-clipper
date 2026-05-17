import { describe, it, expect } from 'vitest';
import { serializeYaml } from '../../src/lib/yaml/serialize';
import { articleDefaultsFixture } from './fixtures';

describe('serializeYaml — emit shape', () => {
  it('Test 1: scalar with whitespace — quoted per NEEDS_QUOTE_RE \\s class', () => {
    // Plan inconsistency: <behavior> Test 1 prose said "no quotes", but the
    // must_haves T-YAML-02 mitigation requires `\s` in NEEDS_QUOTE_RE (and
    // Pattern 7 line 839 includes it). Round-trip parity (Test 10 NOTE) is
    // the contract, not minimal quoting. See SUMMARY.md Deviations.
    expect(serializeYaml({ title: 'Hello World' })).toContain(
      'title: "Hello World"',
    );
  });

  it("Test 2: empty string per D-16 — author: ''", () => {
    expect(serializeYaml({ author: '' })).toContain("author: ''");
  });

  it('Test 3: colon triggers quoting — title: "Foo: Bar"', () => {
    expect(serializeYaml({ title: 'Foo: Bar' })).toContain(
      'title: "Foo: Bar"',
    );
  });

  it('Test 4: leading digit triggers quoting', () => {
    expect(serializeYaml({ title: '2026 Year in Review' })).toContain(
      'title: "2026 Year in Review"',
    );
  });

  it('Test 5: YAML reserved keyword triggers quoting', () => {
    expect(serializeYaml({ title: 'yes' })).toContain('title: "yes"');
  });

  it('Test 6: inline array per D-20 — tags: [clippings, todo]', () => {
    expect(serializeYaml({ tags: ['clippings', 'todo'] })).toContain(
      'tags: [clippings, todo]',
    );
  });

  it('Test 7: empty array — tags: []', () => {
    expect(serializeYaml({ tags: [] })).toContain('tags: []');
  });

  it('Test 8: array with mixed quoting — only items that need quoting are quoted', () => {
    // 'urgent matter' contains whitespace → must be quoted; 'todo' bare.
    expect(serializeYaml({ tags: ['urgent matter', 'todo'] })).toContain(
      'tags: ["urgent matter", todo]',
    );
  });

  it('Test 9: multi-line description per D-22 — literal block scalar', () => {
    const out = serializeYaml({ description: 'Line one\nLine two' });
    expect(out).toContain('description: |\n  Line one\n  Line two');
  });

  it('Test 10: ISO date string round-trips through parser', () => {
    // RESEARCH note: hyphens trigger NEEDS_QUOTE_RE, so the literal byte
    // output is `created: "2026-05-04"`. The contract is round-trip parity
    // (asserted in the parse.test.ts round-trip suite). Here we just verify
    // the literal byte form per the regex spec.
    expect(serializeYaml({ created: '2026-05-04' })).toContain(
      'created: "2026-05-04"',
    );
  });

  it('Test 11: null vs empty distinction — `a: null` ≠ `b: \'\'`', () => {
    expect(serializeYaml({ a: null })).toContain('a: null');
    expect(serializeYaml({ b: '' })).toContain("b: ''");
  });

  it('Test 12: URL with special chars (T-YAML-02 tampering) — quoted', () => {
    expect(
      serializeYaml({ source: 'https://example.com/path?q=1&r=2' }),
    ).toContain('source: "https://example.com/path?q=1&r=2"');
  });

  it('Test 13: markdown chars in description — quoted scalar', () => {
    // `[`, `#` both trigger NEEDS_QUOTE_RE.
    expect(
      serializeYaml({ description: 'Some [text] with #hashtag' }),
    ).toContain('description: "Some [text] with #hashtag"');
  });

  it('Test 14: full 7-key Article doc — fenced output', () => {
    const out = serializeYaml(articleDefaultsFixture);
    expect(out.startsWith('---\n')).toBe(true);
    expect(out.endsWith('---\n')).toBe(true);
    // All 7 expected keys present.
    for (const key of [
      'title',
      'source',
      'author',
      'published',
      'created',
      'description',
      'tags',
    ]) {
      expect(out).toContain(`${key}:`);
    }
  });

  it('Test 15: T-YAML-02 — title containing newline triggers literal block', () => {
    const out = serializeYaml({ title: 'multi\nline' });
    expect(out).toContain('title: |\n  multi\n  line');
    // Should NOT produce a malformed quoted single-line containing a literal newline.
    expect(out).not.toMatch(/title: "[^"]*\n[^"]*"/);
  });

  it('Test 16: boolean — emitted bare', () => {
    expect(serializeYaml({ published: true })).toContain('published: true');
  });

  it('Test 17: number — emitted bare', () => {
    expect(serializeYaml({ wordCount: 1234 })).toContain('wordCount: 1234');
  });

  it('emits opening and closing `---` fences with trailing newline', () => {
    const out = serializeYaml({ title: 'Hello' });
    expect(out).toBe('---\ntitle: Hello\n---\n');
  });
});
