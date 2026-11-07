// P3 Safari: save a Markdown file from the background page. Every Markdown
// save on Safari comes here: popup, shortcuts, context menu.
//
// Safari has no `downloads` API. In order:
//   1. The clipped page itself clicks an <a download> with a data: URL
//      (what Obsidian Web Clipper does on Safari). Safari asks once per site
//      "Allow downloads on <site>?" and lists the file in its Downloads.
//   2. No page to use (e.g. the Edit tab): a short-lived extension tab
//      (entrypoints/safari-save) does the same. An <a download> does nothing
//      in the background page. The tab is visible and stays 10 s, because a
//      download can wait on a Safari prompt; closing it after 1 s stopped an
//      18 KB clip at 0 KB.
// The caller learns which way it went, so the toast can say where to look.
//
// Free edition: the store build first asks its macOS container app to write
// the file into ~/Downloads over native messaging. The open-source build has
// no container app of its own and no `nativeMessaging` permission, so it
// starts at the in-page download.

export const SAFARI_SAVE_DONE = 'SAFARI_SAVE_DONE';

export function safariSaveKey(id: string): string {
  return `clipper:safariSave:${id}`;
}

const TIMEOUT_MS = 30_000;
export const SAFARI_SAVE_TAB_MS = 10_000;

/**
 * Where a Safari save went. `downloads-folder`: the app wrote it into
 * ~/Downloads (under `filename`, which may carry " 2" etc.).
 * `safari-download`: Safari downloads it as a web download, after its
 * per-site prompt if needed.
 */
export interface SafariSaveResult {
  savedTo: 'downloads-folder' | 'safari-download';
  filename: string;
}

/**
 * Save `markdown` as `filename` (with extension). `tabId` is the clipped
 * page, used for the in-page download.
 */
export async function safariSave(
  markdown: string,
  filename: string,
  tabId?: number,
): Promise<SafariSaveResult> {
  if (tabId !== undefined && (await saveInPage(tabId, markdown, filename))) {
    return { savedTo: 'safari-download', filename };
  }
  await saveThroughTab(markdown, filename);
  return { savedTo: 'safari-download', filename };
}

/** Click an <a download> inside the clipped page. False if the page refuses. */
async function saveInPage(tabId: number, markdown: string, filename: string): Promise<boolean> {
  try {
    await browser.scripting.executeScript({
      target: { tabId },
      func: (name: string, href: string) => {
        const a = document.createElement('a');
        a.href = href;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
      },
      args: [filename, `data:text/markdown;charset=utf-8,${encodeURIComponent(markdown)}`],
    });
    return true;
  } catch {
    return false;
  }
}

async function saveThroughTab(markdown: string, filename: string): Promise<void> {
  const id = crypto.randomUUID();
  await browser.storage.local.set({ [safariSaveKey(id)]: { markdown, filename } });
  let tabId: number | undefined;
  try {
    const done = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => finish(false), TIMEOUT_MS);
      function finish(ok: boolean): void {
        clearTimeout(timer);
        browser.runtime.onMessage.removeListener(listener);
        resolve(ok);
      }
      function listener(msg: unknown, sender: { id?: string }): false {
        const m = msg as { type?: unknown; id?: unknown; ok?: unknown } | null;
        if (sender.id === browser.runtime.id && m?.type === SAFARI_SAVE_DONE && m.id === id) {
          finish(m.ok === true);
        }
        return false;
      }
      browser.runtime.onMessage.addListener(listener);
    });
    const tab = await browser.tabs.create({
      url: `${browser.runtime.getURL('/safari-save.html' as never)}#${id}`,
      active: true,
    });
    tabId = tab.id;
    if (!(await done)) throw new Error('Safari did not save the file');
  } finally {
    if (tabId !== undefined) await browser.tabs.remove(tabId).catch(() => undefined);
    await browser.storage.local.remove(safariSaveKey(id)).catch(() => undefined);
  }
}
