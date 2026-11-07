// Offscreen lifecycle guard — only one offscreen doc per extension (Pitfall 4)
//
// P2 Firefox (quick-261031-3nw): Firefox has no chrome.offscreen, but its MV3
// background is an event page with a DOM, so the offscreen handler runs right
// here. `sendToOffscreen` is the one place that picks the route; every
// background caller goes through it instead of runtime.sendMessage.
import { hasOffscreen } from '@/lib/platform';

const OFFSCREEN_DOCUMENT_PATH = '/offscreen.html';

// Phase 4 plan-04-01 race-fix (RESEARCH §Pattern 1, lines 316-352):
// concurrency=2 batches WILL hit the create-race on the very first 2-tab run
// without an in-flight Promise lock. Two concurrent callers each see
// hasOffscreenDocument()===false and BOTH proceed to createDocument; the
// second call throws (Chrome enforces single-offscreen-per-extension). The
// cached promise lock is the standard MV3 pattern (Chrome's official
// offscreen-document-domparser sample uses this exact shape).
let creatingOffscreenDocument: Promise<void> | null = null;

export async function ensureOffscreenDocument(): Promise<void> {
  if (!hasOffscreen()) return; // Firefox: the handler lives in this page
  if (await hasOffscreenDocument()) return;
  if (creatingOffscreenDocument) {
    await creatingOffscreenDocument;
    return;
  }
  creatingOffscreenDocument = browser.offscreen.createDocument({
    // Cast: plan 08 (sibling wave-4 plan) creates the offscreen entrypoint
    // that adds '/offscreen.html' to WXT's generated PublicPath union. Until
    // plan 08 merges, the path string is not yet in the typed PublicPath set.
    url: browser.runtime.getURL(OFFSCREEN_DOCUMENT_PATH as never),
    reasons: [
      browser.offscreen.Reason.DOM_PARSER,
      browser.offscreen.Reason.CLIPBOARD,
    ],
    justification: 'Parse HTML with Defuddle, copy Markdown to clipboard',
  });
  try {
    await creatingOffscreenDocument;
  } finally {
    // Reset on BOTH success AND rejection so a transient failure doesn't
    // brick the offscreen pipeline forever (Test 4 in offscreen.test.ts).
    creatingOffscreenDocument = null;
  }
}

async function hasOffscreenDocument(): Promise<boolean> {
  // Open Question 3: getContexts may need `as any` cast in WXT TS until types catch up
  const runtimeAny = browser.runtime as unknown as {
    getContexts?: (filter: { contextTypes: string[]; documentUrls?: string[] }) => Promise<unknown[]>;
  };
  const contexts = await runtimeAny.getContexts?.({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [browser.runtime.getURL(OFFSCREEN_DOCUMENT_PATH as never)],
  });
  if (contexts != null) return contexts.length > 0;
  // Fallback for older Chrome: assume no offscreen doc and let createDocument throw if one exists
  return false;
}

/**
 * Send a PROCESS_HTML / SAVE_TO_VAULT / COPY_TO_CLIPBOARD message to the
 * offscreen handler and resolve with its answer.
 *
 * Chrome and Edge: `runtime.sendMessage`, exactly as before; the caller still
 * runs `ensureOffscreenDocument()` first. Firefox and Safari: the handler runs
 * in this background page. A page never receives its own runtime messages, so the
 * call is direct.
 */
export async function sendToOffscreen(msg: Record<string, unknown>): Promise<unknown> {
  if (import.meta.env.FIREFOX || import.meta.env.SAFARI) {
    const { runOffscreenMessage } = await import('../offscreen/handler');
    return new Promise((resolve) => {
      void runOffscreenMessage(msg, resolve).then(() => resolve(undefined));
    });
  }
  return browser.runtime.sendMessage(msg);
}

/** The message types the offscreen handler answers. */
const OFFSCREEN_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  'PROCESS_HTML',
  'SAVE_TO_VAULT',
  'COPY_TO_CLIPBOARD',
]);

/** True for a message the offscreen handler answers. */
export function isOffscreenMessage(msg: unknown): boolean {
  const type = (msg as { type?: unknown } | null)?.type;
  return typeof type === 'string' && OFFSCREEN_MESSAGE_TYPES.has(type);
}

/**
 * Firefox and Safari only: answer offscreen messages that extension pages send (the
 * popup's SAVE_TO_VAULT / COPY_TO_CLIPBOARD fallbacks). On Chrome the
 * offscreen document's own listener (entrypoints/offscreen/main.ts) does this.
 * Any other message gets `false`, so the main background listener answers it.
 */
export function registerInPageOffscreenListener(): void {
  if (!import.meta.env.FIREFOX && !import.meta.env.SAFARI) return;
  browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id || !isOffscreenMessage(msg)) return false;
    void import('../offscreen/handler').then(({ runOffscreenMessage }) =>
      runOffscreenMessage(msg, sendResponse),
    );
    return true; // async sendResponse
  });
}
