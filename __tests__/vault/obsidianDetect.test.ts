// __tests__/vault/obsidianDetect.test.ts
// D-24 — `.obsidian/` subdirectory probe with NotFoundError discrimination.
// Mirrors src/lib/vault/paths.ts NotFoundError handling pattern.

import { describe, it, expect, vi } from 'vitest';
import { isObsidianVault } from '../../src/lib/vault/obsidianDetect';

function makeHandle(behavior: 'exists' | 'notfound' | 'security' | 'typeerror'): FileSystemDirectoryHandle {
  const getDirectoryHandle = vi.fn(async (name: string) => {
    if (name !== '.obsidian') {
      throw new DOMException(`Unexpected name: ${name}`, 'TypeMismatchError');
    }
    if (behavior === 'exists') {
      return { name: '.obsidian', kind: 'directory' } as unknown as FileSystemDirectoryHandle;
    }
    if (behavior === 'notfound') {
      throw new DOMException('Not found', 'NotFoundError');
    }
    if (behavior === 'security') {
      throw new DOMException('Permission denied', 'SecurityError');
    }
    if (behavior === 'typeerror') {
      throw new TypeError('not a DOMException');
    }
    throw new Error('unreachable');
  });
  return { getDirectoryHandle, kind: 'directory', name: 'TestVault' } as unknown as FileSystemDirectoryHandle;
}

describe('isObsidianVault (D-24)', () => {
  it('Test 18: returns true when .obsidian/ exists', async () => {
    const h = makeHandle('exists');
    expect(await isObsidianVault(h)).toBe(true);
  });

  it('Test 19: returns false on DOMException NotFoundError', async () => {
    const h = makeHandle('notfound');
    expect(await isObsidianVault(h)).toBe(false);
  });

  it('Test 20: re-throws SecurityError (does NOT swallow non-NotFound errors)', async () => {
    const h = makeHandle('security');
    await expect(isObsidianVault(h)).rejects.toThrow(/Permission denied/);
  });

  it('re-throws non-DOMException errors (e.g. TypeError)', async () => {
    const h = makeHandle('typeerror');
    await expect(isObsidianVault(h)).rejects.toThrow(/not a DOMException/);
  });

  it('calls getDirectoryHandle with name=".obsidian" and create=false', async () => {
    const h = makeHandle('exists');
    await isObsidianVault(h);
    const spy = h.getDirectoryHandle as unknown as ReturnType<typeof vi.fn>;
    expect(spy).toHaveBeenCalledWith('.obsidian', { create: false });
  });
});
