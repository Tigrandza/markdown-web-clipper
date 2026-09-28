// @vitest-environment happy-dom
//
// entrypoints/popup/components/useVaultRescue.test.tsx
//
// quick-260906-gej — the popup half of the rescue.
//
// The banner tells the user their clip went to Downloads and that opening
// Clipper will put it in the vault. This is the thing that has to be true when
// they do: one control, named after what it does, that writes the STASHED
// markdown — no page, no accumulator, no second pipeline run.
//
// Ordering (ensureGrantedVault as the first await) is pinned structurally in
// vaultRescueGesture.test.ts, for the reasons written there.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, cleanup, renderHook, act, waitFor } from '@testing-library/react';

// ---- chrome.storage.session stub (Map-backed) ---------------------------
const store = new Map<string, unknown>();

/** Every message the hook dispatched. */
const sent: Record<string, unknown>[] = [];
/** The reply SAVE_TO_VAULT should produce this run. */
let saveReply: Record<string, unknown> = { ok: true, savedAs: 'Clippings/x.md' };

const toastCalls: { kind: string; text: string }[] = [];
vi.mock('sonner', () => ({
  toast: {
    success: (text: string) => toastCalls.push({ kind: 'success', text }),
    error: (text: string) => toastCalls.push({ kind: 'error', text }),
    info: (text: string) => toastCalls.push({ kind: 'info', text }),
  },
}));

const storageSession = {
  get: vi.fn(async (key: string) =>
    store.has(key) ? { [key]: store.get(key) } : {},
  ),
  set: vi.fn(async (obj: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(obj)) store.set(k, v);
  }),
  remove: vi.fn(async (key: string) => {
    store.delete(key);
  }),
};

vi.stubGlobal('chrome', {
  i18n: { getMessage: (key: string) => key },
  storage: { session: storageSession },
  runtime: {
    sendMessage: vi.fn(async (msg: Record<string, unknown>) => {
      sent.push(msg);
      return saveReply;
    }),
  },
});
vi.stubGlobal('browser', (globalThis as any).chrome);

const { useVaultRescue } = await import('./useVaultRescue');
const { VaultRescueRow } = await import('./VaultRescueRow');
const { PENDING_VAULT_RESCUE_KEY } = await import('@/lib/vault/pendingRescue');

const CLIP = {
  markdown: '---\ntags: ["ai-chat"]\n---\n\n## Claude\n\nthe whole conversation',
  title: 'Simple moving average function',
};

/** A vault the grant callback can hand back. */
const VAULT = { id: 'v1', name: 'Notes' } as any;

beforeEach(() => {
  cleanup();
  store.clear();
  sent.length = 0;
  toastCalls.length = 0;
  saveReply = { ok: true, savedAs: 'Clippings/x.md' };
});

