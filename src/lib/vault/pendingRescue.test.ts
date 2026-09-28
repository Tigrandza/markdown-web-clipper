// src/lib/vault/pendingRescue.test.ts
//
// quick-260906-gej — the stash that makes a degraded clip rescuable.
//
// WHY THIS EXISTS
//   When the FSA grant has lapsed at headless finalize time the clip is
//   written to Downloads instead of being destroyed (vault-regrant-false-aichat,
//   confirmed live 2026-09-06). That saves the WORK but not the DESTINATION —
//   the vault still has no note. The service worker is holding the fully
//   assembled markdown at that exact moment, so it stashes a copy; the popup
//   can then write it to the vault inside a real user gesture, with no page,
//   no accumulator, and no second pipeline run.
//
// THE INVARIANT THAT MATTERS MOST
//   A stash failure must not break the degrade. The file is already safely in
//   Downloads by the time we write the key; the rescue offer is a bonus. Every
//   function here therefore swallows its own errors and reports absence.

import { describe, it, expect, beforeEach, vi } from 'vitest';

// ---- chrome.storage.session stub (Map-backed) ---------------------------
// Mirrors the stub idiom in src/lib/edit-handoff/handoff.test.ts.
const store = new Map<string, unknown>();
/** When set, `set` rejects with this — the quota shape we must survive. */
let setError: Error | null = null;
/** When set, `get` rejects with this — a storage area that is simply gone. */
let getError: Error | null = null;

vi.stubGlobal('chrome', {
  storage: {
    session: {
      get: vi.fn(async (key: string) => {
        if (getError) throw getError;
        return store.has(key) ? { [key]: store.get(key) } : {};
      }),
      set: vi.fn(async (obj: Record<string, unknown>) => {
        if (setError) throw setError;
        for (const [k, v] of Object.entries(obj)) store.set(k, v);
      }),
      remove: vi.fn(async (key: string) => {
        store.delete(key);
      }),
    },
  },
});

const {
  PENDING_VAULT_RESCUE_KEY,
  stashPendingVaultRescue,
  readPendingVaultRescue,
  clearPendingVaultRescue,
} = await import('./pendingRescue');

beforeEach(() => {
  store.clear();
  setError = null;
  getError = null;
});

describe('stashPendingVaultRescue', () => {
  it('round-trips the markdown and the title the popup has to name', async () => {
    await stashPendingVaultRescue({
      markdown: '---\ntags: [ai-chat]\n---\n\n## Claude\n\nthe whole conversation',
      title: 'Simple moving average function',
    });

    const pending = await readPendingVaultRescue();
    expect(pending?.markdown).toContain('the whole conversation');
    // The popup shows this so the user knows WHICH clip the button means.
    expect(pending?.title).toBe('Simple moving average function');
    // No timestamp is stored — session scope IS the staleness rule.
    expect(Object.keys(pending!).sort()).toEqual(['markdown', 'title']);
  });

  it('holds exactly ONE rescue — a second degrade replaces the first', async () => {
    // Deliberately not a queue. Two degraded clips in one session is already
    // an unusual state; a queue is UI nobody asked for, and the most recent
    // clip is the one the user is looking at.
    await stashPendingVaultRescue({ markdown: 'first', title: 'First' });
    await stashPendingVaultRescue({ markdown: 'second', title: 'Second' });

    const pending = await readPendingVaultRescue();
    expect(pending?.markdown).toBe('second');
    expect(pending?.title).toBe('Second');
  });

  it('NEVER throws when storage refuses the write', async () => {
    // The quota case. `storage.session` has one, and a very long chat can
    // exceed it. There is no size cap in the writer on purpose: any number we
    // invented would be a guess, and the quota error is the real signal. What
    // must hold is that the caller — which has ALREADY put the file in
    // Downloads — carries on as if nothing happened.
    setError = new Error('QUOTA_BYTES quota exceeded');

    await expect(
      stashPendingVaultRescue({ markdown: 'x'.repeat(64), title: 'Big' }),
    ).resolves.toBe(false);
    expect(await readPendingVaultRescue()).toBeNull();
  });

  it('reports success so a caller can log the difference', async () => {
    expect(
      await stashPendingVaultRescue({ markdown: 'a', title: 'A' }),
    ).toBe(true);
  });
});

describe('readPendingVaultRescue', () => {
  it('is null when nothing was stashed', async () => {
    expect(await readPendingVaultRescue()).toBeNull();
  });

  it('is null for a corrupt or tampered entry rather than throwing', async () => {
    // Same defensive posture as readAndConsumeHandoff: a bad value degrades
    // to "no offer", never to a broken popup.
    store.set(PENDING_VAULT_RESCUE_KEY, { markdown: 42, title: null });
    expect(await readPendingVaultRescue()).toBeNull();
  });

  it('is null for an empty markdown — there would be nothing to write', async () => {
    store.set(PENDING_VAULT_RESCUE_KEY, { markdown: '', title: 'Empty' });
    expect(await readPendingVaultRescue()).toBeNull();
  });

  it('is null when the storage area itself is unavailable', async () => {
    getError = new Error('No storage area');
    expect(await readPendingVaultRescue()).toBeNull();
  });
});

describe('clearPendingVaultRescue', () => {
  it('removes the key so the offer does not come back', async () => {
    await stashPendingVaultRescue({ markdown: 'a', title: 'A' });
    await clearPendingVaultRescue();
    expect(await readPendingVaultRescue()).toBeNull();
  });

  it('never throws when there is nothing to remove', async () => {
    await expect(clearPendingVaultRescue()).resolves.toBeUndefined();
  });
});
