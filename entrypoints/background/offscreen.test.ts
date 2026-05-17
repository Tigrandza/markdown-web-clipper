// Tests for entrypoints/background/offscreen.ts (race-safe ensureOffscreenDocument).
//
// Phase 4 Wave-0 retrofit per plan 04-01 §Pattern 1 (RESEARCH lines 316-352):
// concurrency=2 batches WILL hit the race on the very first 2-tab run if
// ensureOffscreenDocument doesn't share an in-flight Promise across callers.
// The cached `creatingOffscreenDocument` Promise lock is the standard
// MV3 pattern (Chrome's own offscreen-document-domparser sample).
//
// Behaviors asserted:
//  1. Two concurrent ensureOffscreenDocument() calls invoke createDocument
//     EXACTLY ONCE (the second caller awaits the cached promise).
//  2. After the first call resolves, subsequent calls where the offscreen
//     doc still exists are a no-op (createDocument count stays at 1).
//  3. After the offscreen doc is "closed" (hasOffscreenDocument flips back
//     to false), the next ensureOffscreenDocument call DOES create again
//     (count increments to 2). The lock releases on completion.
//  4. If createDocument rejects, the cached promise is reset in the finally
//     block so the next call retries (count increments). Without this reset,
//     a single transient failure would brick the offscreen pipeline.

import { describe, it, expect, beforeEach, vi } from 'vitest';

// --- Test-time browser stub --------------------------------------------------
// WXT injects `browser` as a global in the SW runtime. In Node/Vitest we
// install a configurable mock on globalThis BEFORE importing the SUT, then
// reset it between tests via beforeEach.

interface OffscreenMock {
  hasDoc: boolean;
  createCallCount: number;
  // Resolver for the in-flight createDocument promise — set per test to
  // control timing (microtask tick by default; rejected for the retry test).
  pendingResolve: (() => void) | null;
  pendingReject: ((err: Error) => void) | null;
}

const offscreenMock: OffscreenMock = {
  hasDoc: false,
  createCallCount: 0,
  pendingResolve: null,
  pendingReject: null,
};

function installBrowserStub() {
  const stub = {
    runtime: {
      // hasOffscreenDocument calls runtime.getContexts to detect the doc.
      // We return a contexts array of length 1 when hasDoc is true, else [].
      getContexts: vi.fn(async (_filter: { contextTypes: string[] }) => {
        return offscreenMock.hasDoc ? [{ contextType: 'OFFSCREEN_DOCUMENT' }] : [];
      }),
      getURL: vi.fn((path: string) => `chrome-extension://test/${path.replace(/^\//, '')}`),
    },
    offscreen: {
      Reason: {
        DOM_PARSER: 'DOM_PARSER',
        CLIPBOARD: 'CLIPBOARD',
      },
      createDocument: vi.fn(async (_opts: unknown): Promise<void> => {
        offscreenMock.createCallCount++;
        // Return a controllable promise so tests can interleave concurrent
        // callers between the call and its resolution.
        return new Promise<void>((resolve, reject) => {
          offscreenMock.pendingResolve = () => {
            offscreenMock.hasDoc = true;
            resolve();
          };
          offscreenMock.pendingReject = (err) => reject(err);
        });
      }),
    },
  };
  (globalThis as unknown as { browser: typeof stub }).browser = stub;
}

beforeEach(() => {
  offscreenMock.hasDoc = false;
  offscreenMock.createCallCount = 0;
  offscreenMock.pendingResolve = null;
  offscreenMock.pendingReject = null;
  installBrowserStub();
  vi.resetModules();
});

// Helper: settle a microtask so awaiting code can advance past `await`s
// without us having to resolve the createDocument promise.
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe('ensureOffscreenDocument — race-safe lock', () => {
  it('Test 1: two concurrent calls result in exactly ONE createDocument invocation', async () => {
    // Re-import the SUT fresh for this test (resetModules above ensures we
    // get a new module instance — module-scoped `creatingOffscreenDocument`
    // starts as null).
    const { ensureOffscreenDocument } = await import('./offscreen');

    // Fire two concurrent calls. Both should observe hasOffscreenDocument()=false
    // initially and race into the create branch — but only ONE should call
    // browser.offscreen.createDocument.
    const p1 = ensureOffscreenDocument();
    const p2 = ensureOffscreenDocument();

    // Let both promises advance past their `await hasOffscreenDocument()`
    // checks and into the create-or-await-cached branch.
    await tick();

    // First caller invoked createDocument; second caller saw the cached
    // promise and awaited it — should NOT have invoked createDocument again.
    expect(offscreenMock.createCallCount).toBe(1);

    // Now resolve the in-flight create. Both callers complete.
    offscreenMock.pendingResolve!();
    await Promise.all([p1, p2]);

    expect(offscreenMock.createCallCount).toBe(1);
  });

  it('Test 2: after first call resolves, subsequent call is a no-op when doc exists', async () => {
    const { ensureOffscreenDocument } = await import('./offscreen');

    // First call creates the doc.
    const p1 = ensureOffscreenDocument();
    await tick();
    offscreenMock.pendingResolve!();
    await p1;
    expect(offscreenMock.createCallCount).toBe(1);
    expect(offscreenMock.hasDoc).toBe(true);

    // Third call: hasOffscreenDocument returns true → short-circuit, no new
    // createDocument call.
    await ensureOffscreenDocument();
    expect(offscreenMock.createCallCount).toBe(1);
  });

  it('Test 3: after offscreen doc closes, next ensure call re-creates (lock released)', async () => {
    const { ensureOffscreenDocument } = await import('./offscreen');

    // First call: create.
    const p1 = ensureOffscreenDocument();
    await tick();
    offscreenMock.pendingResolve!();
    await p1;
    expect(offscreenMock.createCallCount).toBe(1);

    // Simulate offscreen doc being closed (idle-close timer or explicit
    // closeDocument). hasOffscreenDocument() now returns false again.
    offscreenMock.hasDoc = false;

    // Next ensure should re-create — proves the cached promise lock
    // was released after the first create completed.
    const p2 = ensureOffscreenDocument();
    await tick();
    expect(offscreenMock.createCallCount).toBe(2);
    offscreenMock.pendingResolve!();
    await p2;
  });

  it('Test 4: if createDocument rejects, lock is reset so next call retries', async () => {
    const { ensureOffscreenDocument } = await import('./offscreen');

    // First call: createDocument rejects.
    const p1 = ensureOffscreenDocument();
    await tick();
    expect(offscreenMock.createCallCount).toBe(1);
    offscreenMock.pendingReject!(new Error('transient offscreen create failure'));
    await expect(p1).rejects.toThrow('transient offscreen create failure');

    // hasDoc is still false (creation failed). Next call must retry — if
    // the lock didn't reset in the finally block, the cached rejected
    // promise would short-circuit forever.
    expect(offscreenMock.hasDoc).toBe(false);
    const p2 = ensureOffscreenDocument();
    await tick();
    expect(offscreenMock.createCallCount).toBe(2);
    offscreenMock.pendingResolve!();
    await p2;
    expect(offscreenMock.hasDoc).toBe(true);
  });
});
