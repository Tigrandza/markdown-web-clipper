// Offscreen lifecycle guard — only one offscreen doc per extension (Pitfall 4)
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
