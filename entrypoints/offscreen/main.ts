// entrypoints/offscreen/main.ts
//
// The offscreen document's entry. All message handling lives in ./handler.ts
// (P2 Firefox, quick-261031-3nw: the Firefox background page runs the same
// handler in-process, because Firefox has no chrome.offscreen).

import { runOffscreenMessage } from './handler';

browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // W-04 / 02-REVIEW.md — defense-in-depth sender check. Same rationale
  // as the SW listener (entrypoints/background/index.ts). The offscreen
  // page handles privileged operations (SAVE_TO_VAULT writes to disk via
  // the FSA handle) so we explicitly reject anything that doesn't
  // originate from our own extension's contexts. The check is a no-op
  // today (the manifest has no externally_connectable block), but it
  // hard-stops accidental privilege exposure on any future loosening.
  if (sender.id !== browser.runtime.id) return false;
  void runOffscreenMessage(msg, sendResponse);
  return true; // keep channel open for async sendResponse
});
