// __tests__/destinations/vault.test.ts
// Coverage:
//   - Permission gate translation (PermissionOutcome → SaveError code)
//   - Happy-path: writes Clippings/<safe-title>.md
//   - D-09 collision suffix; .md and attachments folder paired
//   - T-FSA-01: path-traversal title sanitized via sanitizeFilename
//   - Image writes land in attachments/<slug>/
//   - D-35 / Pitfall 10: orphan deletion BEFORE writes; only files NOT in
//     the new image set are removed
//   - T-FSA-04: orphan cleanup never enumerates the vault root or Clippings

import { describe, it, expect, vi } from 'vitest';
import { saveToVault } from '../../src/lib/destinations/vault';

type WritableMock = {
  writes: unknown[];
  write: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
};

type FileMock = {
  // Mirrors the WICG FileSystemHandle.kind discriminator. The BL-04 fix in
  // saveToVault now reads `handle.kind` to skip subdirectories during the
  // orphan-cleanup loop, so the mock MUST surface it the same way the real
  // browser does (`'file'` | `'directory'`).
  kind: 'file';
  createWritable: ReturnType<typeof vi.fn>;
  _writable: WritableMock;
};

interface DirMock {
  // Same WICG discriminator — see FileMock.kind. The orphan-cleanup loop
  // discriminates against `'directory'` to preserve user-dropped subfolders
  // inside attachments/<slug>/ (BL-04 / 02-REVIEW.md).
  kind: 'directory';
  name: string;
  queryPermission: ReturnType<typeof vi.fn>;
  requestPermission: ReturnType<typeof vi.fn>;
  getDirectoryHandle: ReturnType<typeof vi.fn>;
  getFileHandle: ReturnType<typeof vi.fn>;
  removeEntry: ReturnType<typeof vi.fn>;
  // entries() yields a union of file + directory handles to match the real
  // FileSystemDirectoryHandle async iterator. The orphan-cleanup loop must
  // walk both shapes and only act on files.
  entries: () => AsyncIterableIterator<[string, FileMock | DirMock]>;
  _files: Record<string, FileMock>;
  _subdirs: Record<string, DirMock>;
}

function makeWritable(): WritableMock {
  const writes: unknown[] = [];
  return {
    writes,
    write: vi.fn(async (b: unknown) => {
      writes.push(b);
    }),
    close: vi.fn(async () => {}),
  };
}

function makeFileHandle(): FileMock {
  const writable = makeWritable();
  return {
    kind: 'file',
    createWritable: vi.fn(async () => writable),
    _writable: writable,
  };
}

function makeDir(name: string, existingFiles: string[] = []): DirMock {
  const subdirs: Record<string, DirMock> = {};
  const files: Record<string, FileMock> = {};
  for (const f of existingFiles) files[f] = makeFileHandle();

  const dir: DirMock = {
    kind: 'directory',
    name,
    queryPermission: vi.fn(async () => 'granted'),
    requestPermission: vi.fn(async () => 'granted'),
    getDirectoryHandle: vi.fn(
      async (n: string, opts?: { create?: boolean }): Promise<DirMock> => {
        if (!subdirs[n]) {
          if (opts?.create) subdirs[n] = makeDir(n);
          else throw new DOMException('not found', 'NotFoundError');
        }
        return subdirs[n];
      },
    ),
    getFileHandle: vi.fn(
      async (n: string, opts?: { create?: boolean }): Promise<FileMock> => {
        if (!files[n]) {
          if (opts?.create) files[n] = makeFileHandle();
          else throw new DOMException('not found', 'NotFoundError');
        }
        return files[n] as FileMock;
      },
    ),
    removeEntry: vi.fn(async (n: string) => {
      delete files[n];
      delete subdirs[n];
    }),
    entries: () =>
      (async function* () {
        // Yield files first, then subdirectories. Real
        // FileSystemDirectoryHandle.entries() does NOT guarantee ordering
        // (per spec) but the orphan-cleanup loop is order-independent — it
        // checks every yielded entry's kind individually.
        for (const n of Object.keys(files)) {
          yield [n, files[n]] as [string, FileMock];
        }
        for (const n of Object.keys(subdirs)) {
          yield [n, subdirs[n]] as [string, DirMock];
        }
      })(),
    _files: files,
    _subdirs: subdirs,
  };
  return dir;
}

