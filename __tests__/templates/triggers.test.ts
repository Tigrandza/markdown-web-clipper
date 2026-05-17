// Tests for src/lib/templates/triggers.ts (Phase 3 Plan 01 Task 2).
// Three trigger forms: prefix string, /regex/, schema:@Type.
// T-TMPL-02: /regex/ patterns capped at 200 chars.

import { describe, it, expect } from 'vitest';
import {
  triggersMatch,
  triggerSpecificity,
} from '../../src/lib/templates/triggers';

describe('triggersMatch — prefix form', () => {
  it('Test 14: URL starts-with match', () => {
    expect(
      triggersMatch(
        ['https://chatgpt.com/share'],
        'https://chatgpt.com/share/abc',
        [],
      ),
    ).toBe(true);
  });

  it('non-prefix returns false', () => {
    expect(
      triggersMatch(
        ['https://chatgpt.com/share'],
        'https://example.com/',
        [],
      ),
    ).toBe(false);
  });

  it('multiple prefixes — any-match wins', () => {
    expect(
      triggersMatch(
        ['https://x.example/', 'https://y.example/'],
        'https://y.example/page',
        [],
      ),
    ).toBe(true);
  });
});

describe('triggersMatch — /regex/ form', () => {
  it('Test 15: matches when regex tests true', () => {
    const trig = '/^https:\\/\\/.*\\.wikipedia\\.org.*$/';
    expect(
      triggersMatch([trig], 'https://en.wikipedia.org/wiki/X', []),
    ).toBe(true);
  });

  it('does not match when regex tests false', () => {
    const trig = '/^https:\\/\\/.*\\.wikipedia\\.org.*$/';
    expect(triggersMatch([trig], 'https://example.com', [])).toBe(false);
  });

  it('Test 17: /regex/ longer than 200 chars is rejected (T-TMPL-02)', () => {
    const longPattern = '/' + 'a'.repeat(220) + '/';
    expect(longPattern.length).toBeGreaterThan(200);
    // Even if it would otherwise match, length cap returns false
    expect(triggersMatch([longPattern], 'a'.repeat(220), [])).toBe(false);
  });

  it('invalid regex falls through gracefully', () => {
    expect(
      triggersMatch(['/[unclosed/'], 'https://example.com', []),
    ).toBe(false);
  });
});

describe('triggersMatch — schema:@Type form', () => {
  it('Test 16: matches when type present in array', () => {
    expect(
      triggersMatch(
        ['schema:@ScholarlyArticle'],
        'https://arxiv.org/abs/123',
        ['ScholarlyArticle'],
      ),
    ).toBe(true);
  });

  it('does not match when type absent', () => {
    expect(
      triggersMatch(
        ['schema:@ScholarlyArticle'],
        'https://arxiv.org/abs/123',
        ['Article'],
      ),
    ).toBe(false);
  });

  it('matches alongside URL prefix when both present', () => {
    expect(
      triggersMatch(
        ['https://other.com/', 'schema:@Conversation'],
        'https://chatgpt.com/share/x',
        ['Conversation'],
      ),
    ).toBe(true);
  });
});

describe('triggersMatch — empty', () => {
  it('empty triggers array returns false', () => {
    expect(triggersMatch([], 'https://anywhere.com', ['X'])).toBe(false);
  });
});

describe('triggerSpecificity — D-09 tiebreak score', () => {
  it('longer literal text wins over shorter', () => {
    const longer = triggerSpecificity([
      'https://medium.com/@author/specific-post',
    ]);
    const shorter = triggerSpecificity(['https://medium.com/']);
    expect(longer).toBeGreaterThan(shorter);
  });

  it('schema and regex triggers do not contribute to score', () => {
    expect(triggerSpecificity(['schema:@Article'])).toBe(0);
    expect(triggerSpecificity(['/^https:\\/\\/.*$/'])).toBe(0);
  });

  it('empty array yields 0', () => {
    expect(triggerSpecificity([])).toBe(0);
  });
});
