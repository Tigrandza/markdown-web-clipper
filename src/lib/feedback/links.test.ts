// src/lib/feedback/links.test.ts
// Phase 5 plan-15 Task 1 — source-of-truth feedback links module tests.
// Validates URL shape contracts AND the D-26 two-distinct-forms invariant.
//
// NOTE on the Tally regex: `[A-Za-z0-9_]+` (with underscore) so the
// pre-CWS REPLACE_ME_FEEDBACK / REPLACE_ME_UNINSTALL placeholders the user
// supplied also satisfy the contract. Real Tally form IDs are alphanumeric
// — the looser regex still gates the URL shape (host + /r/ + non-empty
// segment) correctly. The hand-edit before CWS submission stays inside
// the same shape.
//
// Free edition: the mailto support-email contract was removed (Pro-domain
// reference). Only the Tally forms + GitHub issues channels remain.

import { describe, it, expect } from 'vitest';
import {
  FEEDBACK_FORM_URL,
  UNINSTALL_FORM_URL,
  GITHUB_ISSUES_URL,
  buildReportProblemUrl,
  siteFromTabUrl,
  REPORT_ERROR_MAX_CHARS,
} from './links';

const TALLY_URL_SHAPE = /^https:\/\/tally\.so\/r\/[A-Za-z0-9_]+$/;

describe('src/lib/feedback/links.ts', () => {
  it('Test 1: FEEDBACK_FORM_URL is a Tally hosted-form URL', () => {
    expect(typeof FEEDBACK_FORM_URL).toBe('string');
    expect(FEEDBACK_FORM_URL).toMatch(TALLY_URL_SHAPE);
  });

  it('Test 2: UNINSTALL_FORM_URL is a Tally hosted-form URL AND is distinct from FEEDBACK_FORM_URL (D-26)', () => {
    expect(typeof UNINSTALL_FORM_URL).toBe('string');
    expect(UNINSTALL_FORM_URL).toMatch(TALLY_URL_SHAPE);
    expect(UNINSTALL_FORM_URL).not.toBe(FEEDBACK_FORM_URL);
  });

  it('Test 3: GITHUB_ISSUES_URL points at the public free-tier MIT repo', () => {
    expect(GITHUB_ISSUES_URL).toBe(
      'https://github.com/Tigrandza/markdown-web-clipper/issues',
    );
  });
});

// quick-261028-kyp (D-2) — "Report this problem" link builder. Every
// assertion parses through `new URL(u).searchParams` so it does not depend
// on the exact percent-encoding, except the explicit encoding test (R7).
describe('buildReportProblemUrl / siteFromTabUrl (quick-261028-kyp D-2)', () => {
  const params = (u: string) => new URL(u).searchParams;
  const base = (u: string) => {
    const p = new URL(u);
    return `${p.origin}${p.pathname}`;
  };

  it('R1: code wins over message; version, error, site all present', () => {
    const u = buildReportProblemUrl({
      version: '0.10.1',
      code: 'NETWORK',
      message: 'x',
      site: 'example.com',
    });
    expect(base(u)).toBe(FEEDBACK_FORM_URL);
    expect(params(u).get('version')).toBe('0.10.1');
    expect(params(u).get('error')).toBe('NETWORK');
    expect(params(u).get('site')).toBe('example.com');
  });

  it('R2: without a code, every scheme://... token in the message becomes [url]', () => {
    const u = buildReportProblemUrl({
      version: '0.10.1',
      message: 'Failed at https://a.com/p?t=1 and chrome-extension://abc/popup.html',
    });
    expect(params(u).get('error')).toBe('Failed at [url] and [url]');
  });

  it('R3: message is capped at REPORT_ERROR_MAX_CHARS and whitespace collapses', () => {
    expect(REPORT_ERROR_MAX_CHARS).toBe(200);
    const long = buildReportProblemUrl({ version: '1', message: 'a'.repeat(500) });
    expect(params(long).get('error')).toHaveLength(REPORT_ERROR_MAX_CHARS);
    const ws = buildReportProblemUrl({
      version: '1',
      message: '  line one\n\n  line\ttwo   end  ',
    });
    expect(params(ws).get('error')).toBe('line one line two end');
  });

  it('R4: empty values are omitted; all-empty returns the bare form URL', () => {
    const u = buildReportProblemUrl({ version: '0.10.1' });
    expect(params(u).get('version')).toBe('0.10.1');
    expect(params(u).has('error')).toBe(false);
    expect(params(u).has('site')).toBe(false);
    const blank = buildReportProblemUrl({ version: '', code: '  ', message: '   ', site: '' });
    expect(blank).toBe(FEEDBACK_FORM_URL);
    expect(blank).not.toContain('?');
  });

  it('R5: site is dropped unless it is a bare hostname', () => {
    for (const site of ['example.com/path', 'https://example.com/a', 'a.com?x=1', 'a b.com']) {
      const u = buildReportProblemUrl({ version: '1', site });
      expect(params(u).has('site')).toBe(false);
    }
  });

  it('R6: an injected "&site=evil.com" stays inside the error value', () => {
    const u = buildReportProblemUrl({
      version: '1',
      message: 'boom &site=evil.com&version=6.6.6',
      site: 'good.com',
    });
    expect(params(u).getAll('site')).toEqual(['good.com']);
    expect(params(u).getAll('version')).toEqual(['1']);
    expect(params(u).get('error')).toBe('boom &site=evil.com&version=6.6.6');
    const noSite = buildReportProblemUrl({ version: '1', message: 'boom &site=evil.com' });
    expect(params(noSite).getAll('site')).toEqual([]);
  });

  it('R7: spaces encode as %20 (never "+"), a literal "+" round-trips', () => {
    const u = buildReportProblemUrl({ version: '1', message: 'a b+c' });
    expect(u).toContain('error=a%20b%2Bc');
    expect(u).not.toMatch(/error=[^&]*\+/);
    expect(params(u).get('error')).toBe('a b+c');
  });

  it('R8: siteFromTabUrl returns the hostname for http(s) only', () => {
    expect(siteFromTabUrl('https://sub.example.com:8080/p?q=1#h')).toBe('sub.example.com');
    expect(siteFromTabUrl('http://x.org')).toBe('x.org');
    for (const bad of [
      'chrome://extensions',
      'chrome-extension://id/popup.html',
      'file:///Users/me/a.html',
      '',
      'not a url',
    ]) {
      expect(siteFromTabUrl(bad)).toBe('');
    }
  });
});
