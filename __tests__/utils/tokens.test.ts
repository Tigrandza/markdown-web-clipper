import { describe, it, expect } from 'vitest';
import { estimateTokens } from '../../src/lib/utils/tokens';

describe('estimateTokens', () => {
  it('returns 0 for empty string', () => {
    expect(estimateTokens('')).toBe(0);
  });

  it('returns 1 for 1-3 chars', () => {
    expect(estimateTokens('a')).toBe(1);
    expect(estimateTokens('ab')).toBe(1);
    expect(estimateTokens('abc')).toBe(1);
  });

  it('returns 2 for 5-8 chars', () => {
    expect(estimateTokens('abcde')).toBe(2);
    expect(estimateTokens('abcdefgh')).toBe(2);
  });

  it('matches Math.ceil(length/4)', () => {
    const text = 'a'.repeat(123);
    expect(estimateTokens(text)).toBe(Math.ceil(123 / 4));
  });
});
