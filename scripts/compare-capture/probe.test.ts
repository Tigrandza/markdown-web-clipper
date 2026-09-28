import { describe, it, expect } from 'vitest';
import { rawFileName, probeOutput, excerpt } from './probe';
import { CASES, CLIPPERS } from './cases';

describe('rawFileName', () => {
  it('joins case id and clipper with a double dash', () => {
    expect(rawFileName('wikipedia-periodic-table', 'marksnip')).toBe('wikipedia-periodic-table--marksnip.md');
  });
});

describe('probeOutput', () => {
  const probes = [
    { id: 'gfm-table', label: 'GFM table', pattern: /^\|[^\n]*\|\s*\n\|\s*:?-+/m, expect: true },
    { id: 'raw-html', label: 'No raw HTML table', pattern: /<t(able|d|r)\b/i, expect: false },
  ];
  it('passes a clean GFM table', () => {
    const md = '| a | b |\n|---|---|\n| 1 | 2 |\n';
    expect(probeOutput(md, probes)).toEqual({ 'gfm-table': true, 'raw-html': true });
  });
  it('fails when HTML leaked and no table was produced', () => {
    const md = '<table><tr><td>1</td></tr></table>';
    expect(probeOutput(md, probes)).toEqual({ 'gfm-table': false, 'raw-html': false });
  });
});

describe('probeOutput with ignoreFences', () => {
  it('does not count HTML that only appears inside a fenced block', () => {
    const md = 'text\n\n```html\n<pre><code>x</code></pre>\n```\n\nmore';
    const probes = [{ id: 'no-raw-pre', label: 'No raw <pre>', pattern: /<pre\b/i, expect: false, ignoreFences: true }];
    expect(probeOutput(md, probes)).toEqual({ 'no-raw-pre': true });
    expect(probeOutput(md + '\n<pre>leak</pre>', probes)).toEqual({ 'no-raw-pre': false });
  });
});

describe('excerpt', () => {
  const md = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
  it('returns lines around the anchor, case-insensitive', () => {
    const r = excerpt(md, 'LINE 20', 2, 3);
    expect(r.found).toBe(true);
    expect(r.text).toBe('line 18\nline 19\nline 20\nline 21\nline 22\nline 23');
  });
  it('falls back to the head of the file when the anchor is missing', () => {
    const r = excerpt(md, 'nowhere', 1, 2);
    expect(r.found).toBe(false);
    expect(r.text).toBe('line 0\nline 1\nline 2\nline 3');
  });
});

describe('CASES', () => {
  it('has five cases with unique ids and at least one probe each', () => {
    expect(CASES).toHaveLength(5);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(5);
    for (const c of CASES) expect(c.probes.length).toBeGreaterThan(0);
  });
  it('lists three clippers', () => {
    expect(CLIPPERS).toEqual(['obsidian-web-clipper', 'marksnip', 'clipper']);
  });
});
