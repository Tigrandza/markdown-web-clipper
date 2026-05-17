// Tests for src/lib/permissions/hostAccess.ts (D-18..D-20 <all_urls> opt-in).
// Phase 4 plan-12 (gap closure Test 4 MAJOR): assertions for the
// origins payload now expect the manifest-aligned match patterns
// ['https://*/*', 'http://*/*'] (NOT the literal '<all_urls>' placeholder)
// — chrome.permissions.remove() requires exact-match against the granted
// set, and the manifest declares those two patterns.
//
// Stubs chrome.permissions.{contains, request, remove, onAdded, onRemoved}.
// Coverage:
//   1. containsBatch returns chrome.permissions.contains result
//   2. containsBatch passes the manifest-aligned origins payload
//   3. requestForBatch wraps chrome.permissions.request and returns the boolean
//   4. requestForBatch returns false on rejection (e.g., gesture lost)
//   5. removeBatch wraps chrome.permissions.remove and returns the boolean
//   6. subscribeToPermissionState fires cb(true) on onAdded, cb(false) on onRemoved
//   7. subscribeToPermissionState filters payloads that don't include <all_urls>
//   8. cleanup function removes both listeners

import { describe, it, expect, beforeEach, vi } from 'vitest';

// --- chrome.permissions stubs ---------------------------------------------

const containsImpl = vi.fn(async (_p: unknown) => false);
const requestImpl = vi.fn(async (_p: unknown) => false);
const removeImpl = vi.fn(async (_p: unknown) => false);

interface ListenerSet {
  added: Array<(p: chrome.permissions.Permissions) => void>;
  removed: Array<(p: chrome.permissions.Permissions) => void>;
}
const listeners: ListenerSet = { added: [], removed: [] };

vi.stubGlobal('chrome', {
  permissions: {
    contains: containsImpl,
    request: requestImpl,
    remove: removeImpl,
    onAdded: {
      addListener: (fn: (p: chrome.permissions.Permissions) => void) => {
        listeners.added.push(fn);
      },
      removeListener: (fn: (p: chrome.permissions.Permissions) => void) => {
        listeners.added = listeners.added.filter((f) => f !== fn);
      },
    },
    onRemoved: {
      addListener: (fn: (p: chrome.permissions.Permissions) => void) => {
        listeners.removed.push(fn);
      },
      removeListener: (fn: (p: chrome.permissions.Permissions) => void) => {
        listeners.removed = listeners.removed.filter((f) => f !== fn);
      },
    },
  },
});

// Re-import after stub.
const {
  containsBatch,
  requestForBatch,
  removeBatch,
  subscribeToPermissionState,
} = await import('../../src/lib/permissions/hostAccess');

beforeEach(() => {
  containsImpl.mockClear();
  requestImpl.mockClear();
  removeImpl.mockClear();
  containsImpl.mockResolvedValue(false);
  requestImpl.mockResolvedValue(false);
  removeImpl.mockResolvedValue(false);
  listeners.added = [];
  listeners.removed = [];
});

describe('containsBatch', () => {
  it('returns the chrome.permissions.contains result', async () => {
    containsImpl.mockResolvedValueOnce(true);
    expect(await containsBatch()).toBe(true);

    containsImpl.mockResolvedValueOnce(false);
    expect(await containsBatch()).toBe(false);
  });

  it('passes the manifest-aligned origins payload (https://*/*, http://*/*)', async () => {
    await containsBatch();
    expect(containsImpl).toHaveBeenCalledWith({
      origins: ['https://*/*', 'http://*/*'],
    });
  });
});

describe('requestForBatch', () => {
  it('returns the chrome.permissions.request result', async () => {
    requestImpl.mockResolvedValueOnce(true);
    expect(await requestForBatch()).toBe(true);

    requestImpl.mockResolvedValueOnce(false);
    expect(await requestForBatch()).toBe(false);
  });

  it('returns false on rejection (gesture lost / API unavailable)', async () => {
    requestImpl.mockRejectedValueOnce(
      new Error('This function must be called during a user gesture'),
    );
    expect(await requestForBatch()).toBe(false);
  });

  it('passes the manifest-aligned origins payload to chrome.permissions.request', async () => {
    requestImpl.mockResolvedValueOnce(true);
    await requestForBatch();
    expect(requestImpl).toHaveBeenCalledWith({
      origins: ['https://*/*', 'http://*/*'],
    });
  });
});

describe('removeBatch', () => {
  it('returns the chrome.permissions.remove result', async () => {
    removeImpl.mockResolvedValueOnce(true);
    expect(await removeBatch()).toBe(true);
  });

  it('passes the manifest-aligned origins payload (load-bearing for remove() exact-match contract)', async () => {
    // Phase 4 plan-12 gap closure for Test 4 (MAJOR): real Chrome's
    // chrome.permissions.remove() requires the origins payload to
    // exact-match the granted-set patterns. The manifest declares
    // optional_host_permissions: ['https://*/*', 'http://*/*'], so the
    // runtime payload must use those exact strings — the prior literal
    // '<all_urls>' placeholder was a silent no-op against the persisted
    // granted set, leaving the grant in place across Chrome restart.
    removeImpl.mockResolvedValueOnce(true);
    await removeBatch();
    expect(removeImpl).toHaveBeenCalledWith({
      origins: ['https://*/*', 'http://*/*'],
    });
  });
});

describe('subscribeToPermissionState', () => {
  it('registers onAdded and onRemoved listeners', () => {
    const cb = vi.fn();
    subscribeToPermissionState(cb);
    expect(listeners.added).toHaveLength(1);
    expect(listeners.removed).toHaveLength(1);
  });

  it('fires cb(true) when an onAdded payload includes <all_urls>', () => {
    const cb = vi.fn();
    subscribeToPermissionState(cb);
    listeners.added[0]!({ origins: ['<all_urls>'] });
    expect(cb).toHaveBeenCalledWith(true);
  });

  it('fires cb(false) when an onRemoved payload includes <all_urls>', () => {
    const cb = vi.fn();
    subscribeToPermissionState(cb);
    listeners.removed[0]!({ origins: ['<all_urls>'] });
    expect(cb).toHaveBeenCalledWith(false);
  });

  it('also accepts the match-pattern aliases https://*/* and http://*/*', () => {
    const cb = vi.fn();
    subscribeToPermissionState(cb);
    listeners.added[0]!({ origins: ['https://*/*', 'http://*/*'] });
    expect(cb).toHaveBeenCalledWith(true);
  });

  it('does NOT fire for unrelated origin payloads', () => {
    const cb = vi.fn();
    subscribeToPermissionState(cb);
    listeners.added[0]!({ origins: ['https://example.com/*'] });
    listeners.removed[0]!({ origins: ['https://example.com/*'] });
    expect(cb).not.toHaveBeenCalled();
  });

  it('cleanup function removes both listeners', () => {
    const cb = vi.fn();
    const cleanup = subscribeToPermissionState(cb);
    expect(listeners.added).toHaveLength(1);
    expect(listeners.removed).toHaveLength(1);
    cleanup();
    expect(listeners.added).toHaveLength(0);
    expect(listeners.removed).toHaveLength(0);
  });
});
