// src/lib/vault/permission.ts
//
// Pattern 2 (RESEARCH lines 614-633): the FSA gesture-discipline helper.
// Single source of truth for the permission dance. Downstream code (offscreen
// save handler, popup pick flow, vault-write destination) MUST go through
// `ensurePermission` rather than calling `queryPermission` /
// `requestPermission` directly. This prevents drift across call sites.
//
// Reframing 1 (RESEARCH lines 106-114): Chrome 122+ persistent permissions
// DO NOT eliminate the prompt completely after browser restart. An IDB-stored
// handle returns 'prompt' from queryPermission(); the user must click
// requestPermission() from a Window context with transient activation.
// Persistent permissions reduce the prompt to a single per-session re-grant
// (one click), not zero prompts. The `canRequest` flag is the architectural
// seam between the popup (has activation) and the offscreen document (no
// activation — must always pass canRequest:false and signal NEEDS_REPROMPT
// back).
//
// T-FSA-02 mitigation: ALWAYS returns an explicit discriminator — never
// throws ambiguously, never returns ok:true on implicit failure. The popup
// renders distinct chip states for each `reason`.

export type PermissionOutcome =
  | { ok: true }
  | { ok: false; reason: 'denied' | 'needs-reprompt' | 'no-handle' };

export async function ensurePermission(
  handle: FileSystemDirectoryHandle | undefined,
  opts: { canRequest: boolean },
): Promise<PermissionOutcome> {
  if (!handle) return { ok: false, reason: 'no-handle' };

  // queryPermission requires NO transient activation — safe to call from
  // any Window context (popup OR offscreen).
  const state = await handle.queryPermission({ mode: 'readwrite' });
  if (state === 'granted') return { ok: true };

  // Offscreen path: surface the gate without ever invoking requestPermission.
  // (requestPermission would SecurityError there because there's no user
  // activation in offscreen documents.)
  if (state === 'denied' && !opts.canRequest) return { ok: false, reason: 'denied' };
  if (!opts.canRequest) return { ok: false, reason: 'needs-reprompt' };

  // Popup path: caller is in a Window context with transient activation.
  // requestPermission consumes that activation, so the popup's click handler
  // must be the immediate caller (no async gaps).
  const requested = await handle.requestPermission({ mode: 'readwrite' });
  if (requested === 'granted') return { ok: true };
  return {
    ok: false,
    reason: requested === 'denied' ? 'denied' : 'needs-reprompt',
  };
}