describe('saveToVault — permission gate', () => {
  it('returns NEEDS_REPROMPT when queryPermission returns prompt', async () => {
    const dir = makeDir('Vault');
    dir.queryPermission = vi.fn(async () => 'prompt');
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'Hello',
      markdown: '# foo',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
    });
    // The CODE is the contract every caller branches on; the message is UX
    // copy the guided banner renders verbatim, so it is asserted for INTENT
    // (it must name an action — LIVE-17) rather than pinned word-for-word.
    expect(res.ok).toBe(false);
    expect((res as { error: { code?: string } }).error.code).toBe('NEEDS_REPROMPT');
    const msg = (res as { error: { message: string } }).error.message;
    expect(msg).toMatch(/re-grant/i);
    expect(msg).toMatch(/vault button|open clipper/i);
    // canRequest:false discipline: requestPermission MUST NOT be called from
    // this offscreen-side helper.
    expect(dir.requestPermission).not.toHaveBeenCalled();
  });

  it('returns DENIED when queryPermission returns denied', async () => {
    const dir = makeDir('Vault');
    dir.queryPermission = vi.fn(async () => 'denied');
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'Hello',
      markdown: '# foo',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
    });
    expect(res).toEqual({
      ok: false,
      error: { message: 'Vault permission denied', code: 'DENIED' },
    });
  });
});

describe('saveToVault — happy path', () => {
  it('writes Clippings/<title>.md when no collision', async () => {
    const dir = makeDir('Vault');
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'My Article',
      markdown: '# Hello',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.savedAs).toBe('Clippings/My Article.md');
      expect(res.attachmentsRel).toBe('attachments/My Article');
      expect(res.imagesWritten).toBe(0);
    }
    // Assert the .md content actually got written
    const clippings = dir._subdirs['Clippings']!;
    const mdFile = clippings._files['My Article.md']!;
    expect(mdFile._writable.writes).toEqual(['# Hello']);
    expect(mdFile._writable.close).toHaveBeenCalled();
  });
});

describe('saveToVault — D-09 collision', () => {
  it('uniquifies .md filename with -2 suffix; attachments folder pairs by D-14', async () => {
    const dir = makeDir('Vault');
    // Pre-create Clippings/My Article.md so we collide
    const clippings = makeDir('Clippings', ['My Article.md']);
    dir._subdirs['Clippings'] = clippings;

    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'My Article',
      markdown: '# Hello',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.savedAs).toBe('Clippings/My Article-2.md');
      // D-14: image folder name uses the SAME suffix
      expect(res.attachmentsRel).toBe('attachments/My Article-2');
    }
  });
});

describe('saveToVault — T-FSA-01 path traversal', () => {
  it('sanitizes a `../` title via sanitizeFilename — never escapes the vault', async () => {
    const dir = makeDir('Vault');
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: '../../../etc/passwd',
      markdown: '# evil',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.savedAs).not.toContain('..');
      expect(res.savedAs.startsWith('Clippings/')).toBe(true);
      // sanitizeFilename converts `/` → `-`, so '../../../etc/passwd' becomes
      // '----etc-passwd' (after trimming leading dots/spaces).
      expect(res.savedAs).toMatch(/^Clippings\/[^/\\]+\.md$/);
      // The vault-root mock must NEVER receive a getDirectoryHandle for `..`
      const calls = dir.getDirectoryHandle.mock.calls.map((c) => c[0]);
      expect(calls).not.toContain('..');
    }
  });
});

describe('saveToVault — image writes', () => {
  it('writes image blobs into attachments/<slug>/', async () => {
    const dir = makeDir('Vault');
    const blob = new Blob(['payload-bytes']);
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '# A',
      imageBlobs: new Map([['https://x/y.png', blob]]),
      imageFilenames: new Map([['https://x/y.png', 'y.png']]),
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.imagesWritten).toBe(1);
      expect(res.attachmentsRel).toBe('attachments/A');
    }
    // The blob landed in attachments/A/y.png
    const attachmentsRoot = dir._subdirs['attachments']!;
    const slugDir = attachmentsRoot._subdirs['A']!;
    const imgFile = slugDir._files['y.png']!;
    expect(imgFile._writable.writes).toEqual([blob]);
  });

  it('skips images missing from imageFilenames map (defensive)', async () => {
    const dir = makeDir('Vault');
    const blob = new Blob(['x']);
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '# A',
      // blob present but no filename mapping → write skipped
      imageBlobs: new Map([['https://x/y.png', blob]]),
      imageFilenames: new Map(),
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.imagesWritten).toBe(0);
    // quick-261029-v63: nothing to write → no attachments folder.
    expect(dir._subdirs['attachments']).toBeUndefined();
  });
});

