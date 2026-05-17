// src/lib/vault/store.ts
//
// IDB CRUD for the 'vaults' object store. Uses the typed DBSchema from
// schema.ts so callers get type-safe FileSystemDirectoryHandle round-trips.
//
// D-36: Phase 2 always reads/writes the FIRST row (single-vault constraint).
// upsertVault performs clear-then-put atomically inside one transaction —
// this is the T-FSA-03 mitigation: only ONE vault row ever exists post-upsert.
// Phase 3+ vault-switcher UI will replace this with a true upsert by id.
//
// We deliberately do NOT cache the openDB promise at module level — caching
// across vitest module reuse breaks `indexedDB.deleteDatabase` test isolation.
// idb internally tracks the connection; opening per-call is cheap for the
// few-calls-per-clip access pattern.

import { openDB, type IDBPDatabase } from 'idb';
import { DB_NAME, DB_VERSION, type VaultsDb, type VaultRow } from './schema';

function getDb(): Promise<IDBPDatabase<VaultsDb>> {
  return openDB<VaultsDb>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('vaults')) {
        db.createObjectStore('vaults', { keyPath: 'id' });
      }
    },
  });
}

/**
 * Phase 2 always reads/writes the FIRST row (D-36). Phase 3+ adds a switcher
 * keyed by user-selected id.
 */
export async function getActiveVault(): Promise<VaultRow | undefined> {
  const db = await getDb();
  try {
    const all = await db.getAll('vaults');
    return all[0];
  } finally {
    db.close();
  }
}

/**
 * Single-vault: clear then put atomically (T-FSA-03 mitigation).
 * Schema is multi-vault-ready (D-36) but Phase 2 enforces ONE row.
 */
export async function upsertVault(row: VaultRow): Promise<void> {
  const db = await getDb();
  try {
    const tx = db.transaction('vaults', 'readwrite');
    await tx.store.clear();
    await tx.store.put(row);
    await tx.done;
  } finally {
    db.close();
  }
}

export async function clearVault(): Promise<void> {
  const db = await getDb();
  try {
    const tx = db.transaction('vaults', 'readwrite');
    await tx.store.clear();
    await tx.done;
  } finally {
    db.close();
  }
}

/**
 * Updates the cloud-sync ack flag on an existing row. Silent no-op when the
 * row is missing (the caller, e.g. the popup confirmation handler, races
 * against clearVault and we'd rather drop the ack than throw).
 *
 * W-05 / 02-REVIEW.md — read + write inside a SINGLE readwrite
 * transaction so a concurrent `clearVault` or `upsertVault` between the
 * get and put can't be silently overwritten. Phase 2 has only the popup
 * as a writer so the race surface is theoretical, but `upsertVault` (and
 * the future Phase 3 multi-vault switcher) already use this transactional
 * pattern; matching it eliminates the inconsistency footgun.
 */
export async function setCloudSyncAcknowledged(id: string, value: boolean): Promise<void> {
  const db = await getDb();
  try {
    const tx = db.transaction('vaults', 'readwrite');
    const existing = await tx.store.get(id);
    if (existing) {
      await tx.store.put({ ...existing, cloudSyncWarningAcknowledged: value });
    }
    await tx.done;
  } finally {
    db.close();
  }
}

/**
 * D-24 (Phase 3) — set the obsidianVaultDetected flag on an existing row.
 * Mirrors `setCloudSyncAcknowledged` semantics exactly: silent no-op on
 * missing row, single readwrite transaction wrapping read + put for W-05
 * atomicity. Phase 3 popup ObsidianBridgeAlert calls this on user ack.
 */
export async function setObsidianVaultDetected(id: string, value: boolean): Promise<void> {
  const db = await getDb();
  try {
    const tx = db.transaction('vaults', 'readwrite');
    const existing = await tx.store.get(id);
    if (existing) {
      await tx.store.put({ ...existing, obsidianVaultDetected: value });
    }
    await tx.done;
  } finally {
    db.close();
  }
}
