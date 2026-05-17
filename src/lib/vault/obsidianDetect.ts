// src/lib/vault/obsidianDetect.ts
//
// D-24: probe for `.obsidian/` subdirectory after `showDirectoryPicker`
// resolves. Returns true iff the picked vault is an Obsidian vault.
//
// Mirrors src/lib/vault/paths.ts:30-41 (`fileExists`) NotFoundError
// discrimination idiom — the FSA standard semantics for "does X exist?"
// is "try the operation, treat NotFoundError as the only 'no' signal."
// SecurityError, NotAllowedError, TypeMismatchError, etc. ALL bubble.

export async function isObsidianVault(handle: FileSystemDirectoryHandle): Promise<boolean> {
  try {
    await handle.getDirectoryHandle('.obsidian', { create: false });
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'NotFoundError') return false;
    throw err;
  }
}
