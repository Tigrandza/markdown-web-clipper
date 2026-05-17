// __tests__/destinations/obsidianThreshold.test.ts
// D-08 (CONTEXT.md) — 8000-char threshold for obsidian://new fallback decision.
// T-OBSIDIAN-01 — measures FULL encoded URI length, not just raw content.

import { describe, it, expect } from 'vitest';
import { OBSIDIAN_URI_LIMIT, shouldFallback } from '../../src/lib/destinations/obsidianThreshold';

describe('OBSIDIAN_URI_LIMIT', () => {
  it('equals 8000 (D-08 locked value)', () => {
    expect(OBSIDIAN_URI_LIMIT).toBe(8000);
  });
});

describe('shouldFallback', () => {
  it('returns false for short content (≤8k probe)', () => {
    expect(shouldFallback('# Hi\n\nshort body', undefined, undefined)).toBe(false);
  });

  it('returns true for long content (>8k probe)', () => {
    // 15,000 'a' chars → probe length 15,000+ — well over the cap
    expect(shouldFallback('a'.repeat(15000), undefined, undefined)).toBe(true);
  });

  it('edge: probe exactly at the threshold returns false', () => {
    // Prefix `obsidian://new?vault=&file=&content=` is 36 chars.
    // 'a'.repeat(7964) → encoded length 7964 → probe length 8000 → NOT > 8000.
    expect(shouldFallback('a'.repeat(7964), undefined, undefined)).toBe(false);
  });

  it('edge: probe one over the threshold returns true', () => {
    // 'a'.repeat(7965) → probe length 8001 → > 8000 → true.
    expect(shouldFallback('a'.repeat(7965), undefined, undefined)).toBe(true);
  });

  it('vault + file params accumulate toward the cap', () => {
    // 7900 raw 'a's alone with no vault/file → probe 7936 → false. Adding
    // vault + file should push it over 8000.
    expect(shouldFallback('a'.repeat(7964), undefined, undefined)).toBe(false);
    expect(shouldFallback('a'.repeat(7964), 'My Vault', 'Path/To/File')).toBe(true);
  });

  it('special chars expand under percent-encoding', () => {
    // Each '&' becomes '%26' (3 chars) — content of 2700 'a&b' triplets is
    // 8100 raw chars but encodes to far more than 8000.
    expect(shouldFallback('a&b'.repeat(2700), undefined, undefined)).toBe(true);
  });
});
