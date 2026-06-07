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
