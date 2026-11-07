// P3 Safari — ascii-only-js: Safari reads extension JS as Latin-1, so the
// Safari build must be pure ASCII and still mean exactly the same code.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asciiOnlyJs } from './ascii-only-js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ascii-only-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Evaluate a module body that assigns `out` and return it. */
function evalOut(code: string): unknown {
  return new Function(`${code}; return out;`)();
}

describe('asciiOnlyJs', () => {
  it('escapes strings, templates, regexes and astral characters without changing behavior', () => {
    const src = [
      'const re = /[⁠​‍]/g;',
      'const s = "café \u{1F600}";',
      'const t = `ˋ${1}`;',
      'const out = [s, t, "a​b".replace(re, ""), /\u{1F600}/u.test("\u{1F600}"), s.length];',
    ].join('\n');
    const file = join(dir, 'a.js');
    writeFileSync(file, src);
    const before = evalOut(src);
    const { rewritten } = asciiOnlyJs(dir);
    const after = readFileSync(file, 'utf8');
    expect(rewritten).toEqual([file]);
    expect(after).toMatch(/^[\x00-\x7f]*$/);
    expect(evalOut(after)).toEqual(before);
  });

  it('leaves ASCII-only files and non-js files alone, and walks subfolders', () => {
    mkdirSync(join(dir, 'chunks'));
    writeFileSync(join(dir, 'plain.js'), 'const out = 1;');
    writeFileSync(join(dir, 'chunks', 'x.js'), 'const out = "é";');
    writeFileSync(join(dir, 'page.html'), '<p>é</p>');
    const { rewritten } = asciiOnlyJs(dir);
    expect(rewritten).toEqual([join(dir, 'chunks', 'x.js')]);
    expect(readFileSync(join(dir, 'plain.js'), 'utf8')).toBe('const out = 1;');
    expect(readFileSync(join(dir, 'page.html'), 'utf8')).toBe('<p>é</p>');
  });
});
