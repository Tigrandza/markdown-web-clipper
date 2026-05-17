import { describe, it, expect } from 'vitest';
import { sanitizeFilename } from '../../src/lib/utils/filename';

describe('sanitizeFilename', () => {
  it('replaces unsafe chars / \\ : * ? " < > | with -', () => {
    expect(sanitizeFilename('a/b\\c:d*e?f"g<h>i|j')).toBe('a-b-c-d-e-f-g-h-i-j');
  });

  it('strips null bytes and ASCII control chars', () => {
    expect(sanitizeFilename('foo\x00bar\x01baz')).toBe('foo-bar-baz');
  });

  it('collapses path-traversal sequences', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('-.-etc-passwd');
  });

  it('removes leading and trailing dots and spaces', () => {
    expect(sanitizeFilename('. foo .')).toBe('foo');
  });

  it('truncates to 200 characters', () => {
    const long = 'x'.repeat(500);
    expect(sanitizeFilename(long).length).toBeLessThanOrEqual(200);
  });

  it('replaces Windows reserved names with clipped-page', () => {
    for (const name of ['CON', 'prn', 'AUX', 'nul', 'COM1', 'lpt9']) {
      expect(sanitizeFilename(name)).toBe('clipped-page');
    }
  });

  it('returns clipped-page when input sanitizes to empty', () => {
    expect(sanitizeFilename('////')).toBe('clipped-page');
    expect(sanitizeFilename('....')).toBe('clipped-page');
  });

  it('handles real-world page titles', () => {
    expect(
      sanitizeFilename('Wikipedia: 2024 Year in Review | Free Encyclopedia')
    ).toBe('Wikipedia- 2024 Year in Review - Free Encyclopedia');
  });
});
