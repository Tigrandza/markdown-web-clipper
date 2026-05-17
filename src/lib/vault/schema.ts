// src/lib/vault/schema.ts
//
// idb 8.0.3 typed schema for the user's picked vault folder. The
// FileSystemDirectoryHandle is structured-clonable, so IDB stores it directly;
// the DBSchema typing keeps the handle type-safe end-to-end.
//
// CLAUDE.md §Storage and RESEARCH §Common Pitfall — chrome.storage.* would
// JSON-serialize the handle and silently drop it. Persistence MUST go through
// idb.
//
// D-36 (CONTEXT.md): Phase 2 ships a single vault but the schema is shaped
// for future multi-vault. The 'vaults' object store is keyed by a generated
// UUID (`id` field via keyPath); Phase 2 always reads/writes the FIRST row.

import type { DBSchema } from 'idb';

export interface VaultRow {
  /** Generated UUID. Multi-vault future-proof per D-36. */
  id: string;
  /** The user-picked directory handle. Survives browser restart via IDB. */
  handle: FileSystemDirectoryHandle;
  /** handle.name captured at pick time (leaf directory name). */
  name: string;
  /** ms epoch when picked. */
  addedAt: number;
  /** D-12 — per-handle ack so we don't re-warn on the same vault. */
  cloudSyncWarningAcknowledged: boolean;
  /**
   * D-24 (Phase 3) — set to `true` once the user has acknowledged the
   * Obsidian-vault-detected confirmation dialog for this vault, so we don't
   * re-prompt on every save. Optional + back-compat: adding an OPTIONAL field
   * to a stored interface does NOT require a DB_VERSION bump (existing rows
   * read back with `obsidianVaultDetected === undefined`).
   */
  obsidianVaultDetected?: boolean;
}

export interface VaultsDb extends DBSchema {
  vaults: {
    key: string;
    value: VaultRow;
  };
}

export const DB_NAME = 'clipper-vaults';
export const DB_VERSION = 1;
