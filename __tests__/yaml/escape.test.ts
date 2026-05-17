import { describe, it, expect } from 'vitest';
import {
  NEEDS_QUOTE_RE,
  escapeDoubleQuotes,
  quoteIfNeeded,
} from '../../src/lib/yaml/escape';

describe('NEEDS_QUOTE_RE', () => {
  it('matches strings containing a colon', () => {
    expect(NEEDS_QUOTE_RE.test('Foo: Bar')).toBe(true);
  });

  it('matches strings containing whitespace', () => {
    expect(NEEDS_QUOTE_RE.test('Hello World')).toBe(true);
  });

  it('matches strings containing braces / brackets / commas', () => {
    expect(NEEDS_QUOTE_RE.test('foo{bar}')).toBe(true);
    expect(NEEDS_QUOTE_RE.test('foo[bar]')).toBe(true);
    expect(NEEDS_QUOTE_RE.test('foo,bar')).toBe(true);
  });

  it('matches strings containing YAML directive sigils & * # ? | < > = ! % @', () => {
    for (const ch of ['&', '*', '#', '?', '|', '<', '>', '=', '!', '%', '@']) {
      expect(NEEDS_QUOTE_RE.test(`x${ch}y`)).toBe(true);
    }
  });

  it('matches strings containing backslash or hyphen', () => {
    expect(NEEDS_QUOTE_RE.test('a\\b')).toBe(true);
    expect(NEEDS_QUOTE_RE.test('2026-05-04')).toBe(true);
  });

  it('matches strings starting with a digit', () => {
    expect(NEEDS_QUOTE_RE.test('2026')).toBe(true);
  });

  it('matches YAML reserved keywords (case-insensitive)', () => {
    for (const kw of ['true', 'false', 'null', 'yes', 'no', 'on', 'off']) {
      expect(NEEDS_QUOTE_RE.test(kw)).toBe(true);
      expect(NEEDS_QUOTE_RE.test(kw.toUpperCase())).toBe(true);
    }
  });

  it('does NOT match plain alphanumeric (no special chars, not a keyword)', () => {
    expect(NEEDS_QUOTE_RE.test('hello')).toBe(false);
    expect(NEEDS_QUOTE_RE.test('plain')).toBe(false);
  });

  // BL-05 / 02-REVIEW.md — `"` was not in the char class, so a value like
  // '"foo"' (literal double-quotes around foo) was emitted bare; the parser
  // then stripped the surrounding `"` and silently lost the quotes.
  it('matches strings containing a double-quote character (BL-05)', () => {
    expect(NEEDS_QUOTE_RE.test('"foo"')).toBe(true);
    expect(NEEDS_QUOTE_RE.test('"foo')).toBe(true);
    expect(NEEDS_QUOTE_RE.test('foo"')).toBe(true);
    expect(NEEDS_QUOTE_RE.test('foo"bar')).toBe(true);
  });
});

describe('escapeDoubleQuotes', () => {
  it('escapes inner double quotes with a backslash', () => {
    expect(escapeDoubleQuotes('say "hi"')).toBe('say \\"hi\\"');
  });

  it('returns the input unchanged when no quotes are present', () => {
    expect(escapeDoubleQuotes('plain')).toBe('plain');
  });
});

describe('quoteIfNeeded', () => {
  it("returns single-quoted empty string for '' (D-16)", () => {
    expect(quoteIfNeeded('')).toBe("''");
  });

  it('returns the value unquoted when no quoting is required', () => {
    expect(quoteIfNeeded('plain')).toBe('plain');
  });

  it('double-quotes when value contains a colon', () => {
    expect(quoteIfNeeded('Foo: Bar')).toBe('"Foo: Bar"');
  });

  it('double-quotes when value starts with a digit', () => {
    expect(quoteIfNeeded('2026 Year')).toBe('"2026 Year"');
  });

  it('double-quotes the YAML keyword "yes"', () => {
    expect(quoteIfNeeded('yes')).toBe('"yes"');
  });

  it('double-quotes "YES" (case-insensitive keyword match)', () => {
    expect(quoteIfNeeded('YES')).toBe('"YES"');
  });

  it('escapes inner double quotes when wrapping', () => {
    expect(quoteIfNeeded('text with "quote"')).toBe(
      '"text with \\"quote\\""',
    );
  });

  // BL-05 / 02-REVIEW.md — `'"foo"'` (literal double-quotes wrapping foo)
  // was emitted bare as `key: "foo"`, and the parser then stripped the
  // YAML-quoting back to `foo`. The fix double-quotes the value with the
  // inner `"` chars escaped so the round-trip preserves the literal quotes.
  it('double-quotes-and-escapes a value wrapped in literal double quotes (BL-05)', () => {
    expect(quoteIfNeeded('"foo"')).toBe('"\\"foo\\""');
  });

  it('double-quotes a value with only a leading double quote (BL-05)', () => {
    expect(quoteIfNeeded('"foo')).toBe('"\\"foo"');
  });

  it('double-quotes a value with only a trailing double quote (BL-05)', () => {
    expect(quoteIfNeeded('foo"')).toBe('"foo\\""');
  });
});
