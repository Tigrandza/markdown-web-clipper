// __tests__/destinations/obsidian.test.ts
// D-08 (CONTEXT.md) — 2-variant decision tree (post-quick-260524-t0q):
//   short → obsidian://new
//   long + FSA configured + fsaSavedPath → obsidian://open?file=fsaSavedPath
// Long-clip + no FSA / missing fsaSavedPath: the builder THROWS —
// caller-contract violation. Production callers MUST branch on
// `shouldFallback()` BEFORE invoking the builder (popup pre-prompts
// the picker; SW downgrades to Download). See ClipTab.handleObsidian
// and contextMenus.ts dispatchClip "obsidian" branch.
// T-OBSIDIAN-01 mitigation unchanged: every URI param passes through
// encodeURIComponent; round-trip via `new URL(uri)` parses cleanly.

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

  it('long content + no FSA → throws (caller-contract violation; picker/downgrade is caller responsibility)', () => {
    expect(() =>
      buildObsidianDispatch({
        content: 'a'.repeat(20000),
        vault: 'V',
        file: 'Clippings/A',
        fsaConfigured: false,
      }),
    ).toThrow(/picker dance/i);
  });

  it('long content + fsaConfigured but missing fsaSavedPath → throws (defensive guard)', () => {
    expect(() =>
      buildObsidianDispatch({
        content: 'a'.repeat(20000),
        vault: 'V',
        file: 'Clippings/A',
        fsaConfigured: true,
        // fsaSavedPath omitted intentionally
      }),
    ).toThrow(/fsaSavedPath/);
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

  // Regression: obsidian-opens-nothing-shown (2026-06-20).
  // The short-clip path passed the RAW page title as `file=`. Titles with
  // OS/Obsidian-illegal filename chars (: | * ? " < >) yield a syntactically
  // valid URI that decodes to an ILLEGAL note name → Obsidian focuses but
  // silently creates nothing. The builder MUST sanitize the leaf filename.
  it('short content → sanitizes illegal filename chars in `file` (colon/pipe)', () => {
    const r = buildObsidianDispatch({
      content: '# Hi',
      file: 'Foo: Bar | Site Name',
      fsaConfigured: false,
    });
    const u = new URL(r.uri);
    const decodedFile = u.searchParams.get('file');
    // No raw OS/Obsidian-illegal filename chars survive into the note name.
    expect(decodedFile).not.toMatch(/[/\\:*?"<>|]/);
    // Title text is preserved (chars replaced, not dropped).
    expect(decodedFile).toContain('Foo');
    expect(decodedFile).toContain('Bar');
    expect(decodedFile).toContain('Site Name');
  });

  it('short content → preserves intentional subfolder slashes while sanitizing leaf', () => {
    const r = buildObsidianDispatch({
      content: '# Hi',
      file: 'Clippings/Foo: Bar',
      fsaConfigured: false,
    });
    const u = new URL(r.uri);
    const decodedFile = u.searchParams.get('file');
    // Subfolder separators stay; the colon in the leaf is sanitized away.
    expect(decodedFile).toMatch(/^Clippings\/Foo/);
    expect(decodedFile).not.toContain(':');
  });
});

describe('buildObsidianClipboardUri (P2 Firefox, quick-261031-3nw)', () => {
  it('asks Obsidian to read the note body from the clipboard', async () => {
    const { buildObsidianClipboardUri } = await import('../../src/lib/destinations/obsidian');
    const uri = buildObsidianClipboardUri('A/B: "C"');
    expect(uri.startsWith('obsidian://new?file=')).toBe(true);
    expect(uri.endsWith('&clipboard')).toBe(true);
    expect(uri).not.toContain('content=');
    const parsed = new URL(uri);
    expect(parsed.searchParams.has('clipboard')).toBe(true);
    // Per-segment sanitize keeps the folder split, encode keeps it one param.
    expect(parsed.searchParams.get('file')!.split('/')).toHaveLength(2);
  });

  it('omits the file name when none is known', async () => {
    const { buildObsidianClipboardUri } = await import('../../src/lib/destinations/obsidian');
    expect(buildObsidianClipboardUri()).toBe('obsidian://new?file=&clipboard');
  });
});