describe('saveToVault — D-35 re-capture orphan cleanup', () => {
  it('deletes orphan files in attachments/<slug>/ that are not in the new set', async () => {
    const dir = makeDir('Vault');
    // Pre-stage attachments/A with 3 files; only `keep.png` is in the new set
    const attachmentsRoot = makeDir('attachments');
    const slugDir = makeDir('A', ['old1.png', 'old2.png', 'keep.png']);
    attachmentsRoot._subdirs['A'] = slugDir;
    dir._subdirs['attachments'] = attachmentsRoot;

    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '# A',
      imageBlobs: new Map([['https://x/keep.png', new Blob(['x'])]]),
      imageFilenames: new Map([['https://x/keep.png', 'keep.png']]),
    });
    expect(res.ok).toBe(true);
    expect(slugDir.removeEntry).toHaveBeenCalledWith('old1.png');
    expect(slugDir.removeEntry).toHaveBeenCalledWith('old2.png');
    expect(slugDir.removeEntry).not.toHaveBeenCalledWith('keep.png');
  });

  it('orphan-cleanup runs BEFORE the new image write (so the new write can replace the same name)', async () => {
    const dir = makeDir('Vault');
    const attachmentsRoot = makeDir('attachments');
    // Pre-stage attachments/A with stale `same.png`
    const slugDir = makeDir('A', ['same.png']);
    attachmentsRoot._subdirs['A'] = slugDir;
    dir._subdirs['attachments'] = attachmentsRoot;

    const newBlob = new Blob(['new']);
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '# A',
      imageBlobs: new Map([['https://x/same.png', newBlob]]),
      imageFilenames: new Map([['https://x/same.png', 'same.png']]),
    });
    expect(res.ok).toBe(true);
    // `same.png` is in the expectedNames set → NOT removed by orphan pass
    expect(slugDir.removeEntry).not.toHaveBeenCalledWith('same.png');
    // … but its content was overwritten by the new write
    const file = slugDir._files['same.png']!;
    expect(file._writable.writes).toEqual([newBlob]);
  });
});

