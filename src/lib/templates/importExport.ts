// src/lib/templates/importExport.ts
// TMPL-06: OWC (third-party plugin) JSON I/O.
// T-IMPORT-01: 1MB upper bound enforced at the parse boundary
//   (RESEARCH §Security 6).
// T-TMPL-01: Zod .strict() schema parse rejects __proto__ / unknown keys.
// RESEARCH.md §Import UX (lines 939-953): detect unsupported features so
//   user can decide whether to import a template that uses upstream-only
//   features (selectorHtml/replace/markdown/etc.) the v1 engine doesn't
//   implement.

import { TemplateSchema, type Template } from './schema';

const MAX_BYTES = 1024 * 1024; // 1MB

// Unsupported variable forms (v1 — deferred to v1.1/v2 per CONTEXT.md):
const UNSUPPORTED_VAR_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'selectorHtml:', re: /\{\{\s*selectorHtml:/i },
  { name: 'selector:', re: /\{\{\s*selector:/i },
  // schema:@Type is supported as a TRIGGER but not as a VARIABLE — the
  // upstream `{{schema:@Type:field}}` form isn't implemented in v1.
  { name: 'schema-var:', re: /\{\{\s*schema:[^@]/i },
  { name: 'meta:', re: /\{\{\s*meta:/i },
  { name: 'time', re: /\{\{\s*time\s*[}|]/i },
  { name: 'ai:', re: /\{\{\s*ai:/i },
];
const UNSUPPORTED_FILTER_NAMES = new Set([
  'replace',
  'split',
  'join',
  'first',
  'last',
  'slice',
  'markdown',
  'round',
  'unique',
  'remove_html',
]);

export interface ImportResult {
  ok: boolean;
  template?: Template;
  unsupported?: string[];
  error?: string;
}

// T-TMPL-01 defense-in-depth: V8's JSON.parse preserves __proto__ as an
// own enumerable property (it does NOT alter the parsed object's
// prototype chain — JSON parse always produces a fresh Object.prototype-
// chained object). Zod 4's `.strict()` walks `Object.keys` and will not
// flag the `__proto__` own-key. We add an explicit own-key guard so the
// threat-register claim ("rejects unknown keys including __proto__,
// constructor, prototype") holds at the parse boundary.
const FORBIDDEN_OWN_KEYS = ['__proto__', 'constructor', 'prototype'];

export function importTemplateJson(text: string): ImportResult {
  if (new TextEncoder().encode(text).length > MAX_BYTES) {
    return { ok: false, error: 'Template file exceeds 1MB limit' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `Invalid JSON: ${(e as Error).message}` };
  }

  // Reject prototype-pollution payloads BEFORE handing to Zod.
  if (typeof parsed === 'object' && parsed !== null) {
    for (const k of FORBIDDEN_OWN_KEYS) {
      if (Object.prototype.hasOwnProperty.call(parsed, k)) {
        return { ok: false, error: `Forbidden key: ${k}` };
      }
    }
  }

  // T-TMPL-01: untrusted input MUST go through Zod parse (no type assertion).
  const result = TemplateSchema.safeParse(parsed);
  if (!result.success) {
    return {
      ok: false,
      error: result.error.issues.map((i) => i.message).join('; '),
    };
  }
  const template = result.data;
  const unsupported = detectUnsupportedFeatures(template);
  return { ok: true, template, unsupported };
}

export function exportTemplateJson(template: Template): string {
  // Deterministic ordering for round-trip stability:
  const ordered: Record<string, unknown> = {
    id: template.id,
    schemaVersion: template.schemaVersion,
    name: template.name,
    behavior: template.behavior,
    noteNameFormat: template.noteNameFormat,
    path: template.path,
    noteContentFormat: template.noteContentFormat,
    properties: template.properties,
    triggers: template.triggers,
  };
  if (template.imageMode !== undefined) {
    ordered['imageMode'] = template.imageMode;
  }
  return JSON.stringify(ordered, null, 2);
}

/**
 * Return the list of unsupported variable forms and filter names found
 * in the template body. Empty array means nothing flagged. Used by the
 * Options-page import dialog to warn the user before persisting a
 * template that will silently produce empty content for upstream-only
 * features.
 */
export function detectUnsupportedFeatures(template: Template): string[] {
  const seen = new Set<string>();
  const haystack = [
    template.noteNameFormat,
    template.noteContentFormat,
    ...template.properties.map((p) => p.value),
  ].join('\n');

  for (const pat of UNSUPPORTED_VAR_PATTERNS) {
    if (pat.re.test(haystack)) seen.add(pat.name);
  }

  // Filter detection: scan ALL filter names in {{...|filterName...}} and
  // {{...|f1|f2|f3}} chains; flag any that appear in the unsupported set.
  // Regex matches a placeholder once per execution; we then split its
  // body on '|' and inspect every segment beyond the variable name.
  const placeholderRe = /\{\{([^}]+)\}\}/g;
  let m: RegExpExecArray | null;
  while ((m = placeholderRe.exec(haystack)) !== null) {
    const inside = m[1] ?? '';
    const parts = inside.split('|');
    for (let i = 1; i < parts.length; i++) {
      const seg = (parts[i] ?? '').trim();
      // Filter name is everything up to the first ':' (arg) or end
      const colon = seg.indexOf(':');
      const name = (colon === -1 ? seg : seg.slice(0, colon)).trim();
      if (UNSUPPORTED_FILTER_NAMES.has(name)) {
        seen.add(`${name}:`);
      }
    }
  }

  return [...seen];
}
