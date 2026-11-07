// src/lib/messages/sendToTabWithInjection.ts
//
// Defensive wrapper around `browser.tabs.sendMessage(tabId, msg)`.
//
// PROBLEM (UAT bug, plan 02-08 Task 4):
//   Manifest `content_scripts` declarations only auto-inject the CS on NEW
//   navigations *after* the extension is installed/loaded. Any tab that was
//   already open at install/reload time has NO content script attached, so
//   `browser.tabs.sendMessage(tab.id, ...)` rejects with the canonical
//   "Could not establish connection. Receiving end does not exist." error.
//
//   The user's reproduction: "rebuilt + reloaded the extension and tried
//   again" on the same tab they had open before the reload. Clicking any
//   destination button fired runPipeline → tabs.sendMessage(CLIP_TAB) →
//   that error → toErrorEnvelope wrapped it into the JSON the user pasted.
//
// SOLUTION:
//   Catch that specific connection error, programmatically inject the CS
//   via `chrome.scripting.executeScript({target:{tabId}, files:[...]})`,
//   then retry the original sendMessage. Requires the `scripting`
//   permission (already in wxt.config.ts manifest.permissions) and is the
//   pattern Chrome's own MV3 docs recommend for "extension was reloaded
//   while tabs are open" recovery.
//
// SCOPE:
//   - Only retries on the exact connection-error string. All other rejections
//     (e.g. CS handler threw) propagate unchanged so callers can still use
//     their own error envelopes.
//   - Programmatic injection is silently skipped on URLs where executeScript
//     is forbidden (chrome://, chrome-extension://, the Web Store, etc.) —
//     in those cases the original error is re-thrown so the caller can show
//     a "this page can't be clipped" message.
//
// NOT IN SCOPE:
//   - We do NOT call this from the content script itself (CSes don't send
//     messages to other tabs).
//   - We do NOT replace `browser.runtime.sendMessage` (popup/SW/offscreen
//     IPC) — that's a different message channel with its own listener model.

// WR-07 (phase 07.1 plan 06): the bundle path is imported, not re-declared.
// It used to be a second, independent copy of the same string literal, with
// nothing checking either against WXT's real output layout. If WXT renamed the
// emitted file, this injection and `registerContentScripts` would fail at
// runtime in two different places for the same reason. One constant now, and
// `scripts/check-bundle-size.ts` asserts it against the actual build.
import { CONTENT_SCRIPT_FILE } from '@/lib/observe/fromLoad';

const CONNECTION_ERROR_MARKERS = [
  'Could not establish connection',
  'Receiving end does not exist',
  'message channel is closed',
];

/**
 * Send a message to the content script in `tabId`. If the CS isn't loaded
 * (extension was reloaded while the tab was already open), programmatically
 * inject it via `chrome.scripting.executeScript` and retry once.
 *
 * Returns the response envelope the CS handler called `sendResponse` with.
 * Re-throws any error that isn't the recoverable connection-error case.
 */
export async function sendToTabWithInjection<T = unknown>(
  tabId: number,
  message: unknown,
): Promise<T> {
  try {
    const reply = await browser.tabs.sendMessage(tabId, message);
    // P3 Safari: a tab with no content script answers `undefined` instead of
    // rejecting with "Receiving end does not exist", so treat it the same.
    if (import.meta.env.SAFARI && reply === undefined) {
      throw new Error('Receiving end does not exist (Safari: no reply)');
    }
    return reply as T;
  } catch (err) {
    if (!isConnectionError(err)) throw err;

    // Try to inject the content script and retry once. If injection itself
    // fails (chrome:// page, no host permission, etc.), surface the ORIGINAL
    // connection error — it's the more meaningful diagnostic for the caller.
    try {
      await injectContentScript(tabId);
    } catch {
      throw err;
    }

    return (await browser.tabs.sendMessage(tabId, message)) as T;
  }
}

function isConnectionError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : err && typeof err === 'object' && 'message' in err
          ? String((err as { message: unknown }).message)
          : '';
  return CONNECTION_ERROR_MARKERS.some((marker) => msg.includes(marker));
}

async function injectContentScript(tabId: number): Promise<void> {
  // `browser.scripting` is the WebExtensions polyfill name; the underlying
  // chrome API is `chrome.scripting`. WXT exposes both. Prefer the namespaced
  // `browser.scripting` for consistency with the rest of the codebase.
  const scripting = (browser as unknown as {
    scripting?: {
      executeScript: (args: {
        target: { tabId: number };
        files: string[];
      }) => Promise<unknown>;
    };
  }).scripting;
  if (!scripting?.executeScript) {
    throw new Error('chrome.scripting API unavailable');
  }
  await scripting.executeScript({
    target: { tabId },
    files: [CONTENT_SCRIPT_FILE],
  });
}
