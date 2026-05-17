import { describe, it, expect, vi } from 'vitest';
import { uniquifyName } from '../../src/lib/vault/paths';

function fakeDir(existing: string[]) {
  return {
    getFileHandle: vi.fn(async (name: string) => {
      if (existing.includes(name)) return {} as FileSystemFileHandle;
      throw new DOMException('not found', 'NotFoundError');
    }),
  } as unknown as FileSystemDirectoryHandle;
}

describe('uniquifyName', () => {
  it('returns base on no collision', async () => {
    expect(await uniquifyName(fakeDir([]), 'Article', '.md')).toBe('Article.md');
  });

  it('returns -2 on first collision (D-09)', async () => {
    expect(await uniquifyName(fakeDir(['Article.md']), 'Article', '.md')).toBe('Article-2.md');
  });

  it('returns -3 on second collision', async () => {
    expect(
      await uniquifyName(fakeDir(['Article.md', 'Article-2.md']), 'Article', '.md'),
    ).toBe('Article-3.md');
  });

  it('handles image filename collision (D-29 caller)', async () => {
    expect(await uniquifyName(fakeDir(['photo.png']), 'photo', '.png')).toBe('photo-2.png');
  });

  it('keeps stepping past multiple gaps', async () => {
    expect(
      await uniquifyName(
        fakeDir(['x.md', 'x-2.md', 'x-3.md', 'x-4.md']),
        'x',
        '.md',
      ),
    ).toBe('x-5.md');
  });

  it('rethrows non-NotFoundError DOMException (T-FSA-01: no swallowing of unexpected errors)', async () => {
    const dir = {
      getFileHandle: vi.fn(async () => {
        throw new DOMException('something else', 'TypeMismatchError');
      }),
    } as unknown as FileSystemDirectoryHandle;
    await expect(uniquifyName(dir, 'x', '.md')).rejects.toThrow('something else');
  });

  it('T-FSA-01 invariant — output never contains path separators when input does not', async () => {
    // Caller is responsible for sanitizeFilename treatment; uniquifyName itself
    // does not introduce separators.
    const result = await uniquifyName(fakeDir(['Article.md']), 'Article', '.md');
    expect(result).not.toContain('/');
    expect(result).not.toContain('\\');
    expect(result).not.toContain('..');
  });
});
