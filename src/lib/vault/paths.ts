// src/lib/vault/paths.ts
//
// D-09 (note .md collision) and D-29 (image filename within attachments
// folder) share this same uniquify rule: try `base+ext`, then `base-2+ext`,
// `base-3+ext`, …, capped at 1000 attempts before falling back to a
// timestamp-suffixed filename to avoid pathological loops.
//
// T-FSA-01 invariant: callers MUST pass a sanitizeFilename-treated baseName.
// `baseName` cannot contain `/` or `\` because the existing
// `src/lib/utils/filename.ts#sanitizeFilename` strips path separators and
// `..` traversal sequences. uniquifyName itself never introduces separators —
// it only appends `-N` between baseName and ext.

// D-13 (CONTEXT.md): hardcoded folder layout inside the user's vault.
// `<vault>/Clippings/<slug>.md` + `<vault>/attachments/<slug>/<file>`.
// Options → Destinations stores subfolderClippings / subfolderAttachments,
// but the save path does not read them yet.
export const CLIPPINGS_DIR = 'Clippings';
export const ATTACHMENTS_DIR = 'attachments';

export async function uniquifyName(
  dir: FileSystemDirectoryHandle,
  baseName: string,
  ext: string,
): Promise<string> {
  if (!(await fileExists(dir, baseName + ext))) return baseName + ext;
  for (let i = 2; i < 1000; i++) {
    const candidate = `${baseName}-${i}${ext}`;
    if (!(await fileExists(dir, candidate))) return candidate;
  }
  // Defensive: huge collision count → timestamp fallback (D-09 + D-29).
  return `${baseName}-${Date.now()}${ext}`;
}

async function fileExists(
  dir: FileSystemDirectoryHandle,
  name: string,
): Promise<boolean> {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch (e) {
    if (e instanceof DOMException && e.name === 'NotFoundError') return false;
    // Any other error (TypeMismatchError, NotAllowedError, etc.) bubbles up;
    // we deliberately do NOT swallow them — collision detection only treats
    // a true NotFoundError as "free."
    throw e;
  }
}
