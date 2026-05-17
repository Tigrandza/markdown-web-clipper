import { describe, it, expect } from 'vitest';
import { parseAndValidate } from '../../src/lib/yaml/parse';
import { serializeYaml } from '../../src/lib/yaml/serialize';
import { cases } from './fixtures';

describe('parseAndValidate — happy path', () => {
  it('Test 1: round-trips a serialized object', () => {
    const input = { title: 'Hello', tags: ['a'] };
    const out = serializeYaml(input);
    const parsed = parseAndValidate(out);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc).toEqual(input);
  });

  it("Test 2: empty string per D-16 — `author: ''` round-trips", () => {
    const parsed = parseAndValidate("---\nauthor: ''\n---\n");
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc).toEqual({ author: '' });
  });

  it('Test 3: literal block scalar per D-22 — multi-line description', () => {
    const parsed = parseAndValidate(
      '---\ndescription: |\n  Line one\n  Line two\n---\n',
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok)
      expect(parsed.doc).toEqual({ description: 'Line one\nLine two' });
  });

  it('Test 4: inline array', () => {
    const parsed = parseAndValidate('---\ntags: [clippings, todo]\n---\n');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc).toEqual({ tags: ['clippings', 'todo'] });
  });

  it('Test 5: double-quoted scalar', () => {
    const parsed = parseAndValidate('---\ntitle: "Foo: Bar"\n---\n');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc).toEqual({ title: 'Foo: Bar' });
  });

  it('Test 6: null literal', () => {
    const parsed = parseAndValidate('---\nauthor: null\n---\n');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc).toEqual({ author: null });
  });

  it('parses a number literal', () => {
    const parsed = parseAndValidate('---\nwordCount: 1234\n---\n');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc).toEqual({ wordCount: 1234 });
  });

  it('parses true / false literals', () => {
    const parsedT = parseAndValidate('---\npublished: true\n---\n');
    const parsedF = parseAndValidate('---\npublished: false\n---\n');
    expect(parsedT.ok).toBe(true);
    expect(parsedF.ok).toBe(true);
    if (parsedT.ok) expect(parsedT.doc).toEqual({ published: true });
    if (parsedF.ok) expect(parsedF.doc).toEqual({ published: false });
  });

  it("parses double-quoted empty `\"\"` as empty string", () => {
    const parsed = parseAndValidate('---\nauthor: ""\n---\n');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc).toEqual({ author: '' });
  });

  it('parses an array containing a quoted item with whitespace', () => {
    const parsed = parseAndValidate(
      '---\ntags: ["urgent matter", todo]\n---\n',
    );
    expect(parsed.ok).toBe(true);
    if (parsed.ok)
      expect(parsed.doc).toEqual({ tags: ['urgent matter', 'todo'] });
  });

  it('parses an empty inline array', () => {
    const parsed = parseAndValidate('---\ntags: []\n---\n');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc).toEqual({ tags: [] });
  });
});

describe('parseAndValidate — round-trip suite (Test 7)', () => {
  it.each(cases)('round-trips: %s', (_label, input) => {
    const out = serializeYaml(input);
    const parsed = parseAndValidate(out);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc).toEqual(input);
  });
});

describe('parseAndValidate — error reporting', () => {
  it("Test 8: missing opening fence", () => {
    const parsed = parseAndValidate('title: foo\n---\n');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.lineNumber).toBe(1);
      expect(parsed.message).toMatch(/expected '---' fence/i);
    }
  });

  it('Test 9: missing closing fence', () => {
    const parsed = parseAndValidate('---\ntitle: foo\n');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.message).toMatch(/expected '---' fence/i);
  });

  it('Test 10: malformed key (no colon) — body-line 1 (per JSDoc convention)', () => {
    // `---\ntitle foo\n---\n` — fences excluded, body line 1 is `title foo`.
    const parsed = parseAndValidate('---\ntitle foo\n---\n');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.lineNumber).toBe(1);
      expect(parsed.message).toMatch(/expected ':'|missing colon/i);
    }
  });

  it('Test 11: invalid inline array (unterminated)', () => {
    const parsed = parseAndValidate('---\ntags: [unterminated\n---\n');
    expect(parsed.ok).toBe(false);
  });
});

describe('parseAndValidate — W-09 literal-block-scalar boundary newlines', () => {
  // W-09 / 02-REVIEW.md — the report claimed lone boundary newlines
  // (e.g. `'\n'`, `'foo\n'`) would be lost because the parser terminates
  // the block at the first blank line. Empirically the round-trip is
  // CORRECT: the serializer emits `'  '` (2 spaces) for each empty line
  // segment, the parser sees those as indented (`startsWith('  ')`),
  // pushes `''` to blockLines, and the join with `\n` reproduces the
  // original. Locking that behavior with regression fixtures here so a
  // future "optimization" of the empty-line emit doesn't silently break
  // it.
  it('round-trips lone-newline string `\\n` (W-09)', () => {
    const yaml = serializeYaml({ description: '\n' });
    const parsed = parseAndValidate(yaml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc.description).toBe('\n');
  });

  it('round-trips trailing-newline string `foo\\n` (W-09)', () => {
    const yaml = serializeYaml({ description: 'foo\n' });
    const parsed = parseAndValidate(yaml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc.description).toBe('foo\n');
  });

  it('round-trips leading-newline string `\\nfoo` (W-09)', () => {
    const yaml = serializeYaml({ description: '\nfoo' });
    const parsed = parseAndValidate(yaml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc.description).toBe('\nfoo');
  });

  it('round-trips embedded-blank string `foo\\n\\nbar` (W-09)', () => {
    const yaml = serializeYaml({ description: 'foo\n\nbar' });
    const parsed = parseAndValidate(yaml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.doc.description).toBe('foo\n\nbar');
  });

  it('round-trips multi-line strings with content on every line (the canonical path)', () => {
    const cases = [
      'Line one\nLine two',
      'Line one\nLine two\nLine three',
      'Para one\nPara one continued\nPara two\nPara two continued',
    ];
    for (const input of cases) {
      const yaml = serializeYaml({ description: input });
      const parsed = parseAndValidate(yaml);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) expect(parsed.doc.description).toBe(input);
    }
  });
});

describe('parseAndValidate — T-YAML-01 deserialization gadget mitigation', () => {
  it("Test 12: !!python/object tag is NOT deserialized — value is a literal string", () => {
    const parsed = parseAndValidate(
      "---\nauthor: !!python/object 'foo'\n---\n",
    );
    // Disposition: tags carry no semantics. The parser treats `!!python/object 'foo'`
    // as a plain scalar value — NEVER instantiates a Python object or any JS class.
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(typeof parsed.doc.author).toBe('string');
    }
  });

  it('Test 13: anchor (&anchor) is NOT honored — value is a literal string', () => {
    const parsed = parseAndValidate('---\nauthor: &anchor foo\n---\n');
    // Anchors carry no semantics. The parser emits the rhs verbatim as a string.
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(typeof parsed.doc.author).toBe('string');
    }
  });

  it('alias (*alias) is NOT honored — value is a literal string', () => {
    const parsed = parseAndValidate('---\nauthor: *alias\n---\n');
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(typeof parsed.doc.author).toBe('string');
    }
  });
});
