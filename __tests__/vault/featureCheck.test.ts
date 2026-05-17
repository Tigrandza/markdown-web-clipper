import { describe, it, expect, vi, afterEach } from 'vitest';
import { isFsaPersistentSupported } from '../../src/lib/vault/featureCheck';

afterEach(() => {
  vi.unstubAllGlobals();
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
});