describe('saveToVault — BL-04: orphan cleanup preserves user-dropped subdirectories', () => {
  // 02-REVIEW.md BL-04 — the orphan cleanup loop iterated entries() and
  // called removeEntry() without filtering on handle.kind. A user-dropped
  // subdirectory inside attachments/<slug>/ would be destroyed on the next
  // re-capture. The fix discriminates on `handle.kind === 'file'` BEFORE
  // calling removeEntry so subdirectories are never touched.
  it('skips a user-dropped subdirectory inside attachments/<slug>/ during orphan cleanup', async () => {
    const dir = makeDir('Vault');
    // Pre-stage attachments/A with a stale image AND a user-dropped
    // subdirectory `references/`. Only the image should be considered for
    // removal; the subdirectory MUST be preserved.
    const attachmentsRoot = makeDir('attachments');
    const slugDir = makeDir('A', ['old.png']);
    // Inject a user-dropped subdirectory directly into the slug dir's
    // _subdirs map — entries() will yield it with `kind:'directory'`.
    const userSubdir = makeDir('references', ['note1.md', 'note2.md']);
    slugDir._subdirs['references'] = userSubdir;
    attachmentsRoot._subdirs['A'] = slugDir;
    dir._subdirs['attachments'] = attachmentsRoot;

    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '# A',
      // The new image set has nothing in `references` — a buggy implementation
      // would call removeEntry('references') and destroy the user's data.
      imageBlobs: new Map([['https://x/keep.png', new Blob(['x'])]]),
      imageFilenames: new Map([['https://x/keep.png', 'keep.png']]),
    });
    expect(res.ok).toBe(true);

    // The orphan file was deleted as expected.
    expect(slugDir.removeEntry).toHaveBeenCalledWith('old.png');
    // The user's subdirectory was NOT touched.
    expect(slugDir.removeEntry).not.toHaveBeenCalledWith('references');
    // And the subdirectory's contents survive (defense-in-depth check —
    // the mock would have nuked them on a successful removeEntry, but we
    // confirm the structural state for clarity).
    expect(slugDir._subdirs['references']).toBeDefined();
    expect(slugDir._subdirs['references']?._files['note1.md']).toBeDefined();
  });

  it('preserves multiple subdirectories with various names (defense-in-depth)', async () => {
    const dir = makeDir('Vault');
    const attachmentsRoot = makeDir('attachments');
    const slugDir = makeDir('A');
    // Three subdirectories the user might realistically drop here:
    // - hidden dotfile (`.git` for note versioning)
    // - underscore-prefixed workspace (`_drafts`)
    // - plain camelCase folder (`oldRevisions`)
    slugDir._subdirs['.git'] = makeDir('.git', ['HEAD']);
    slugDir._subdirs['_drafts'] = makeDir('_drafts', ['untitled.md']);
    slugDir._subdirs['oldRevisions'] = makeDir('oldRevisions');
    attachmentsRoot._subdirs['A'] = slugDir;
    dir._subdirs['attachments'] = attachmentsRoot;

    // quick-261029-v63: one image so the orphan loop still runs (a zero-image
    // save no longer touches attachments/ at all).
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '# A',
      imageBlobs: new Map([['https://x/keep.png', new Blob(['x'])]]),
      imageFilenames: new Map([['https://x/keep.png', 'keep.png']]),
    });
    expect(res.ok).toBe(true);

    // None of the three subdirectories may be passed to removeEntry.
    expect(slugDir.removeEntry).not.toHaveBeenCalledWith('.git');
    expect(slugDir.removeEntry).not.toHaveBeenCalledWith('_drafts');
    expect(slugDir.removeEntry).not.toHaveBeenCalledWith('oldRevisions');
    // All three structural references survive.
    expect(slugDir._subdirs['.git']).toBeDefined();
    expect(slugDir._subdirs['_drafts']).toBeDefined();
    expect(slugDir._subdirs['oldRevisions']).toBeDefined();
  });
});

describe('saveToVault — Phase 3 plan-05 overwriteExact (Edit-tab Re-save)', () => {
  // RESEARCH Pitfall 8 — Re-save semantics: the Edit tab's Re-save MUST
  // overwrite the original .md (not produce Article-2.md from uniquifyName)
  // and MUST NOT delete the existing image attachments (the orphan-cleanup
  // loop with images=[] would wipe attachments/<slug>/ — data loss).
  it('writes the .md to the exact pre-existing leaf, no uniquify suffix', async () => {
    const dir = makeDir('Vault');
    // Pre-create Clippings/My Article.md to prove uniquify is NOT triggered.
    const clippings = makeDir('Clippings', ['My Article.md']);
    dir._subdirs['Clippings'] = clippings;

    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'My Article',
      markdown: '# Re-saved body',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
      overwriteExact: 'My Article.md',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      // EXACT overwrite — NOT 'My Article-2.md'.
      expect(res.savedAs).toBe('Clippings/My Article.md');
      expect(res.imagesWritten).toBe(0);
    }
    // The existing .md got overwritten with the new body.
    const mdFile = clippings._files['My Article.md']!;
    expect(mdFile._writable.writes).toEqual(['# Re-saved body']);
  });

  it('skips orphan cleanup so existing image attachments survive', async () => {
    const dir = makeDir('Vault');
    // Pre-stage attachments/My Article/ with files the Re-save MUST preserve.
    const attachmentsRoot = makeDir('attachments');
    const slugDir = makeDir('My Article', ['hero.png', 'figure-1.jpg']);
    attachmentsRoot._subdirs['My Article'] = slugDir;
    dir._subdirs['attachments'] = attachmentsRoot;
    // Also pre-stage Clippings/My Article.md so we're truly overwriting.
    const clippings = makeDir('Clippings', ['My Article.md']);
    dir._subdirs['Clippings'] = clippings;

    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'My Article',
      markdown: '# Re-saved body',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
      overwriteExact: 'My Article.md',
    });
    expect(res.ok).toBe(true);
    // The orphan-cleanup loop MUST NOT have fired against the slug dir —
    // its removeEntry should never have been called.
    expect(slugDir.removeEntry).not.toHaveBeenCalled();
    // Both pre-existing images survive structurally.
    expect(slugDir._files['hero.png']).toBeDefined();
    expect(slugDir._files['figure-1.jpg']).toBeDefined();
  });

  it('sanitizes a tampered overwriteExact leaf (defense-in-depth T-FSA-01)', async () => {
    const dir = makeDir('Vault');
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'whatever',
      markdown: '# evil',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
      // Hostile leaf with path-traversal segments — must be neutralized.
      overwriteExact: '../../../etc/passwd.md',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.savedAs.startsWith('Clippings/')).toBe(true);
      expect(res.savedAs).not.toContain('..');
      expect(res.savedAs).toMatch(/^Clippings\/[^/\\]+\.md$/);
    }
    // The vault-root mock must NEVER receive a getDirectoryHandle for `..`.
    const calls = dir.getDirectoryHandle.mock.calls.map((c) => c[0]);
    expect(calls).not.toContain('..');
  });

  it('writes regardless of whether `.md` suffix is included in overwriteExact', async () => {
    // dispatchVaultSave callers may pass with or without the suffix; the
    // helper accepts both shapes.
    const dir = makeDir('Vault');
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'whatever',
      markdown: '# body',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
      overwriteExact: 'Article', // no .md suffix
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.savedAs).toBe('Clippings/Article.md');
  });
});

