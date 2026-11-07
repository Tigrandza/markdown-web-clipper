// P3 Safari — obsidian:// links: the clipped page first, then tabs.update.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { safariOpenUrl } from './safariOpenUrl';

let executeScript: ReturnType<typeof vi.fn>;
let update: ReturnType<typeof vi.fn>;
const URI = 'obsidian://new?file=Note&content=hi';

beforeEach(() => {
  executeScript = vi.fn(async () => []);
  update = vi.fn(async () => ({}));
  (globalThis as unknown as { browser: unknown }).browser = {
    scripting: { executeScript },
    tabs: { query: vi.fn(async () => [{ id: 9 }]), update },
  };
});

describe('safariOpenUrl', () => {
  it('navigates the clipped page', async () => {
    await expect(safariOpenUrl(URI)).resolves.toBe('page');
    const call = executeScript.mock.calls[0]![0] as { target: { tabId: number }; args: string[] };
    expect(call.target).toEqual({ tabId: 9 });
    expect(call.args).toEqual([URI]);
    expect(update).not.toHaveBeenCalled();
  });

  it('uses tabs.update when the page cannot be scripted', async () => {
    executeScript.mockRejectedValueOnce(new Error('no access'));
    await expect(safariOpenUrl(URI)).resolves.toBe('tab');
    expect(update).toHaveBeenCalledWith({ url: URI });
  });
});
