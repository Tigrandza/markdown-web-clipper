// Unit tests for the SW/popup → CS message helper that recovers from the
// "extension reloaded with tab already open" failure mode.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { sendToTabWithInjection } from '../../src/lib/messages/sendToTabWithInjection';

interface BrowserStub {
  tabs: { sendMessage: ReturnType<typeof vi.fn> };
  scripting: { executeScript: ReturnType<typeof vi.fn> };
}

let stub: BrowserStub;

beforeEach(() => {
  stub = {
    tabs: { sendMessage: vi.fn() },
    scripting: { executeScript: vi.fn() },
  };
  // The helper reads `browser` as a global; install our stub.
  (globalThis as unknown as { browser: BrowserStub }).browser = stub;
});

afterEach(() => {
  delete (globalThis as { browser?: unknown }).browser;
});

describe('sendToTabWithInjection — happy path', () => {
  it('forwards the message and returns the response when CS is loaded', async () => {
    stub.tabs.sendMessage.mockResolvedValueOnce({ ok: true, payload: 'hi' });
    const result = await sendToTabWithInjection<{ ok: true; payload: string }>(
      42,
      { type: 'CLIP_TAB' },
    );
    expect(result).toEqual({ ok: true, payload: 'hi' });
    expect(stub.tabs.sendMessage).toHaveBeenCalledTimes(1);
    expect(stub.tabs.sendMessage).toHaveBeenCalledWith(42, { type: 'CLIP_TAB' });
    expect(stub.scripting.executeScript).not.toHaveBeenCalled();
  });
});

describe('sendToTabWithInjection — recovery path', () => {
  it('injects CS and retries when sendMessage fails with the canonical connection error', async () => {
    const connError = new Error(
      'Could not establish connection. Receiving end does not exist.',
    );
    stub.tabs.sendMessage
      .mockRejectedValueOnce(connError)
      .mockResolvedValueOnce({ ok: true });
    stub.scripting.executeScript.mockResolvedValueOnce(undefined);

    const result = await sendToTabWithInjection(42, { type: 'CLIP_TAB' });
    expect(result).toEqual({ ok: true });
    expect(stub.scripting.executeScript).toHaveBeenCalledWith({
      target: { tabId: 42 },
      files: ['content-scripts/content.js'],
    });
    expect(stub.tabs.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('also recovers from the "Receiving end does not exist" only variant', async () => {
    stub.tabs.sendMessage
      .mockRejectedValueOnce(new Error('Receiving end does not exist'))
      .mockResolvedValueOnce({ ok: true });
    stub.scripting.executeScript.mockResolvedValueOnce(undefined);
    await expect(
      sendToTabWithInjection(1, { type: 'CLIP_TAB' }),
    ).resolves.toEqual({ ok: true });
  });

  it('also recovers from the "message channel is closed" variant', async () => {
    stub.tabs.sendMessage
      .mockRejectedValueOnce(new Error('The message channel is closed.'))
      .mockResolvedValueOnce({ ok: true });
    stub.scripting.executeScript.mockResolvedValueOnce(undefined);
    await expect(
      sendToTabWithInjection(1, { type: 'CLIP_TAB' }),
    ).resolves.toEqual({ ok: true });
  });
});

describe('sendToTabWithInjection — failure paths', () => {
  it('re-throws the original connection error when injection itself fails (chrome:// page)', async () => {
    const connError = new Error('Could not establish connection.');
    stub.tabs.sendMessage.mockRejectedValueOnce(connError);
    stub.scripting.executeScript.mockRejectedValueOnce(
      new Error('Cannot access a chrome:// URL'),
    );
    await expect(
      sendToTabWithInjection(1, { type: 'CLIP_TAB' }),
    ).rejects.toThrow('Could not establish connection.');
    // Original sendMessage attempted once, then injection failed — no retry.
    expect(stub.tabs.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('does NOT inject for non-connection errors (e.g. CS handler threw)', async () => {
    stub.tabs.sendMessage.mockRejectedValueOnce(
      new Error('Defuddle blew up'),
    );
    await expect(
      sendToTabWithInjection(1, { type: 'CLIP_TAB' }),
    ).rejects.toThrow('Defuddle blew up');
    expect(stub.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('throws when chrome.scripting API is unavailable', async () => {
    const connError = new Error('Could not establish connection.');
    stub.tabs.sendMessage.mockRejectedValueOnce(connError);
    // Strip the scripting API from the stub.
    (globalThis as unknown as { browser: { scripting?: unknown } }).browser
      .scripting = undefined as unknown as BrowserStub['scripting'];
    await expect(
      sendToTabWithInjection(1, { type: 'CLIP_TAB' }),
    ).rejects.toThrow('Could not establish connection.');
  });

  it('does not retry indefinitely — only one injection attempt', async () => {
    const connError = new Error('Could not establish connection.');
    stub.tabs.sendMessage.mockRejectedValue(connError);
    stub.scripting.executeScript.mockResolvedValue(undefined);
    await expect(
      sendToTabWithInjection(1, { type: 'CLIP_TAB' }),
    ).rejects.toThrow('Could not establish connection.');
    // First attempt fails, injection succeeds, second attempt fails — no third.
    expect(stub.tabs.sendMessage).toHaveBeenCalledTimes(2);
    expect(stub.scripting.executeScript).toHaveBeenCalledTimes(1);
  });
});
