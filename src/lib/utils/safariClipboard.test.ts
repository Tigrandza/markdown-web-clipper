// P3 Safari — the clipboard write starts inside the click and gets its text
// later (ClipboardItem with a Promise value).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { startSafariClipboardWrite } from './safariClipboard';

let written: Array<Record<string, Promise<Blob>>>;
let write: ReturnType<typeof vi.fn>;

beforeEach(() => {
  written = [];
  (globalThis as unknown as { ClipboardItem: unknown }).ClipboardItem = class {
    constructor(readonly items: Record<string, Promise<Blob>>) {}
  };
  write = vi.fn(async (items: Array<{ items: Record<string, Promise<Blob>> }>) => {
    written.push(items[0]!.items);
    await items[0]!.items['text/plain'];
  });
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { write } }, configurable: true });
});

describe('startSafariClipboardWrite', () => {
  it('starts the write at once and resolves it with the text later', async () => {
    const copy = startSafariClipboardWrite();
    expect(write).toHaveBeenCalledOnce();
    await copy.finish('# hello');
    const blob = await written[0]!['text/plain'];
    expect(await blob!.text()).toBe('# hello');
  });

  it('cancel drops the pending write without an unhandled rejection', async () => {
    const copy = startSafariClipboardWrite();
    copy.cancel();
    await expect(written[0]!['text/plain']).rejects.toThrow('clip failed');
  });
});