describe('VaultRescueRow visibility', () => {
  it('renders NOTHING when there is no pending rescue', () => {
    const { container } = render(
      <VaultRescueRow pending={null} busy={false} onRescue={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it('names the clip it would move, so the user knows which one it means', () => {
    const { container, getByRole } = render(
      <VaultRescueRow pending={CLIP} busy={false} onRescue={() => {}} />,
    );
    expect(container.textContent).toContain(CLIP.title);
    // English-only copy in code, no new locale key: the bundle is at its cap
    // and a key would fan out to 16 catalogs (the LIVE-17 precedent).
    expect(getByRole('button').textContent).toMatch(/vault/i);
  });

  it('disables the button while a rescue is in flight', () => {
    const { getByRole } = render(
      <VaultRescueRow pending={CLIP} busy={true} onRescue={() => {}} />,
    );
    expect((getByRole('button') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('useVaultRescue', () => {
  it('offers nothing when the session holds no degraded clip', async () => {
    const { result } = renderHook(() => useVaultRescue(async () => VAULT));
    await waitFor(() => expect(storageSession.get).toHaveBeenCalled());
    expect(result.current.pending).toBeNull();
  });

  it('picks up the stashed clip on mount', async () => {
    store.set(PENDING_VAULT_RESCUE_KEY, CLIP);
    const { result } = renderHook(() => useVaultRescue(async () => VAULT));
    await waitFor(() => expect(result.current.pending).not.toBeNull());
    expect(result.current.pending?.title).toBe(CLIP.title);
  });

  it('writes the STASHED markdown — not a fresh clip of the current tab', async () => {
    store.set(PENDING_VAULT_RESCUE_KEY, CLIP);
    const { result } = renderHook(() => useVaultRescue(async () => VAULT));
    await waitFor(() => expect(result.current.pending).not.toBeNull());

    await act(async () => {
      await result.current.rescue();
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      type: 'SAVE_TO_VAULT',
      markdown: CLIP.markdown,
      title: CLIP.title,
      vaultId: 'v1',
    });
  });

  it('SUCCESS clears the key so the offer does not come back', async () => {
    store.set(PENDING_VAULT_RESCUE_KEY, CLIP);
    const { result } = renderHook(() => useVaultRescue(async () => VAULT));
    await waitFor(() => expect(result.current.pending).not.toBeNull());

    await act(async () => {
      await result.current.rescue();
    });

    expect(store.has(PENDING_VAULT_RESCUE_KEY)).toBe(false);
    expect(result.current.pending).toBeNull();
    expect(toastCalls.some((t) => t.kind === 'success')).toBe(true);
  });

  it('FAILURE keeps the key — the Downloads copy is still the fallback', async () => {
    // The user can fix whatever blocked the write (a folder they renamed, a
    // full disk) and press it again. Dropping the offer on a failed write
    // would strand them with a file in Downloads and no button.
    store.set(PENDING_VAULT_RESCUE_KEY, CLIP);
    saveReply = { ok: false, error: { message: 'No space left on device' } };
    const { result } = renderHook(() => useVaultRescue(async () => VAULT));
    await waitFor(() => expect(result.current.pending).not.toBeNull());

    await act(async () => {
      await result.current.rescue();
    });

    expect(store.has(PENDING_VAULT_RESCUE_KEY)).toBe(true);
    expect(result.current.pending).not.toBeNull();
    const err = toastCalls.find((t) => t.kind === 'error');
    // Says WHY, rather than a vague apology.
    expect(err?.text).toMatch(/No space left on device/);
  });

  it('a cancelled grant writes nothing and keeps the offer', async () => {
    // `ensureGrantedVault` returns null when the user dismisses the picker or
    // a cloud-sync alert is pending. That is not a failure to report — it is
    // the user saying "not now".
    store.set(PENDING_VAULT_RESCUE_KEY, CLIP);
    const { result } = renderHook(() => useVaultRescue(async () => null));
    await waitFor(() => expect(result.current.pending).not.toBeNull());

    await act(async () => {
      await result.current.rescue();
    });

    expect(sent).toHaveLength(0);
    expect(store.has(PENDING_VAULT_RESCUE_KEY)).toBe(true);
    expect(toastCalls).toHaveLength(0);
  });

  it('a throwing grant reports instead of leaving the popup silent', async () => {
    // `requestPermission()` throws SecurityError once the activation window
    // has expired. Swallowing that is the failure mode LIVE-17 was fixed for.
    store.set(PENDING_VAULT_RESCUE_KEY, CLIP);
    const { result } = renderHook(() =>
      useVaultRescue(async () => {
        throw new DOMException('activation expired', 'SecurityError');
      }),
    );
    await waitFor(() => expect(result.current.pending).not.toBeNull());

    await act(async () => {
      await result.current.rescue();
    });

    expect(sent).toHaveLength(0);
    expect(store.has(PENDING_VAULT_RESCUE_KEY)).toBe(true);
    expect(toastCalls.some((t) => t.kind === 'error')).toBe(true);
    expect(result.current.busy).toBe(false);
  });

  it('ignores a second press while the first is still in flight', async () => {
    store.set(PENDING_VAULT_RESCUE_KEY, CLIP);
    const { result } = renderHook(() => useVaultRescue(async () => VAULT));
    await waitFor(() => expect(result.current.pending).not.toBeNull());

    await act(async () => {
      await Promise.all([result.current.rescue(), result.current.rescue()]);
    });

    // One press, one note. A double-click must not write the file twice —
    // the vault writer would de-duplicate it into `…-1.md`.
    expect(sent).toHaveLength(1);
  });
});
