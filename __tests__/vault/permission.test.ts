import { describe, it, expect, vi } from 'vitest';
import { ensurePermission } from '../../src/lib/vault/permission';

type FsaPermState = 'granted' | 'denied' | 'prompt';

function fakeHandle(state: FsaPermState, requested?: FsaPermState) {
  return {
    queryPermission: vi.fn(async () => state),
    requestPermission: vi.fn(async () => requested ?? state),
  } as unknown as FileSystemDirectoryHandle;
}

describe('ensurePermission', () => {
  it('returns no-handle when handle is undefined', async () => {
    expect(await ensurePermission(undefined, { canRequest: true })).toEqual({
      ok: false,
      reason: 'no-handle',
    });
  });

  it('returns ok when granted (no request needed)', async () => {
    const h = fakeHandle('granted');
    expect(await ensurePermission(h, { canRequest: false })).toEqual({ ok: true });
    // requestPermission must NOT be called when already granted
    expect(
      (h as unknown as { requestPermission: ReturnType<typeof vi.fn> }).requestPermission,
    ).not.toHaveBeenCalled();
  });

  it('returns needs-reprompt on prompt + canRequest=false (offscreen path, Reframing 1)', async () => {
    const h = fakeHandle('prompt');
    expect(await ensurePermission(h, { canRequest: false })).toEqual({
      ok: false,
      reason: 'needs-reprompt',
    });
    // Offscreen MUST never call requestPermission (no transient activation)
    expect(
      (h as unknown as { requestPermission: ReturnType<typeof vi.fn> }).requestPermission,
    ).not.toHaveBeenCalled();
  });

  it('returns denied on denied + canRequest=false', async () => {
    expect(await ensurePermission(fakeHandle('denied'), { canRequest: false })).toEqual({
      ok: false,
      reason: 'denied',
    });
  });

  it('calls requestPermission on prompt + canRequest=true (popup path)', async () => {
    const h = fakeHandle('prompt', 'granted');
    expect(await ensurePermission(h, { canRequest: true })).toEqual({ ok: true });
    expect(
      (h as unknown as { requestPermission: ReturnType<typeof vi.fn> }).requestPermission,
    ).toHaveBeenCalledWith({ mode: 'readwrite' });
  });

  it('returns denied when requestPermission returns denied', async () => {
    expect(await ensurePermission(fakeHandle('prompt', 'denied'), { canRequest: true })).toEqual({
      ok: false,
      reason: 'denied',
    });
  });

  it('returns needs-reprompt when requestPermission returns prompt (user dismissed)', async () => {
    expect(await ensurePermission(fakeHandle('prompt', 'prompt'), { canRequest: true })).toEqual({
      ok: false,
      reason: 'needs-reprompt',
    });
  });

  it('queryPermission is called with mode:readwrite', async () => {
    const h = fakeHandle('granted');
    await ensurePermission(h, { canRequest: false });
    expect(
      (h as unknown as { queryPermission: ReturnType<typeof vi.fn> }).queryPermission,
    ).toHaveBeenCalledWith({ mode: 'readwrite' });
  });
});
