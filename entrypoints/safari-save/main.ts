// P3 Safari: the fallback Markdown save when the Clipper app cannot write the
// file (iOS/iPadOS, or no app). See src/lib/utils/safariSave.ts.
//
// An <a download> works in an extension tab, even without a click, but not
// in the background page and not reliably in the popup (it opened the blob
// URL as a page). The background opens this page with an id in the hash; the
// page reads the file from storage, saves it, says so on screen, and the
// background closes the tab SAFARI_SAVE_TAB_MS later, so a Safari prompt
// about the download has time to be answered.

import { SAFARI_SAVE_DONE, SAFARI_SAVE_TAB_MS, safariSaveKey } from '@/lib/utils/safariSave';

async function main(): Promise<void> {
  const id = location.hash.slice(1);
  const key = safariSaveKey(id);
  const stored = (await browser.storage.local.get(key))[key] as
    | { markdown: string; filename: string }
    | undefined;
  await browser.storage.local.remove(key);
  if (!stored) {
    await browser.runtime.sendMessage({ type: SAFARI_SAVE_DONE, id, ok: false });
    return;
  }
  const a = document.createElement('a');
  a.href = `data:text/markdown;charset=utf-8,${encodeURIComponent(stored.markdown)}`;
  a.download = stored.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  const note = document.createElement('p');
  note.style.cssText = 'font: 15px -apple-system, sans-serif; margin: 2em; text-align: center';
  note.textContent = `Saving ${stored.filename} to Downloads. If Safari asks, allow the download. This tab closes by itself.`;
  document.body.appendChild(note);
  setTimeout(
    () => void browser.runtime.sendMessage({ type: SAFARI_SAVE_DONE, id, ok: true }),
    SAFARI_SAVE_TAB_MS,
  );
}

void main();
