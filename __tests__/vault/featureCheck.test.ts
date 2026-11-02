import { describe, it, expect, vi, afterEach } from 'vitest';
import { isFsaPersistentSupported } from '../../src/lib/vault/featureCheck';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('isFsaPersistentSupported', () => {
  it('returns true when requestPermission is in FileSystemHandle.prototype', () => {
    // Stub the global so the predicate has the right shape to inspect.
    class FakeFileSystemHandle {}
    (FakeFileSystemHandle.prototype as unknown as Record<string, unknown>).requestPermission =
      () => {};
    vi.stubGlobal('FileSystemHandle', FakeFileSystemHandle);
    expect(isFsaPersistentSupported()).toBe(true);
  });

  it('returns false when FileSystemHandle is undefined (sub-86 feature absence)', () => {
    vi.stubGlobal('FileSystemHandle', undefined);
    expect(isFsaPersistentSupported()).toBe(false);
  });

  it('returns false when FileSystemHandle exists but requestPermission absent', () => {
    class BareHandle {}
    vi.stubGlobal('FileSystemHandle', BareHandle);
    expect(isFsaPersistentSupported()).toBe(false);
  });

  it('returns false on the Firefox build even when the prototype has requestPermission', () => {
    // P2 Firefox (quick-261031-3nw): Firefox has FileSystemHandle (OPFS) but
    // no showDirectoryPicker, so the vault is never offered there.
    class FakeFileSystemHandle {}
    (FakeFileSystemHandle.prototype as unknown as Record<string, unknown>).requestPermission =
      () => {};
    vi.stubGlobal('FileSystemHandle', FakeFileSystemHandle);
    vi.stubEnv('FIREFOX', 'true');
    expect(isFsaPersistentSupported()).toBe(false);
  });
});
