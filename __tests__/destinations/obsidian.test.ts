// __tests__/destinations/obsidian.test.ts
// D-08 (CONTEXT.md) — 3-variant fallback decision tree:
//   short → obsidian://new
//   long + FSA configured → obsidian://open?file=fsaSavedPath
//   long + no FSA → obsidian://advanced-uri?clipboard=true
// T-OBSIDIAN-01 mitigation — every URI param passes through encodeURIComponent;
// round-trip via `new URL(uri)` parses cleanly.

import { describe, it, expect } from 'vitest';
import { buildObsidianDispatch } from '../../src/lib/destinations/obsidian';

describe('buildObsidianDispatch', () => {
  it('short content → obsidian://new with all params encoded', () => {
    const r = buildObsidianDispatch({
      content: '# Hi',
      vault: 'V',
      file: 'Clippings/A',
      fsaConfigured: false,
    });
    expect(r.message).toBe('short');
    expect(r.needsClipboardWrite).toBe(false);
    expect(r.uri).toContain('obsidian://new');
    expect(r.uri).toContain('file=Clippings%2FA');
    expect(r.uri).toContain('vault=V');
    expect(r.uri).toContain('content=%23%20Hi'); // '# Hi' encoded
  });

  it('long content + FSA configured → obsidian://open?file=fsaSavedPath', () => {
    const r = buildObsidianDispatch({
      content: 'a'.repeat(20000),
      vault: 'V',
      file: 'Clippings/A',
      fsaConfigured: true,
      fsaSavedPath: 'Clippings/A.md',
    });
    expect(r.message).toBe('fsa-fallback');
    expect(r.needsClipboardWrite).toBe(false);
    expect(r.uri).toMatch(/^obsidian:\/\/open\?file=Clippings%2FA\.md/);
    expect(r.uri).toContain('vault=V');
    // Bytes from the giant content body must NOT appear in the open URI
    expect(r.uri).not.toContain('aaaaaaaaaa');
  });

  it('long content + no FSA → obsidian://advanced-uri?clipboard=true', () => {
    const r = buildObsidianDispatch({
      content: 'a'.repeat(20000),
      vault: 'V',
      file: 'Clippings/A',
      fsaConfigured: false,
    });
    expect(r.message).toBe('clipboard-fallback');
    expect(r.needsClipboardWrite).toBe(true);
    expect(r.uri).toMatch(/^obsidian:\/\/advanced-uri\?clipboard=true/);
    expect(r.uri).toContain('vault=V');
    // Content not embedded in URI — clipboard delivers it
    expect(r.uri).not.toContain('aaaaaaaaaa');
  });

  it('long content + FSA flag but no fsaSavedPath → falls through to clipboard mode', () => {
    // Defensive: if caller signals fsaConfigured:true but didn't write the file,
    // we cannot use obsidian://open — must use clipboard fallback.
    const r = buildObsidianDispatch({
      content: 'a'.repeat(20000),
      vault: 'V',
      file: 'Clippings/A',
      fsaConfigured: true,
      // fsaSavedPath omitted intentionally
    });
    expect(r.message).toBe('clipboard-fallback');
    expect(r.needsClipboardWrite).toBe(true);
  });

  it('T-OBSIDIAN-01 — title with `&` encodes to %26', () => {
    const r = buildObsidianDispatch({
      content: '# A & B',
      fsaConfigured: false,
    });
    expect(r.uri).toContain('%26');
    expect(r.uri).not.toMatch(/&[A-Za-z]+ &/); // no raw `&` inside content param
  });

  it('T-OBSIDIAN-01 — content with newline encodes to %0A', () => {
    const r = buildObsidianDispatch({
      content: 'line1\nline2',
      fsaConfigured: false,
    });
    expect(r.uri).toContain('%0A');
  });

  it('T-OBSIDIAN-01 — vault with `?` encodes to %3F', () => {
    const r = buildObsidianDispatch({
      content: '# Hi',
      vault: 'V?',
      fsaConfigured: false,
    });
    expect(r.uri).toContain('vault=V%3F');
  });

  it('T-OBSIDIAN-01 — round-trip: new URL(uri) parses without error and decodes back to inputs', () => {
    const r = buildObsidianDispatch({
      content: '# Hello & welcome\n\nbody',
      vault: 'My Vault',
      file: 'Clippings/My Article',
      fsaConfigured: false,
    });
    const u = new URL(r.uri);
    expect(u.protocol).toBe('obsidian:');
    expect(u.searchParams.get('vault')).toBe('My Vault');
    expect(u.searchParams.get('file')).toBe('Clippings/My Article');
    expect(u.searchParams.get('content')).toBe('# Hello & welcome\n\nbody');
  });

  it('omits vault= segment when undefined', () => {
    const r = buildObsidianDispatch({
      content: '# Hi',
      file: 'Clippings/A',
      fsaConfigured: false,
    });
    expect(r.uri).not.toContain('vault=');
  });

  it('file slashes preserved as %2F (Obsidian accepts encoded paths)', () => {
    const r = buildObsidianDispatch({
      content: '# Hi',
      file: 'Clippings/Sub/My Article',
      fsaConfigured: false,
    });
    expect(r.uri).toContain('Clippings%2FSub%2FMy%20Article');
  });
});