describe('saveToVault — T-FSA-04 orphan-cleanup scope', () => {
  it('NEVER removes entries from the vault root or Clippings folder', async () => {
    const dir = makeDir('Vault');
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '# A',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
    });
    expect(res.ok).toBe(true);
    // The vault-root removeEntry must never be touched
    expect(dir.removeEntry).not.toHaveBeenCalled();
    // The Clippings folder removeEntry must never be touched either
    const clippings = dir._subdirs['Clippings']!;
    expect(clippings.removeEntry).not.toHaveBeenCalled();
  });

  it('orphan-cleanup enumerates ONLY the attachments/<slug>/ handle', async () => {
    const dir = makeDir('Vault');
    // Pre-stage with files at the vault root and inside Clippings — a buggy
    // implementation that walked upward would call entries()/removeEntry on
    // these.
    dir._files['vault-root-file.txt'] = makeFileHandle();
    const clippings = makeDir('Clippings', ['stray.md']);
    dir._subdirs['Clippings'] = clippings;
    const attachmentsRoot = makeDir('attachments', ['root-stray.png']);
    const slugDir = makeDir('A', ['orphan.png']);
    attachmentsRoot._subdirs['A'] = slugDir;
    dir._subdirs['attachments'] = attachmentsRoot;

    // quick-261029-v63: one image so the orphan loop still runs.
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '# A',
      imageBlobs: new Map([['https://x/keep.png', new Blob(['x'])]]),
      imageFilenames: new Map([['https://x/keep.png', 'keep.png']]),
    });
    expect(res.ok).toBe(true);
    // Only the slug-dir removeEntry should fire, and only for orphan.png
    expect(slugDir.removeEntry).toHaveBeenCalledWith('orphan.png');
    expect(slugDir.removeEntry).not.toHaveBeenCalledWith('keep.png');
    // attachments root file untouched
    expect(attachmentsRoot.removeEntry).not.toHaveBeenCalledWith('root-stray.png');
    // Clippings stray untouched
    expect(clippings.removeEntry).not.toHaveBeenCalledWith('stray.md');
    // Vault root file untouched
    expect(dir.removeEntry).not.toHaveBeenCalledWith('vault-root-file.txt');
  });
});

