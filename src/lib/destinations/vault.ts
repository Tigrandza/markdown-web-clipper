// src/lib/destinations/vault.ts
//
// Offscreen-side FSA write helper. Consumed by plan 02-07 (offscreen
// SAVE_TO_VAULT message handler). The popup gathers the gesture and stores
// the FileSystemDirectoryHandle in IDB (plan 02-04); plan 02-07 reads the
// row and forwards the handle here, where the actual disk writes happen.
//
// CONTEXT.md decision references:
//   D-09  — note .md collision suffix `-2`, `-3`, … via uniquifyName
//   D-13  — Clippings/ and attachments/ subfolder names are HARDCODED in
//           Phase 2 (configurability moves to Phase 3 options). The
//           constants now live in src/lib/vault/paths.ts.
//   D-14  — image folder name uses the SAME sanitizeFilename as the .md
//           filename; uniquify suffix applies to BOTH atomically
//   D-29  — image filename collisions handled per-image by the CALLER
//           (offscreen handler in plan 02-07); this module does NOT call
//           uniquifyName for images. The per-image filenames in
//           opts.imageFilenames are taken as-is.
//   D-35  — re-capture rewrites in place: BEFORE writing the new images,
//           delete any orphan files in attachments/<slug>/ that are not in
//           the new image set (RESEARCH §Common Pitfall 10).
//   D-36  — single-vault for v1; the IDB row's handle flows in here.
//
// quick-261029-v63:
//   - Lazy attachments folder — `attachments/` and `attachments/<slug>/` are
//     created (and orphan-cleaned) ONLY when at least one image is written.
//
// Threat mitigations enforced by this module:
//   T-FSA-01 (path traversal) — every disk path is constructed from
//     `sanitizeFilename(opts.rawTitle)`; the title is sanitized BEFORE any
//     getDirectoryHandle / getFileHandle call. uniquifyName does not
//     introduce path separators (verified by plan 02-04 paths.test).
//   T-FSA-04 (orphan-cleanup scope) — the orphan-deletion `for await` loop
//     enumerates ONLY the attachmentsDir handle; it never touches the vault
//     root or the Clippings folder. The handle reference is held locally
//     for the duration of the loop.
//
// Permission discipline (RESEARCH Pattern 2 + plan 02-04 ensurePermission):
// this helper passes `canRequest:false` because offscreen documents have no
// transient activation — calling `requestPermission` there would
// SecurityError. On 'needs-reprompt' we return an ErrorResponse with
// code:'NEEDS_REPROMPT' (from src/lib/messages/types.ts ErrorCodeEnum) so
// the popup can re-trigger the gesture.

import { ensurePermission } from '@/lib/vault/permission';
import { uniquifyName, CLIPPINGS_DIR, ATTACHMENTS_DIR } from '@/lib/vault/paths';
import { sanitizeFilename } from '@/lib/utils/filename';

export interface SaveToVaultOpts {
  /** The user's picked vault directory handle (from IDB). */
  vaultHandle: FileSystemDirectoryHandle;
  /** Raw page title (pre-sanitization). */
  rawTitle: string;
  /** Final assembled markdown body (YAML + content). */
  markdown: string;
  /**
   * Pre-fetched image bytes keyed by source URL. Empty Map means no images
   * to write (skip / reference / base64 modes).
   */
  imageBlobs: Map<string, Blob>;
  /**
   * Per-URL final filename for each image. Caller is responsible for
   * uniquifying within the attachments folder per D-29 (offscreen handler in
   * plan 02-07 owns that loop). This module only writes what it's given.
   */
  imageFilenames: Map<string, string>;
  /**
   * Phase 3 plan-05 — Edit-tab Re-save (RESEARCH Pitfall 8).
   *
   * When set, this is the bare leaf filename (incl. `.md`) to overwrite
   * inside Clippings/ — `uniquifyName` is skipped, the attachments
   * orphan-cleanup loop is skipped, and image writes are skipped (the
   * Re-save path passes an empty image map; running orphan cleanup with
   * `expectedNames = ∅` would wipe ALL existing attachments — data loss).
   *
   * When undefined (Phase 1/2 callers): existing behavior unchanged —
   * uniquify the filename, run orphan cleanup, write images, write .md.
   */
  overwriteExact?: string;
}

export interface SaveResult {
  ok: true;
  /** Vault-relative path of the written .md, e.g. 'Clippings/My Article-2.md' */
  savedAs: string;
  /**
   * Vault-relative path of the attachments folder, e.g. 'attachments/My Article-2'.
   * quick-261029-v63: the folder may not exist when imagesWritten is 0 —
   * it is only created when at least one image is written.
   */
  attachmentsRel: string;
  /** Number of image blobs successfully written. */
  imagesWritten: number;
}

