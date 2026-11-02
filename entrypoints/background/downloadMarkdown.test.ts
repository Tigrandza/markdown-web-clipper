// P2 Firefox (quick-261031-3nw): downloadMarkdown's URL scheme per build.
// Chrome keeps the data: URL (a service worker cannot hand blob: URLs to
// chrome.downloads); Firefox refuses data: URLs, so it gets a Blob URL that is
// revoked only once the download has ended.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./offscreen', () => ({
  ensureOffscreenDocument: vi.fn(async () => undefined),
  sendToOffscreen: vi.fn(async () => undefined),
}));

type Delta = { id: number; state?: { current?: string } };
let downloads: Array<{ url: string; filename: string }>;
let changeListeners: Array<(d: Delta) => void>;

beforeEach(() => {
  downloads = [];
  changeListeners = [];
  const browser = {
    runtime: { id: 'self', getURL: (p: string) => p },
    downloads: {
      download: vi.fn(async (opts: { url: string; filename: string }) => {
        downloads.push(opts);
        return 7;
      }),
      onChanged: {
        addListener: vi.fn((l: (d: Delta) => void) => changeListeners.push(l)),
        removeListener: vi.fn((l: (d: Delta) => void) => {
          changeListeners = changeListeners.filter((x) => x !== l);
        }),
      },
    },
  };
  (globalThis as any).browser = browser;
  (globalThis as any).chrome = browser;
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('downloadMarkdown', () => {
  it('Chrome: data: URL, no change listener', async () => {
    const { downloadMarkdown } = await import('./contextMenus');
    await downloadMarkdown('# Hi', 'My note');
    expect(downloads).toHaveLength(1);
    expect(downloads[0]!.url.startsWith('data:text/markdown;base64,')).toBe(true);
    expect(downloads[0]!.filename).toBe('My note.md');
    expect(changeListeners).toHaveLength(0);
  });

  it('Firefox: Blob URL, revoked only after the download completes', async () => {
    vi.stubEnv('FIREFOX', 'true');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const { downloadMarkdown } = await import('./contextMenus');
    await downloadMarkdown('# Hi', 'My note');

    expect(downloads[0]!.url.startsWith('blob:')).toBe(true);
    expect(downloads[0]!.filename).toBe('My note.md');
    expect(revoke).not.toHaveBeenCalled();

    // Another download finishing must not revoke ours.
    changeListeners[0]!({ id: 99, state: { current: 'complete' } });
    changeListeners[0]!({ id: 7, state: { current: 'in_progress' } });
    expect(revoke).not.toHaveBeenCalled();

    changeListeners[0]!({ id: 7, state: { current: 'complete' } });
    expect(revoke).toHaveBeenCalledWith(downloads[0]!.url);
    expect(changeListeners).toHaveLength(0);
  });

  it('Firefox: revokes at once when the download call throws', async () => {
    vi.stubEnv('FIREFOX', 'true');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    (globalThis as any).browser.downloads.download = vi.fn(async () => {
      throw new Error('denied');
    });
    const { downloadMarkdown } = await import('./contextMenus');
    await expect(downloadMarkdown('# Hi', 'x')).rejects.toThrow('denied');
    expect(revoke).toHaveBeenCalledTimes(1);
  });
});
