// src/lib/yaml/parse.ts
// Minimal YAML parser/validator sufficient for round-tripping the 7-key
// Article default doc (TMPL-02 / TMPL-03 / D-16). Phase 3's full template
// engine will replace/extend this; intentionally minimal here.
//
// Supported value forms:
//   - bare scalar (plain string)
//   - double-quoted string (handles inner `\"` escape)
//   - single-quoted string (`''` is the empty-string idiom from D-16)
//   - inline array `[a, b]` with quote-aware comma splitting
//   - literal block scalar `key: |` followed by 2-space-indented lines (D-22)
//   - `null`, `true`, `false`, integer literals
//
// NOT supported: block sequences (`- item`), nested mappings, multi-document
// streams, comments, explicit YAML tags (`!!type`), anchors (`&name`),
// aliases (`*name`).
//
// T-YAML-01 mitigation (Tampering — deserialization gadget):
//   YAML tags (`!!python/object`, `!!js/function`), anchors (`&anchor`), and
//   aliases (`*alias`) carry NO semantics. They are not stripped, not
//   resolved, and not rejected — they fall through to the plain-scalar
//   branch, so the parser returns the rhs verbatim as a string. No JS object
//   is ever instantiated from parser input. Test fixture parse.test.ts
//   enumerates `!!python/object`, `&anchor`, `*alias` and asserts
//   `typeof parsed.doc.author === 'string'` for each.
//
// lineNumber convention (for the D-18 inline-error UI):
//   Body-relative, 1-indexed, EXCLUDING the surrounding `---` fences. So for
//   input `---\ntitle foo\n---\n` the offending body line `title foo` is
//   reported as `lineNumber: 1`. Fence-related errors (missing opening or
//   closing `---`) report `lineNumber: 1` as well — there is no body.
//
// W-06 / 02-REVIEW.md — silent normalizations the parser performs:
//   1. Whitespace after the colon is OPTIONAL on input. Both
//      `key: value` and `key:value` parse identically. The serializer
//      always emits the spaced form, so a user who types `title:foo` and
//      saves it round-trips to `title: foo` — visually different from
//      what they typed.
//   2. The parser splits on the FIRST `:`. A line `foo: bar: baz`
//      parses as key=`foo`, value=`bar: baz` — YAML-correct but
//      surprising for typos. Errors that "happen to parse" wrong don't
//      surface at the D-18 inline-error layer.
//   These normalizations are intentional Phase 2 simplifications; a
//   stricter mode (and key validation) lives in Phase 3's template engine.

export type ParsedValue = string | number | boolean | string[] | null;

export type ParseResult =
  | { ok: true; doc: Record<string, ParsedValue> }
  | { ok: false; lineNumber: number; message: string };

export function parseAndValidate(text: string): ParseResult {
  const rawLines = text.split('\n');

  // Strip a single trailing blank line that comes from a terminal `\n` so we
  // don't mis-detect a missing closing fence.
  const lines: string[] =
    rawLines.length > 0 && rawLines[rawLines.length - 1] === ''
      ? rawLines.slice(0, -1)
      : rawLines;

  // 1. Find opening `---` fence (skip leading blank lines).
  let i = 0;
  while (i < lines.length && (lines[i] ?? '').trim() === '') i++;
  if (i >= lines.length || (lines[i] ?? '').trim() !== '---') {
    return {
      ok: false,
      lineNumber: 1,
      message: "expected '---' fence as first non-blank line",
    };
  }
  i++; // step past opening fence

  const doc: Record<string, ParsedValue> = {};
  let bodyLine = 0; // 1-indexed body line counter for error reporting
  let sawClosing = false;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    bodyLine++;

    if (trimmed === '---') {
      sawClosing = true;
      i++;
      break;
    }

    if (trimmed === '') {
      i++;
      continue;
    }

    // Find FIRST colon — separates key and value.
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      return {
        ok: false,
        lineNumber: bodyLine,
        message: "missing colon: expected ':' separating key and value",
      };
    }

    const key = line.slice(0, colonIdx).trim();
    const rawValue = line.slice(colonIdx + 1).trim();

    if (key === '') {
      return {
        ok: false,
        lineNumber: bodyLine,
        message: 'empty key',
      };
    }

    // Literal block scalar: `key: |` → accumulate subsequent lines that share
    // a 2-space indent prefix.
    if (rawValue === '|') {
      const blockLines: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const blockLine = lines[j] ?? '';
        if (blockLine.trim() === '---') break;
        if (blockLine.startsWith('  ')) {
          blockLines.push(blockLine.slice(2));
          j++;
          continue;
        }
        if (blockLine.trim() === '') {
          // blank line ends the block per YAML 1.2 (we don't allow embedded
          // blanks in the minimal Article scope)
          break;
        }
        // Non-indented, non-fence, non-blank — block ends here.
        break;
      }
      doc[key] = blockLines.join('\n');
      i = j;
      // bodyLine catches up to the lines we consumed.
      bodyLine += blockLines.length;
      continue;
    }

    const valueResult = parseScalarOrArray(rawValue);
    if (!valueResult.ok) {
      return {
        ok: false,
        lineNumber: bodyLine,
        message: valueResult.message,
      };
    }
    doc[key] = valueResult.value;
    i++;
  }

  if (!sawClosing) {
    return {
      ok: false,
      lineNumber: Math.max(1, bodyLine),
      message: "expected '---' fence to close the document",
    };
  }

  return { ok: true, doc };
}

