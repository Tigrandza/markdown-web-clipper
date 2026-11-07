// scripts/lib/ascii-only-js.ts
//
// P3 Safari: Safari reads an extension's JavaScript as Latin-1 when nothing
// says otherwise (the background page it builds itself has no charset), so
// any non-ASCII character in a bundle breaks it. The first Safari build died
// with `SyntaxError: Invalid character '\u008d'` in background.js before a
// single line ran, which left the popup blank. Rolldown has no ASCII-only
// output option, so the `build:done` hook in wxt.config.ts passes every .js
// file of the Safari output through esbuild with `charset: 'ascii'`. esbuild
// escapes each character the right way for strings, templates (raw parts
// included) and identifiers. It leaves regex literals alone, so what is
// still non-ASCII afterwards sits in a regex (or a comment), where `\uXXXX`
// means the same character, with or without the `u` flag (astral characters
// as a surrogate pair). Only whitespace is minified; the code is otherwise
// unchanged. Files that are already ASCII are left alone.

import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { transformSync } from 'esbuild';

export interface AsciiOnlyResult {
  /** .js files rewritten because they had non-ASCII characters. */
  rewritten: string[];
}

// eslint-disable-next-line no-control-regex
const NON_ASCII = /[^\x00-\x7f]/;
// eslint-disable-next-line no-control-regex
const NON_ASCII_ALL = /[^\x00-\x7f]/g;

/** `\uXXXX` per UTF-16 code unit, so astral characters become a pair. */
function escapeUnits(ch: string): string {
  let out = '';
  for (let i = 0; i < ch.length; i++) {
    out += `\\u${ch.charCodeAt(i).toString(16).padStart(4, '0')}`;
  }
  return out;
}

function jsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return jsFiles(path);
    return name.endsWith('.js') ? [path] : [];
  });
}

/** Make every .js file under `root` pure ASCII. */
export function asciiOnlyJs(root: string): AsciiOnlyResult {
  const rewritten: string[] = [];
  for (const path of jsFiles(root)) {
    const code = readFileSync(path, 'utf8');
    if (!NON_ASCII.test(code)) continue;
    const out = transformSync(code, {
      loader: 'js',
      charset: 'ascii',
      minifyWhitespace: true,
      legalComments: 'inline',
      target: 'esnext',
    }).code.replace(NON_ASCII_ALL, escapeUnits);
    writeFileSync(path, out);
    rewritten.push(path);
  }
  return { rewritten };
}