describe('saveToVault — quick-260524-ve3: post-write FSA visibility check', () => {
  // Closes one half of the Obsidian first-clip race: after
  // mdWritable.close() resolves but BEFORE returning savedAs, run a
  // defensive clippingsDir.getFileHandle(leaf, {create:false}) to prove
  // the FSA layer can see the file we just wrote. If it can't, we surface
  // a typed SaveError instead of letting the caller dispatch
  // obsidian://open against a vault entry that doesn't exist yet.
  it('calls clippingsDir.getFileHandle(savedAs leaf, {create:false}) AFTER writing the .md and BEFORE returning', async () => {
    const vault = makeDir('My Vault');
    const res = await saveToVault({
      vaultHandle: vault as unknown as FileSystemDirectoryHandle,
      rawTitle: 'Hello World',
      markdown: '# hi\n',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return; // type-narrow

    // savedAs is 'Clippings/Hello World.md' → leaf 'Hello World.md'
    const leaf = res.savedAs.split('/').pop()!;

    // The Clippings dir mock is reused for read + write — find it in the
    // vault mock's _subdirs (created on demand by getDirectoryHandle).
    const clippingsDir = vault._subdirs['Clippings'];
    expect(clippingsDir).toBeDefined();

    // The verify round-trip MUST be a {create: false} call (post-write
    // observability check, NOT a get-or-create). Filter the call log for
    // the explicit `{create: false}` shape on the leaf name.
    const verifyCalls = clippingsDir!.getFileHandle.mock.calls.filter(
      (args) => args[0] === leaf && args[1]?.create === false,
    );
    expect(verifyCalls.length).toBeGreaterThanOrEqual(1);
  });

  it('overwriteExact path also performs the post-write visibility check', async () => {
    const vault = makeDir('My Vault');
    // Seed Clippings/ with the file we'll overwrite so getFileHandle
    // for the verify works in the mock.
    const clippings = makeDir('Clippings', ['Existing.md']);
    vault._subdirs['Clippings'] = clippings;

    const res = await saveToVault({
      vaultHandle: vault as unknown as FileSystemDirectoryHandle,
      rawTitle: 'unused-in-overwrite',
      markdown: '# updated\n',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
      overwriteExact: 'Existing.md',
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    const verifyCalls = clippings.getFileHandle.mock.calls.filter(
      (args) => args[0] === 'Existing.md' && args[1]?.create === false,
    );
    expect(verifyCalls.length).toBeGreaterThanOrEqual(1);
  });
});

describe('saveToVault — quick-261029-v63 lazy attachments folder', () => {
  it('zero images: never asks for attachments/, still writes the .md', async () => {
    const dir = makeDir('Vault');
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '![r](https://x/y.png)',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.imagesWritten).toBe(0);
    const asked = dir.getDirectoryHandle.mock.calls.map((c) => c[0]);
    expect(asked).not.toContain('attachments');
    expect(dir._subdirs['attachments']).toBeUndefined();
    expect(dir._subdirs['Clippings']!._files['A.md']!._writable.writes).toEqual([
      '![r](https://x/y.png)',
    ]);
  });

  it('zero images: a blob with no filename mapping creates no folder', async () => {
    const dir = makeDir('Vault');
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '# A',
      imageBlobs: new Map([['https://x/y.png', new Blob(['x'])]]),
      imageFilenames: new Map([['https://x/other.png', 'other.png']]),
    });
    expect(res.ok).toBe(true);
    const asked = dir.getDirectoryHandle.mock.calls.map((c) => c[0]);
    expect(asked).not.toContain('attachments');
    expect(dir._subdirs['attachments']).toBeUndefined();
  });

  it('zero images: a pre-existing attachments/<slug>/old.png survives (T-v63-02)', async () => {
    const dir = makeDir('Vault');
    const attachmentsRoot = makeDir('attachments');
    const slugDir = makeDir('A', ['old.png']);
    attachmentsRoot._subdirs['A'] = slugDir;
    dir._subdirs['attachments'] = attachmentsRoot;
    const res = await saveToVault({
      vaultHandle: dir as unknown as FileSystemDirectoryHandle,
      rawTitle: 'A',
      markdown: '# A',
      imageBlobs: new Map(),
      imageFilenames: new Map(),
    });
    expect(res.ok).toBe(true);
    expect(slugDir.removeEntry).not.toHaveBeenCalled();
    expect(slugDir._files['old.png']).toBeDefined();
  });
});