interface ScalarOk {
  ok: true;
  value: ParsedValue;
}
interface ScalarErr {
  ok: false;
  message: string;
}

function parseScalarOrArray(raw: string): ScalarOk | ScalarErr {
  // Empty rhs → null (per YAML 1.2; we never emit this form ourselves but
  // accept it defensively).
  if (raw === '') return { ok: true, value: null };

  // Inline array `[...]`
  if (raw.startsWith('[')) {
    if (!raw.endsWith(']')) {
      return { ok: false, message: 'unterminated inline array' };
    }
    const inner = raw.slice(1, -1).trim();
    if (inner === '') return { ok: true, value: [] };
    const items = quoteAwareSplit(inner);
    if (items === null) {
      return { ok: false, message: 'malformed inline array (unterminated quote)' };
    }
    const parsed: string[] = [];
    for (const item of items) {
      const t = item.trim();
      // Each array item is a string scalar (Phase 2 scope).
      parsed.push(unquoteScalar(t));
    }
    return { ok: true, value: parsed };
  }

  // Single-quoted string. Phase 2 only emits `''` (empty); we accept the
  // general `'...'` form too.
  if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
    return { ok: true, value: raw.slice(1, -1) };
  }

  // Double-quoted string. Unescape `\"` back to `"`.
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    return { ok: true, value: raw.slice(1, -1).replace(/\\"/g, '"') };
  }

  // Literal tokens (case-sensitive — we emit lowercase).
  if (raw === 'null') return { ok: true, value: null };
  if (raw === 'true') return { ok: true, value: true };
  if (raw === 'false') return { ok: true, value: false };

  // Integer literal (no float support in Phase 2 scope).
  if (/^-?\d+$/.test(raw)) {
    return { ok: true, value: Number.parseInt(raw, 10) };
  }

  // Plain scalar — including `!!tag`, `&anchor`, `*alias` which we
  // INTENTIONALLY do not interpret (T-YAML-01 mitigation).
  return { ok: true, value: raw };
}

/**
 * Split a comma-separated list while respecting `'...'` and `"..."` quoted
 * spans. Returns null if a quote is unterminated.
 */
function quoteAwareSplit(s: string): string[] | null {
  const out: string[] = [];
  let current = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && inDouble && i + 1 < s.length) {
      // Preserve escape sequence intact (handled later by unquoteScalar).
      current += c + s[i + 1];
      i++;
      continue;
    }
    if (c === "'" && !inDouble) {
      inSingle = !inSingle;
      current += c;
      continue;
    }
    if (c === '"' && !inSingle) {
      inDouble = !inDouble;
      current += c;
      continue;
    }
    if (c === ',' && !inSingle && !inDouble) {
      out.push(current);
      current = '';
      continue;
    }
    current += c;
  }
  if (inSingle || inDouble) return null;
  out.push(current);
  return out;
}

/** Strip one layer of `'...'` or `"..."` from an array item, unescaping `\"` for double-quoted. */
function unquoteScalar(s: string): string {
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1);
  }
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return s.slice(1, -1).replace(/\\"/g, '"');
  }
  return s;
}