export interface SaveError {
  ok: false;
  error: {
    message: string;
    code?: 'NEEDS_REPROMPT' | 'DENIED' | 'NO_HANDLE';
  };
}

// D-13 hardcoded folder names: CLIPPINGS_DIR / ATTACHMENTS_DIR are imported
// from src/lib/vault/paths.ts.

export async function saveToVault(
  opts: SaveToVaultOpts,
): Promise<SaveResult | SaveError> {
  // Pattern 2 (RESEARCH lines 614-633): always canRequest:false in offscreen.
  // The popup is the only context that can request a fresh permission.
  const perm = await ensurePermission(opts.vaultHandle, { canRequest: false });
  if (!perm.ok) {
    if (perm.reason === 'needs-reprompt') {
      return {
        ok: false,
        error: {
          // LIVE-17: this string is the WHOLE explanation a user gets when a
          // guided clip dies at the save step — the banner renders it verbatim
          // and there is no popup open to elaborate. "needs re-grant" told
          // them a fact without an action. English-only on purpose: it rides
          // the existing error channel rather than a new locale key, and the
          // bundle is 5KB from its hard cap.
          message:
            'Vault access expired. Open Clipper and click the vault button once to re-grant, then clip again.',
          code: 'NEEDS_REPROMPT',
        },
      };
    }
    if (perm.reason === 'denied') {
      return {
        ok: false,
        error: { message: 'Vault permission denied', code: 'DENIED' },
      };
    }
    return {
      ok: false,
      error: { message: 'No vault handle', code: 'NO_HANDLE' },
    };
  }

  // T-FSA-01 mitigation: sanitize BEFORE any path construction. Phase 1's
  // sanitizeFilename strips `/`, `\`, `..`, control chars, OS-reserved names,
  // and Windows-reserved names; uniquifyName below never introduces
  // separators.
  //
  // Phase 3 plan-05: when overwriteExact is set, the Re-save path runs
  // sanitizeFilename on the LEAF (stripping `.md`) so a tampered
  // originalSavedFilename can't escape Clippings/. T-FSA-01 still holds.
  const safeTitle = sanitizeFilename(opts.rawTitle);

  // Get/create Clippings/ at the vault root (D-13).
  const clippingsDir = await opts.vaultHandle.getDirectoryHandle(
    CLIPPINGS_DIR,
    { create: true },
  );

  // Phase 3 plan-05 (Edit-tab Re-save): branch BEFORE uniquify + orphan
  // cleanup. With overwriteExact set, the .md is written to the exact
  // pre-existing path; image attachments are NOT touched. Image writes
  // are skipped — the Re-save passes images=[] because the body markdown
  // already references attachments by their first-save filenames.
  if (opts.overwriteExact !== undefined) {
    // Sanitize the leaf to defense-in-depth against a tampered
    // originalSavedFilename: strip the `.md` suffix, sanitize, re-add `.md`.
    const exactLeaf = opts.overwriteExact.endsWith('.md')
      ? opts.overwriteExact.slice(0, -3)
      : opts.overwriteExact;
    const safeLeaf = sanitizeFilename(exactLeaf);
    const mdName = `${safeLeaf}.md`;

    const mdHandle = await clippingsDir.getFileHandle(mdName, {
      create: true,
    });
    const mdWritable = await mdHandle.createWritable();
    await mdWritable.write(opts.markdown);
    await mdWritable.close();

    // Post-write visibility check (quick-260524-ve3).
    // `close()` on FileSystemWritableFileStream resolves when the OPFS/FSA
    // write completes, but on some platforms a subsequent same-handle lookup
    // can race observability. We do a defensive getFileHandle round-trip
    // against `clippingsDir` to PROVE the entry is queryable before the
    // caller turns around and dispatches `obsidian://open?file=<savedAs>`.
    // If this throws we surface a clear error — the .md write claimed
    // success per close() but the FSA layer can't see it (would be a real
    // bug to investigate, NOT silently allow the caller to fire a dispatch
    // that's guaranteed to fail).
    try {
      await clippingsDir.getFileHandle(mdName, { create: false });
    } catch (err) {
      return {
        ok: false,
        error: {
          message: `Vault write completed but file is not yet visible (${err instanceof Error ? err.message : String(err)}). Try again.`,
        },
      };
    }

    return {
      ok: true,
      savedAs: `${CLIPPINGS_DIR}/${mdName}`,
      // attachmentsRel mirrors the first-save layout convention but is
      // not written by Re-save (the original attachments folder is
      // untouched). Compute it for caller telemetry.
      attachmentsRel: `${ATTACHMENTS_DIR}/${safeLeaf}`,
      imagesWritten: 0,
    };
  }

  // Resolve the .md filename, handling collisions per D-09.
  const mdName = await uniquifyName(clippingsDir, safeTitle, '.md');
  // Derive the paired attachments folder slug per D-14: same suffix as the
  // .md filename, just without the `.md` extension. uniquifyName always
  // appends `.md` last so slicing 3 chars off the end is safe.
  const slug = mdName.slice(0, -3);

  // The images this save will actually write: blobs whose URL has a
  // filename, in the caller's order.
  const toWrite: Array<[string, Blob]> = [];
  for (const [url, blob] of opts.imageBlobs.entries()) {
    const filename = opts.imageFilenames.get(url);
    if (filename) toWrite.push([filename, blob]);
  }

  let imagesWritten = 0;
  // quick-261029-v63: only touch attachments/ when there is at least one
  // image to write. A reference / skip / base64 save must not leave an empty
  // `attachments/<slug>/` folder behind, and must not wipe the files of a
  // pre-existing `attachments/<slug>/` (e.g. one left by a deleted note of
  // the same title) — strictly less deletion than before, so T-FSA-04 holds.
  if (toWrite.length > 0) {
    // Get/create attachments/<slug>/ (D-13).
    const attachmentsRoot = await opts.vaultHandle.getDirectoryHandle(
      ATTACHMENTS_DIR,
      { create: true },
    );
    const attachmentsDir = await attachmentsRoot.getDirectoryHandle(slug, {
      create: true,
    });

    // D-35 + RESEARCH §Pitfall 10: re-capture orphan cleanup.
    // T-FSA-04 mitigation: this enumeration is BOUND to attachmentsDir — the
    // loop NEVER reaches into the vault root, the Clippings folder, or the
    // attachments root. Deletions also only happen on attachmentsDir.
    //
    // BL-04 / 02-REVIEW.md: ALSO discriminate on `handle.kind` and skip
    // anything that isn't a plain file. Users may drop their own
    // subdirectories inside `attachments/<slug>/` (a `references/` workspace,
    // a `_drafts/` folder, an out-of-band `.git` checkout if they version
    // their notes). FileSystemDirectoryHandle.removeEntry(name) with the
    // default `{ recursive: false }` throws on non-empty directories — the
    // catch below would swallow it today, but a future `{ recursive: true }`
    // change would silently destroy those user folders. The kind check is the
    // structural defense: we never even attempt to remove a directory entry.
    const expectedNames = new Set(opts.imageFilenames.values());
    // FileSystemDirectoryHandle.entries() is in the WICG spec but not in TS
    // 5.9 lib.dom; cast to AsyncIterable<[string, FileSystemHandle]> so we
    // get the typed `kind` discriminator.
    const entries = (
      attachmentsDir as unknown as {
        entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
      }
    ).entries();
    for await (const [name, handle] of entries) {
      if (handle.kind !== 'file') continue; // BL-04: never delete subdirectories
      if (!expectedNames.has(name)) {
        try {
          await attachmentsDir.removeEntry(name);
        } catch {
          // Swallow — file may have been deleted externally between
          // enumeration and removal. Not a correctness issue.
        }
      }
    }

    // Write each image blob in the order presented by the caller.
    for (const [filename, blob] of toWrite) {
      const fh = await attachmentsDir.getFileHandle(filename, { create: true });
      const writable = await fh.createWritable();
      await writable.write(blob);
      await writable.close();
      imagesWritten++;
    }
  }

  // Write the .md file last so a partial-image-set write doesn't leave a
  // dangling note. (The orphan-cleanup pass above also runs BEFORE writes
  // for the same reason — partial state on failure is recoverable.)
  const mdHandle = await clippingsDir.getFileHandle(mdName, { create: true });
  const mdWritable = await mdHandle.createWritable();
  await mdWritable.write(opts.markdown);
  await mdWritable.close();

  // Post-write visibility check (quick-260524-ve3).
  // `close()` on FileSystemWritableFileStream resolves when the OPFS/FSA
  // write completes, but on some platforms a subsequent same-handle lookup
  // can race observability. We do a defensive getFileHandle round-trip
  // against `clippingsDir` to PROVE the entry is queryable before the
  // caller turns around and dispatches `obsidian://open?file=<savedAs>`.
  // If this throws we surface a clear error — the .md write claimed
  // success per close() but the FSA layer can't see it (would be a real
  // bug to investigate, NOT silently allow the caller to fire a dispatch
  // that's guaranteed to fail).
  try {
    await clippingsDir.getFileHandle(mdName, { create: false });
  } catch (err) {
    return {
      ok: false,
      error: {
        message: `Vault write completed but file is not yet visible (${err instanceof Error ? err.message : String(err)}). Try again.`,
      },
    };
  }

  return {
    ok: true,
    savedAs: `${CLIPPINGS_DIR}/${mdName}`,
    attachmentsRel: `${ATTACHMENTS_DIR}/${slug}`,
    imagesWritten,
  };
}
