// src/lib/images/buildImageRefs.test.ts
//
// Unit tests for the shared buildImageRefs helper extracted in Phase 4
// 04-REVIEW.md CR-01 fix. Documents the contract that BOTH the popup
// single-clip path AND the SW batch path now share.

import { describe, it, expect } from 'vitest';
import { buildImageRefs } from './buildImageRefs';
import type { ImageMapEntry } from './turndownRule';

describe('buildImageRefs', () => {
  it('returns an empty array for an empty imageMap', () => {
    expect(buildImageRefs({})).toEqual([]);
  });

  it('returns an empty array for an undefined imageMap (SW batch path safety)', () => {
    expect(buildImageRefs(undefined)).toEqual([]);
  });

  it('round-trips filename-bearing entries (filename only)', () => {
    const map: Record<string, ImageMapEntry> = {
      'https://example.com/a.jpg': { filename: 'a.jpg' },
      'https://example.com/b.png': { filename: 'b.png' },
    };
    const refs = buildImageRefs(map);
    expect(refs).toEqual([
      { url: 'https://example.com/a.jpg', filename: 'a.jpg' },
      { url: 'https://example.com/b.png', filename: 'b.png' },
    ]);
  });

  it('round-trips base64 entries alongside filename', () => {
    const map: Record<string, ImageMapEntry> = {
      'https://example.com/a.jpg': {
        filename: 'a.jpg',
        base64: 'data:image/jpeg;base64,AAAA',
      },
    };
    const refs = buildImageRefs(map);
    expect(refs).toEqual([
      {
        url: 'https://example.com/a.jpg',
        filename: 'a.jpg',
        base64: 'data:image/jpeg;base64,AAAA',
      },
    ]);
  });

  it('filters entries that lack a filename (reference / skip mode entries)', () => {
    const map: Record<string, ImageMapEntry> = {
      'https://example.com/a.jpg': { filename: 'a.jpg' },
      'https://example.com/no-filename.png': {}, // reference / skip mode
    };
    const refs = buildImageRefs(map);
    expect(refs).toEqual([
      { url: 'https://example.com/a.jpg', filename: 'a.jpg' },
    ]);
  });

  it('filters error entries (cap / fetch / oversize)', () => {
    const map: Record<string, ImageMapEntry> = {
      'https://example.com/ok.jpg': { filename: 'ok.jpg' },
      'https://example.com/cap.jpg': { error: 'cap' },
      'https://example.com/fetch.jpg': { error: 'fetch' },
      'https://example.com/oversize.jpg': { error: 'oversize' },
    };
    const refs = buildImageRefs(map);
    expect(refs).toEqual([
      { url: 'https://example.com/ok.jpg', filename: 'ok.jpg' },
    ]);
  });
});
