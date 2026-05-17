// Tests for src/lib/templates/importExport.ts (Phase 3 Plan 01 Task 3).
// TMPL-06: Obsidian Web Clipper JSON I/O.
// T-TMPL-01: Zod .strict() rejects __proto__/unknown keys.
// T-IMPORT-01: 1MB cap at parse boundary.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  importTemplateJson,
  exportTemplateJson,
  detectUnsupportedFeatures,
} from '../../src/lib/templates/importExport';
import { articleTemplate } from '../../src/lib/templates/builtin/article';
import { aiChatTemplate } from '../../src/lib/templates/builtin/aiChat';
import type { Template } from '../../src/lib/templates/schema';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtureDir = resolve(__dirname, '__fixtures__');

function readFixture(name: string): string {
  return readFileSync(resolve(fixtureDir, name), 'utf8');
}

describe('exportTemplateJson / importTemplateJson — round-trip (Test 7)', () => {
  it('exports a built-in template and re-imports to deep-equal', () => {
    const exported = exportTemplateJson(articleTemplate);
    const result = importTemplateJson(exported);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    expect(result.template).toEqual(articleTemplate);
  });

  it('round-trip via aiChat preserves trigger array order', () => {
    const exported = exportTemplateJson(aiChatTemplate);
    const result = importTemplateJson(exported);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    expect(result.template!.triggers).toEqual(aiChatTemplate.triggers);
  });
});

describe('importTemplateJson — Zod .strict() rejection (Test 8)', () => {
  it('rejects template with extra unknown top-level key', () => {
    const malicious = JSON.stringify({
      ...articleTemplate,
      extra_unknown_key: 'pwned',
    });
    const result = importTemplateJson(malicious);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected !ok');
    // Zod 4 issue code for strict-mode extra key
    expect(result.error).toBeDefined();
  });

  it('rejects template with __proto__ as own enumerable key', () => {
    // Embed __proto__ as a stringified own property (JSON.parse does NOT
    // promote __proto__ to the prototype chain when it's in JSON text —
    // it lands as an own enumerable property, which Zod .strict() flags).
    const text = `{"id":"x","schemaVersion":"0.1.0","name":"X","behavior":"create","noteNameFormat":"x","path":"x","noteContentFormat":"x","properties":[],"triggers":[],"__proto__":{"polluted":true}}`;
    const result = importTemplateJson(text);
    expect(result.ok).toBe(false);
  });

  it('rejects when JSON is malformed', () => {
    const result = importTemplateJson('{not valid json}');
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected !ok');
    expect(result.error).toMatch(/Invalid JSON/);
  });

  it('rejects when fields are missing', () => {
    const result = importTemplateJson('{"id":"x"}');
    expect(result.ok).toBe(false);
  });
});

describe('importTemplateJson — file-size cap (Test 11, T-IMPORT-01)', () => {
  it('rejects input larger than 1MB', () => {
    // 1.1MB of valid JSON: a 'name' field padded with a long string.
    const huge = 'x'.repeat(1024 * 1024 + 1024);
    const text = JSON.stringify({ ...articleTemplate, name: huge });
    expect(text.length).toBeGreaterThan(1024 * 1024);
    const result = importTemplateJson(text);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected !ok');
    expect(result.error).toMatch(/1MB/);
  });
});

describe('detectUnsupportedFeatures (Test 12)', () => {
  it('returns empty for templates using only supported variables/filters', () => {
    expect(detectUnsupportedFeatures(articleTemplate)).toEqual([]);
    expect(detectUnsupportedFeatures(aiChatTemplate)).toEqual([]);
  });

  it('detects {{selectorHtml:...}} variable form', () => {
    const t: Template = {
      ...articleTemplate,
      noteContentFormat: '{{selectorHtml:.article-body}}',
    };
    const found = detectUnsupportedFeatures(t);
    expect(found.some((s) => s.includes('selectorHtml'))).toBe(true);
  });

  it('detects |markdown filter', () => {
    const t: Template = {
      ...articleTemplate,
      noteContentFormat: '{{content|markdown}}',
    };
    const found = detectUnsupportedFeatures(t);
    expect(found.some((s) => s.includes('markdown'))).toBe(true);
  });

  it('detects |replace, |split, |first inside filter chain', () => {
    const t: Template = {
      ...articleTemplate,
      properties: [
        ...articleTemplate.properties,
        { name: 'munged', value: '{{title|replace:" ":"_"}}', type: 'text' },
        { name: 'first', value: '{{tags|split:","|first}}', type: 'text' },
      ],
    };
    const found = detectUnsupportedFeatures(t);
    expect(found.some((s) => s.includes('replace'))).toBe(true);
    expect(found.some((s) => s.includes('split'))).toBe(true);
    expect(found.some((s) => s.includes('first'))).toBe(true);
  });
});

describe('importTemplateJson — upstream fixture compatibility', () => {
  it('Test 9: chatgpt fixture imports; unsupported features detected', () => {
    const text = readFixture('upstream-chatgpt.json');
    const result = importTemplateJson(text);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    // chatgpt-clipper.json uses selectorHtml / replace / markdown
    expect(result.unsupported!.length).toBeGreaterThan(0);
  });

  it('Test 10: arxiv fixture imports cleanly (no unsupported features)', () => {
    const text = readFixture('upstream-arxiv.json');
    const result = importTemplateJson(text);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    expect(result.unsupported).toEqual([]);
  });

  it('wikipedia fixture imports (uses /regex/ trigger form)', () => {
    const text = readFixture('upstream-wikipedia.json');
    const result = importTemplateJson(text);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected ok');
    // Verify the regex trigger survived
    expect(result.template!.triggers.some((t) => t.startsWith('/'))).toBe(true);
  });
});

describe('exportTemplateJson — deterministic ordering', () => {
  it('emits keys in canonical order', () => {
    const json = exportTemplateJson(articleTemplate);
    const keys = Object.keys(JSON.parse(json));
    // First 8 keys must be in canonical order; trailing imageMode is conditional
    expect(keys.slice(0, 8)).toEqual([
      'id',
      'schemaVersion',
      'name',
      'behavior',
      'noteNameFormat',
      'path',
      'noteContentFormat',
      'properties',
    ]);
  });
});
