// src/lib/templates/interpolator.ts
// D-13: regex-based variable engine (NOT LiquidJS) — MV3 CSP forbids
// dynamic-string-to-code primitives (the Function-constructor form and
// runtime expression evaluation). RESEARCH.md §Pattern 1 (lines 451-493)
// gives the implementation outline.
//
// Graceful failure (D-13):
//   - Unknown variable → empty string (NOT throw)
//   - Unknown filter   → pass value through unchanged (NOT throw)
//
// Variables: 14 total (RESEARCH.md lines 256-273).
// {{readingTime}} = Math.ceil(input.wordCount / 250) — RESEARCH.md Assumption A1.
//
// Tokenizer NOTE: filter args may contain colons inside quoted strings
// (e.g., {{published|date:"YYYY-MM-DDTHH:mm:ss"}}). parseExpr splits on
// the FIRST '|' to peel filters off the chain, then for each filter spec
// splits on the FIRST unquoted ':' so the colon-bearing format string
// stays intact. Surrounding quotes are stripped before invoking the filter.

import { FILTERS } from './filters';
import { localDateString, localDateTimeString } from '@/lib/utils/date';

const PLACEHOLDER_RE = /\{\{([^}]+)\}\}/g;

export interface InterpolatorCtx {
  title: string;
  url: string;
  domain: string;
  author: string;
  published: string;
  date: string;
  datetime: string;
  description: string;
  site: string;
  content: string;
  selection: string;
  tags: string;
  readingTime: string; // pre-computed by buildInterpolatorCtx
  wordCount: string;
}

interface FilterStep {
  name: string;
  arg?: string;
}

export function interpolate(template: string, ctx: InterpolatorCtx): string {
  return template.replace(PLACEHOLDER_RE, (_match, expr: string) => {
    const parsed = parseExpr(expr.trim());
    const varName = parsed.varName;
    const raw = (ctx as unknown as Record<string, string | undefined>)[
      varName
    ];
    if (raw === undefined) return ''; // D-13 unknown variable → ''
    let value = String(raw);
    for (const step of parsed.filters) {
      const fn = FILTERS[step.name];
      value = fn ? fn(value, step.arg) : value; // D-13 unknown filter → passthrough
    }
    return value;
  });
}

interface ParsedExpr {
  varName: string;
  filters: FilterStep[];
}

/**
 * Splits "title|filter1|filter2:\"YYYY-MM-DD\"" into:
 *   { varName: 'title', filters: [{name:'filter1'}, {name:'filter2', arg:'YYYY-MM-DD'}] }
 *
 * Quoted strings inside filter args are preserved verbatim (the colon
 * splitter only fires on UNQUOTED ':'); surrounding quotes on the arg
 * are then stripped before passing to the filter.
 */
function parseExpr(expr: string): ParsedExpr {
  const segments = splitTopLevel(expr, '|');
  const varName = (segments[0] ?? '').trim();
  const filters: FilterStep[] = [];
  for (let i = 1; i < segments.length; i++) {
    const segment = segments[i]!.trim();
    if (!segment) continue;
    const colonIdx = findFirstUnquoted(segment, ':');
    if (colonIdx === -1) {
      filters.push({ name: segment });
    } else {
      const name = segment.slice(0, colonIdx).trim();
      let arg = segment.slice(colonIdx + 1).trim();
      // Strip surrounding double or single quotes
      if (
        (arg.startsWith('"') && arg.endsWith('"')) ||
        (arg.startsWith("'") && arg.endsWith("'"))
      ) {
        arg = arg.slice(1, -1);
      }
      filters.push({ name, arg });
    }
  }
  return { varName, filters };
}

function splitTopLevel(input: string, delim: string): string[] {
  const out: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let buf = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "'" && !inDouble) inSingle = !inSingle;
    if (ch === delim && !inSingle && !inDouble) {
      out.push(buf);
      buf = '';
      continue;
    }
    buf += ch;
  }
  out.push(buf);
  return out;
}

function findFirstUnquoted(input: string, target: string): number {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === target && !inSingle && !inDouble) return i;
  }
  return -1;
}

export interface InterpolatorCtxInput {
  title: string;
  url: string;
  author: string;
  published: string;
  description: string;
  site: string;
  content: string;
  selection: string;
  tags: string;
  wordCount: number;
}

/**
 * Build a 14-key Ctx from caller-supplied raw values. Computes derived
 * variables (domain via URL parse, date/datetime via Date.now,
 * readingTime via Math.ceil(wordCount/250) per RESEARCH A1).
 */
export function buildInterpolatorCtx(
  input: InterpolatorCtxInput,
): InterpolatorCtx {
  const now = new Date();
  return {
    title: input.title,
    url: input.url,
    domain: safeHostname(input.url),
    author: input.author,
    published: input.published,
    date: localDateString(now),
    datetime: localDateTimeString(now),
    description: input.description,
    site: input.site,
    content: input.content,
    selection: input.selection,
    tags: input.tags,
    readingTime: String(Math.ceil(input.wordCount / 250)), // RESEARCH A1
    wordCount: String(input.wordCount),
  };
}

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
