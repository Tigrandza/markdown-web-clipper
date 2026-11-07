// P3 Safari — save order: the clipped page first, then a helper tab; and the
// toast names the place.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { safariSave } from './safariSave';
import { safariSaveToast } from './safariSaveToast';

let executeScript: ReturnType<typeof vi.fn>;

beforeEach(() => {
  executeScript = vi.fn(async () => []);
  (globalThis as unknown as { browser: unknown }).browser = {
    runtime: { id: 'self', onMessage: { addListener: vi.fn(), removeListener: vi.fn() } },
    scripting: { executeScript },
    storage: { local: { set: vi.fn(), remove: vi.fn(async () => undefined) } },
    tabs: { create: vi.fn(), remove: vi.fn() },
  };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    i18n: { getMessage: (key: string, subs: string[]) => `${key}:${subs.join(',')}` },
  };
});

describe('safariSave', () => {
  it('downloads inside the clipped page', async () => {
    await expect(safariSave('# é', 'Page.md', 5)).resolves.toEqual({
      savedTo: 'safari-download',
      filename: 'Page.md',
    });
    const call = executeScript.mock.calls[0]![0] as { target: { tabId: number }; args: string[] };
    expect(call.target).toEqual({ tabId: 5 });
    expect(call.args).toEqual(['Page.md', `data:text/markdown;charset=utf-8,${encodeURIComponent('# é')}`]);
  });
});

describe('safariSaveToast', () => {
  it('names the Downloads folder for an app write and Safari Downloads otherwise', () => {
    expect(safariSaveToast({ savedTo: 'downloads-folder', filename: 'a.md' })).toBe('toast_saved_to_downloads_folder:a.md');
    expect(safariSaveToast({ savedTo: 'safari-download', filename: 'a.md' })).toBe('toast_saving_safari_download:a.md');
    expect(safariSaveToast(undefined)).toBeNull();
  });
});
