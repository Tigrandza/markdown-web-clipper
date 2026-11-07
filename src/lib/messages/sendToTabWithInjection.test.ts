// P3 Safari — a tab with no content script answers `undefined` in Safari
// (Chrome rejects with "Receiving end does not exist"). Both must inject
// the content script and retry once.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { sendToTabWithInjection } from './sendToTabWithInjection';

let sendMessage: ReturnType<typeof vi.fn>;
let executeScript: ReturnType<typeof vi.fn>;

beforeEach(() => {
  sendMessage = vi.fn();
  executeScript = vi.fn(async () => []);
  (globalThis as unknown as { browser: unknown }).browser = {
    tabs: { sendMessage },
    scripting: { executeScript },
  };
});
afterEach(() => vi.unstubAllEnvs());

describe('sendToTabWithInjection', () => {
  it('Chrome: injects and retries on "Receiving end does not exist"', async () => {
    sendMessage
      .mockRejectedValueOnce(new Error('Could not establish connection. Receiving end does not exist.'))
      .mockResolvedValueOnce({ ok: true });
    await expect(sendToTabWithInjection(7, { type: 'CLIP_TAB' })).resolves.toEqual({ ok: true });
    expect(executeScript).toHaveBeenCalledOnce();
  });

  it('Chrome: an undefined reply is returned as is (no injection)', async () => {
    sendMessage.mockResolvedValueOnce(undefined);
    await expect(sendToTabWithInjection(7, { type: 'CLIP_TAB' })).resolves.toBeUndefined();
    expect(executeScript).not.toHaveBeenCalled();
  });

  it('Safari: an undefined reply injects the content script and retries', async () => {
    vi.stubEnv('SAFARI', true as unknown as string);
    sendMessage.mockResolvedValueOnce(undefined).mockResolvedValueOnce({ ok: true });
    await expect(sendToTabWithInjection(7, { type: 'CLIP_TAB' })).resolves.toEqual({ ok: true });
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 7 },
      files: ['content-scripts/content.js'],
    });
  });
});
