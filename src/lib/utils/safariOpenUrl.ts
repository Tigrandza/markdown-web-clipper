// P3 Safari: open an obsidian:// link from the background page.
//
// Safari ignores an extension's tabs.update({url: 'obsidian://…'}): the
// popup said "opened in Obsidian" and nothing happened (Obsidian Web Clipper
// has the same bug, same call). In order:
//   1. The clipped page navigates to it; Safari asks "Open in Obsidian?".
//   2. tabs.update, as on the other browsers.
//
// Free edition: the store build first asks its macOS container app to open
// the link over native messaging; the open-source build has no container app
// of its own, so it starts at the page.

export type SafariOpenRoute = 'page' | 'tab';

export async function safariOpenUrl(url: string): Promise<SafariOpenRoute> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) {
    try {
      await browser.scripting.executeScript({
        target: { tabId: tab.id },
        func: (href: string) => {
          window.location.href = href;
        },
        args: [url],
      });
      return 'page';
    } catch {
      // not a page we may script (e.g. a Safari page): fall through
    }
  }
  await browser.tabs.update({ url });
  return 'tab';
}
