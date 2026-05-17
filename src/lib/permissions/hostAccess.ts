// src/lib/permissions/hostAccess.ts
//
// Runtime opt-in for the `<all_urls>` host permission gating the optional
// aggressive-SPA capture mode. Wraps four chrome.permissions surfaces:
//
//   - containsBatch()    → chrome.permissions.contains
//   - requestForBatch()  → chrome.permissions.request   (gesture-bound caller!)
//   - removeBatch()      → chrome.permissions.remove
//   - subscribeToPermissionState(cb) → onAdded/onRemoved listeners
//
// IMPORTANT — origins payload syntax:
//
// ALL_URLS_PAYLOAD uses the manifest-declared match patterns
// ['https://*/*', 'http://*/*']. The manifest declaration in wxt.config.ts
// (`optional_host_permissions: ['https://*/*', 'http://*/*']`) is the source
// of truth for what Chrome stores in the granted-set. The runtime API
// payload MUST match these patterns exactly so:
//   - chrome.permissions.request(payload) grants the documented patterns
//     (Chrome accepts subsets of optional_host_permissions verbatim)
//   - chrome.permissions.contains(payload) reports the documented state
//   - chrome.permissions.remove(payload) actually revokes (Chrome's contract
//     requires the origins payload to exact-match the granted-set patterns
//     — pattern mismatch is a silent no-op that returns true).
//
// The displayed Privacy state must reflect the actual chrome.permissions
// state. Match-pattern parity preserves this.
//
// NO async work between the click handler and `requestForBatch`. The
// Privacy section's Grant button MUST call requestForBatch as the FIRST
// await. Loss of the user-gesture token rejects the request with
// "This function must be called during a user gesture".
//
// onAdded / onRemoved: Chrome dispatches these when ANY permission
// changes — we filter by inspecting `perm.origins`. Chrome may emit the
// event payload using either the literal `<all_urls>` placeholder OR the
// explicit match patterns depending on how the permission was originally
// requested. ALL_URLS_ALIASES retains all three forms ONLY for the
// event-filter use case below.

const ALL_URLS_PAYLOAD: chrome.permissions.Permissions = {
  origins: ['https://*/*', 'http://*/*'],
};

// Match-pattern aliases that may appear in onAdded/onRemoved event payloads.
// Chrome's event normalizes the granted-set; we accept any of these as
// "the batch permission was changed".
const ALL_URLS_ALIASES = ['<all_urls>', 'https://*/*', 'http://*/*'] as const;

function payloadAffectsBatch(perm: chrome.permissions.Permissions): boolean {
  if (!perm.origins) return false;
  return perm.origins.some((o) =>
    ALL_URLS_ALIASES.includes(o as (typeof ALL_URLS_ALIASES)[number]),
  );
}

/** Read-only — does NOT prompt. Cheap; safe to call on every popup mount. */
export async function containsBatch(): Promise<boolean> {
  return chrome.permissions.contains(ALL_URLS_PAYLOAD);
}

/**
 * Prompt the user for `<all_urls>`. **MUST be called from a user-gesture
 * handler** (popup overflow click, Privacy Grant click). On grant returns
 * true; on deny returns false; rejection (gesture lost / API unavailable)
 * also returns false so callers can fall back gracefully.
 */
export async function requestForBatch(): Promise<boolean> {
  try {
    return await chrome.permissions.request(ALL_URLS_PAYLOAD);
  } catch {
    return false;
  }
}

/** Revoke. Returns true on success. */
export async function removeBatch(): Promise<boolean> {
  try {
    return await chrome.permissions.remove(ALL_URLS_PAYLOAD);
  } catch {
    return false;
  }
}

/**
 * Subscribe to grant/revoke events for `<all_urls>`. The callback fires with
 * `granted=true` on add and `granted=false` on remove. Returns a cleanup
 * function the caller invokes on unmount.
 */
export function subscribeToPermissionState(
  cb: (granted: boolean) => void,
): () => void {
  const onAdded = (perm: chrome.permissions.Permissions): void => {
    if (payloadAffectsBatch(perm)) cb(true);
  };
  const onRemoved = (perm: chrome.permissions.Permissions): void => {
    if (payloadAffectsBatch(perm)) cb(false);
  };
  chrome.permissions.onAdded.addListener(onAdded);
  chrome.permissions.onRemoved.addListener(onRemoved);
  return () => {
    chrome.permissions.onAdded.removeListener(onAdded);
    chrome.permissions.onRemoved.removeListener(onRemoved);
  };
}
