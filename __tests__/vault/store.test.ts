import 'fake-indexeddb/auto'; // global IDB polyfill for node test env
import { describe, it, expect, beforeEach } from 'vitest';
import {
  getActiveVault,
  upsertVault,
  clearVault,
  setCloudSyncAcknowledged,
} from '../../src/lib/vault/store';
import { DB_NAME } from '../../src/lib/vault/schema';

beforeEach(async () => {
  // delete the test DB between tests for isolation; module resets connection
  // because store.ts opens a fresh connection each invocation (no module-level cache).
  await indexedDB.deleteDatabase(DB_NAME);
});

describe('vault store', () => {
  it('getActiveVault returns undefined when empty', async () => {
    expect(await getActiveVault()).toBeUndefined();
  });

  it('upsert + getActive round-trips', async () => {
    const fakeHandle = {
      name: 'TestVault',
      kind: 'directory',
    } as unknown as FileSystemDirectoryHandle;
    await upsertVault({
      id: 'a',
      handle: fakeHandle,
      name: 'TestVault',
      addedAt: 1000,
      cloudSyncWarningAcknowledged: false,
    });
    const v = await getActiveVault();
    expect(v?.name).toBe('TestVault');
    expect(v?.id).toBe('a');
    expect(v?.addedAt).toBe(1000);
    expect(v?.cloudSyncWarningAcknowledged).toBe(false);
  });

  it('upsert is single-vault: clears before put (T-FSA-03 mitigation)', async () => {
    const h = {
      name: 'V',
      kind: 'directory',
    } as unknown as FileSystemDirectoryHandle;
    await upsertVault({
      id: 'a',
      handle: h,
      name: 'A',
      addedAt: 1,
      cloudSyncWarningAcknowledged: false,
    });
    await upsertVault({
      id: 'b',
      handle: h,
      name: 'B',
      addedAt: 2,
      cloudSyncWarningAcknowledged: false,
    });
    const v = await getActiveVault();
    expect(v?.id).toBe('b');
    // No second row exists — direct count assertion
    const { openDB } = await import('idb');
    const db = await openDB(DB_NAME);
    const count = await db.count('vaults');
    db.close();
    expect(count).toBe(1);
  });

  it('clearVault empties the store', async () => {
    const h = {
      name: 'V',
      kind: 'directory',
    } as unknown as FileSystemDirectoryHandle;
    await upsertVault({
      id: 'a',
      handle: h,
      name: 'V',
      addedAt: 1,
      cloudSyncWarningAcknowledged: false,
    });
    await clearVault();
    expect(await getActiveVault()).toBeUndefined();
  });

  it('setCloudSyncAcknowledged updates the row', async () => {
    const h = {
      name: 'V',
      kind: 'directory',
    } as unknown as FileSystemDirectoryHandle;
    await upsertVault({
      id: 'a',
      handle: h,
      name: 'V',
      addedAt: 1,
      cloudSyncWarningAcknowledged: false,
    });
    await setCloudSyncAcknowledged('a', true);
    const v = await getActiveVault();
    expect(v?.cloudSyncWarningAcknowledged).toBe(true);
  });

  it('setCloudSyncAcknowledged is a no-op when row missing', async () => {
    // Should not throw
    await setCloudSyncAcknowledged('nonexistent', true);
    expect(await getActiveVault()).toBeUndefined();
  });

  // W-05 / 02-REVIEW.md — read + write run inside the SAME readwrite
  // transaction. fake-indexeddb (used as the test polyfill) honors
  // transaction semantics: if the read and write were on separate
  // transactions, a `clear` in between could land between them and the
  // put would write a row that the prior clear had already removed
  // (i.e. silent re-creation). We can't easily race against IDB in a
  // test, but we can assert the row state pre/post setAck didn't lose
  // any other field — which is the user-facing invariant.
  it('W-05: setCloudSyncAcknowledged preserves all other row fields atomically', async () => {
    const h = {
      name: 'AtomicVault',
      kind: 'directory',
    } as unknown as FileSystemDirectoryHandle;
    await upsertVault({
      id: 'a',
      handle: h,
      name: 'AtomicVault',
      addedAt: 1234567,
      cloudSyncWarningAcknowledged: false,
    });

    await setCloudSyncAcknowledged('a', true);

    const v = await getActiveVault();
    expect(v).toBeDefined();
    if (!v) return;
    // The ack flag flipped; every other field is preserved.
    // Note: handle compares deep-equal (structured clone, not identity) —
    // IDB round-trips structured-clonable values through a clone pass.
    expect(v.id).toBe('a');
    expect(v.name).toBe('AtomicVault');
    expect(v.addedAt).toBe(1234567);
    expect(v.handle).toStrictEqual(h);
    expect(v.cloudSyncWarningAcknowledged).toBe(true);
  });
});
