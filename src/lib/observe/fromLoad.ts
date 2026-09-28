// src/lib/observe/fromLoad.ts
//
// Phase 07.1 plan 04 — opt-in "observe AI-chat pages from load".
//
// ─── WHY ───────────────────────────────────────────────────────────────────
//
// Plan 02's guided flow is honest but it costs a step: a user who ALREADY
// paged through their conversation is still asked to scroll to the top before
// the clip completes, because the accumulator only starts watching when the
// clip gesture injects the content script. Nothing observed the turns that
// mounted (and, on chatgpt, were evicted) while the user was reading.
//
// This module closes that gap for users who explicitly ask for it, per site.
// With the toggle on, the content-script bundle is registered for that one
// host, so the accumulator starts at document_idle and the user's own earlier
// scrolling is already captured by the time they clip — success criterion 3.
//
// ─── THE PERMISSION SURFACE (D-07.1-1 — read before editing) ───────────────
//
// The shipped manifest already declares
// `optional_host_permissions: ['https://*/*', 'http://*/*']` (wxt.config.ts).
// Runtime `chrome.permissions.request` against a SUBSET of that is the only
// permission surface this phase may touch. Concretely:
//
//   - wxt.config.ts is NOT edited. No new install-time permission, no new
//     `host_permissions` entry, no manifest `content_scripts` entry.
//   - entrypoints/content.ts keeps `registration: 'runtime'` and gains NO
//     `matches` key. Under `registration: 'runtime'` WXT moves any `matches`
//     into `host_permissions` — the exact manifest drift D-07.1-1 forbids.
//     The `matches` for this feature live in the RUNTIME
//     `chrome.scripting.registerContentScripts` call below, which needs no
//     manifest change at all.
//   - `persistAcrossSessions: true` covers browser restarts, so no
//     service-worker bootstrap code is needed to re-register on startup.
//
// ─── SCOPE CONTAINMENT (T-07.1-10, Elevation of Privilege) ─────────────────
//
// `OBSERVE_SITES` hard-codes exactly two single-host `https` patterns. There
// is no wildcard host, no `http`, no `<all_urls>`, and no way for a caller to
// pass an arbitrary pattern in — `enable`/`disable`/`status` take a
// `ObserveSite` union, not a string. `isSubsetOfHttpsWildcard` is asserted
// over the registry in the unit tests so a future entry that widens the scope
// beyond the already-shipped optional permission fails CI rather than shipping.
//
// Registration ids are namespaced `clipper-observe-<site>` so
// `unregisterContentScripts` can never touch a registration this module does
// not own.
//
// ─── T-07.1-11 (Information Disclosure) ────────────────────────────────────
//
// Default is OFF for both sites and the grant is per site. Disabling
// unregisters immediately AND attempts to revoke the origin.
//
// WHAT "OFF" ACTUALLY GUARANTEES (WR-06 — this paragraph used to overclaim).
// UNREGISTERING is the guarantee: with no registration, nothing of ours runs at
// load on that host, full stop. The REVOKE is best-effort, because it cannot be
// delivered in one real case: when the user separately holds the batch
// `https://*/*` grant, `permissions.remove({origins:['https://chatgpt.com/*']})`
// cannot subtract a single host from a broader grant. So `disableObserveFromLoad`
// REPORTS which of the two it got (`{off, revoked}`) instead of resolving a flat
// `true` over a revoke that did not happen, and the Options row says so.
//
// Symmetrically, `permissions.contains({origins:[entry.origin]})` answers true
// purely because of that wildcard, so the flag + registration pair — not the
// permission read — is what this feature's state is derived from.
//
// SELF-HEALING is `healObserveStatus`, and it is a SEPARATE, EXPLICIT call
// (WR-05). If the user revokes the host from chrome://extensions behind our
// back, healing unregisters the orphaned script rather than leaving extension
// code registered against a host the user just took back. `readObserveStatus`
// is the pure read, and neither of them acts when the registration state is
// UNKNOWN — a transient `getRegisteredContentScripts` failure used to be enough
// for merely opening the Options page to clear a healthy site's flag.
//
// ─── TESTABILITY ───────────────────────────────────────────────────────────
//
// Every chrome call goes through an injectable facade, mirroring the shape of
// `src/lib/permissions/hostAccess.ts`. The facade is resolved LAZILY inside each
// function (never at module evaluation) so importing this file from the content
// script touches no globals — Pitfall 8, the same rule content.ts follows.

import { normalizeHost } from '@/lib/site-rules/capture/host';

// ---------------------------------------------------------------------------
// 1. The registry
// ---------------------------------------------------------------------------

/** The two AI-chat app surfaces observe-from-load may be enabled for. */
export type ObserveSite = 'chatgpt' | 'claude';

/**
 * WXT's bundle path for `entrypoints/content.ts`. This is the SAME file every
 * clip gesture already injects via `chrome.scripting.executeScript`; enabling
 * observe-from-load changes only WHEN it runs, never WHAT runs.
 */
export const CONTENT_SCRIPT_FILE = 'content-scripts/content.js';

/** Prefix for every registration id this module owns. */
export const OBSERVE_SCRIPT_ID_PREFIX = 'clipper-observe-';

/** Prefix for the persisted per-site flag in `chrome.storage.local`. */
export const OBSERVE_FLAG_PREFIX = 'clipper:observe:';

export interface ObserveSiteEntry {
  readonly site: ObserveSite;
  /** Exact hostname, matched via `normalizeHost` — never a suffix match. */
  readonly host: string;
  /** The single-host match pattern requested at runtime. */
  readonly origin: string;
  /** Brand name. Deliberately NOT translated: these are proper nouns. */
  readonly label: string;
  /** Namespaced `chrome.scripting` registration id. */
  readonly scriptId: string;
}

export const OBSERVE_SITES: readonly ObserveSiteEntry[] = Object.freeze([
  Object.freeze({
    site: 'chatgpt' as const,
    host: 'chatgpt.com',
    origin: 'https://chatgpt.com/*',
    label: 'ChatGPT',
    scriptId: `${OBSERVE_SCRIPT_ID_PREFIX}chatgpt`,
  }),
  Object.freeze({
    site: 'claude' as const,
    host: 'claude.ai',
    origin: 'https://claude.ai/*',
    label: 'Claude',
    scriptId: `${OBSERVE_SCRIPT_ID_PREFIX}claude`,
  }),
]);

const ENTRY_BY_SITE: Readonly<Record<ObserveSite, ObserveSiteEntry>> =
  Object.freeze(
    Object.fromEntries(OBSERVE_SITES.map((e) => [e.site, e])) as Record<
      ObserveSite,
      ObserveSiteEntry
    >,
  );

const SITE_BY_HOST: Readonly<Record<string, ObserveSite>> = Object.freeze(
  Object.fromEntries(OBSERVE_SITES.map((e) => [e.host, e.site])),
);

/** The registration id for a site. */
export function observeScriptId(site: ObserveSite): string {
  return ENTRY_BY_SITE[site].scriptId;
}

/** The `chrome.storage.local` flag key for a site. */
export function observeFlagKey(site: ObserveSite): string {
  return `${OBSERVE_FLAG_PREFIX}${site}`;
}

/** The registry entry for a site. */
export function observeEntry(site: ObserveSite): ObserveSiteEntry {
  return ENTRY_BY_SITE[site];
}

/**
 * The observed site for a `location.hostname`, or null.
 *
 * EXACT match after `normalizeHost` (lowercase, port and trailing FQDN dot
 * dropped) — the same normalization the capture allow-lists use, and for the
 * same reason: `www.chatgpt.com`, `evil-chatgpt.com` and
 * `chatgpt.com.attacker.example` must all miss.
 */
export function resolveObserveSite(hostname: string): ObserveSite | null {
  return SITE_BY_HOST[normalizeHost(hostname)] ?? null;
}

/**
 * Is `pattern` covered by the shipped https wildcard optional host permission
 * (the `https:` entry of `optional_host_permissions`, see the header note)?
 *
 * The registry is asserted against this in the unit tests: a pattern that is
 * not a subset could not be granted from the shipped manifest anyway (Chrome
 * rejects it), and adding one would mean editing wxt.config.ts — which
 * D-07.1-1 forbids for this phase. Failing a test is the cheap way to find out.
 */
export function isSubsetOfHttpsWildcard(pattern: string): boolean {
  // `https://*/*` itself is the declared permission, so it trivially qualifies.
  if (pattern === 'https://*/*') return true;
  // `<all_urls>` covers non-https schemes, so it is strictly WIDER.
  if (!pattern.startsWith('https://')) return false;
  const rest = pattern.slice('https://'.length);
  const slash = rest.indexOf('/');
  if (slash < 0) return false;
  const host = rest.slice(0, slash);
  // A host-wildcard (`*` or `*.example.com`) is still a subset of `https://*/*`
  // by Chrome's rules, but this registry does not use one; reject the bare `*`
  // form so a future edit cannot quietly re-widen through this helper.
  return host.length > 0 && !host.includes('*');
}

// ---------------------------------------------------------------------------
// 2. The injectable chrome facade
// ---------------------------------------------------------------------------

export interface RegisteredObserveScript {
  readonly id: string;
  readonly js: string[];
  readonly matches: string[];
  readonly runAt: 'document_idle';
  readonly persistAcrossSessions: boolean;
}

interface PermissionEvent {
  addListener(cb: (perm: { origins?: string[] }) => void): void;
  removeListener(cb: (perm: { origins?: string[] }) => void): void;
}

export interface ObserveChromeFacade {
  permissions: {
    contains(p: { origins: string[] }): Promise<boolean>;
    request(p: { origins: string[] }): Promise<boolean>;
    remove(p: { origins: string[] }): Promise<boolean>;
    onAdded: PermissionEvent;
    onRemoved: PermissionEvent;
  };
  scripting: {
    getRegisteredContentScripts(filter?: {
      ids?: string[];
    }): Promise<Array<{ id: string }>>;
    registerContentScripts(
      scripts: RegisteredObserveScript[],
    ): Promise<void>;
    unregisterContentScripts(filter?: { ids?: string[] }): Promise<void>;
  };
  storage: {
    get(keys: string | string[]): Promise<Record<string, unknown>>;
    set(items: Record<string, unknown>): Promise<void>;
    remove(keys: string | string[]): Promise<void>;
  };
}

/**
 * Build the real facade. Called LAZILY from each entry point — never at module
 * evaluation — so importing this file from the content script touches no
 * globals (Pitfall 8).
 */
function realFacade(): ObserveChromeFacade {
  return {
    permissions: chrome.permissions as unknown as ObserveChromeFacade['permissions'],
    scripting: chrome.scripting as unknown as ObserveChromeFacade['scripting'],
    storage: chrome.storage.local as unknown as ObserveChromeFacade['storage'],
  };
}

function resolve(f?: ObserveChromeFacade): ObserveChromeFacade {
  return f ?? realFacade();
}

// ---------------------------------------------------------------------------
// 3. Internal helpers — every one of them tolerant
// ---------------------------------------------------------------------------

/**
 * Is our script registered? `null` means WE DO NOT KNOW (WR-05).
 *
 * The tri-state is the whole point. This used to swallow a failure and answer
 * `false`, which is indistinguishable from "definitely not registered" — so one
 * transient `getRegisteredContentScripts` blip during an ordinary Options open
 * was enough to clear a healthy site's flag and silently disable the feature
 * while the grant stayed. "Absent" is an answer; "the API did not respond" is
 * not, and nothing may act on it.
 */
async function queryRegistered(
  entry: ObserveSiteEntry,
  f: ObserveChromeFacade,
): Promise<boolean | null> {
  try {
    const found = await f.scripting.getRegisteredContentScripts({
      ids: [entry.scriptId],
    });
    return found.some((s) => s.id === entry.scriptId);
  } catch {
    return null;
  }
}

/**
 * Unregister our script if it is there. Chrome REJECTS on an unknown id, and a
 * caller asking us to turn something off must never see that as a failure — so
 * the not-there case is swallowed and reported as "already off".
 */
async function unregister(
  entry: ObserveSiteEntry,
  f: ObserveChromeFacade,
): Promise<void> {
  try {
    // The filter is always our own namespaced id: `unregisterContentScripts()`
    // with no filter would wipe EVERY registered script in the extension.
    await f.scripting.unregisterContentScripts({ ids: [entry.scriptId] });
  } catch {
    /* not registered — nothing to do */
  }
}

async function setFlag(
  entry: ObserveSiteEntry,
  f: ObserveChromeFacade,
): Promise<void> {
  try {
    await f.storage.set({ [observeFlagKey(entry.site)]: true });
  } catch {
    /* the flag is an optimization for the content script, never a gate here */
  }
}

async function clearFlag(
  entry: ObserveSiteEntry,
  f: ObserveChromeFacade,
): Promise<void> {
  try {
    await f.storage.remove(observeFlagKey(entry.site));
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// 4. Public API
// ---------------------------------------------------------------------------

/**
 * The three ways `enableObserveFromLoad` can end.
 *
 * `denied` and `registration-failed` are deliberately NOT collapsed (WR-01):
 * they need different copy. Telling a user "Chrome did not grant access" is
 * false when Chrome granted it and our own registration is what fell over —
 * and it sends them to fix the wrong thing.
 */
export type EnableObserveResult = 'on' | 'denied' | 'registration-failed';

/**
 * Turn observe-from-load ON for one site.
 *
 * **MUST be called directly from a user-gesture handler.** `permissions.request`
 * is deliberately the FIRST await in this function — no storage read, no
 * registration lookup, nothing else may run before it, or Chrome rejects with
 * "This function must be called during a user gesture" (the D-19 rule the
 * Privacy section already follows for the batch grant). The unit test asserts
 * this ordering so a well-meaning refactor cannot reintroduce the bug.
 *
 * Returns `'on'` only when the origin was granted AND the content script is
 * registered.
 *
 * WR-01 — A FAILED REGISTRATION ROLLS THE GRANT BACK. This used to be
 * `catch { return false }`, which left `https://chatgpt.com/*` granted with no
 * registration and no flag: the extension permanently held a host permission
 * while its own Privacy UI rendered the row as off and toasted the user
 * "denied" for a grant that had in fact succeeded. Against a module whose
 * header promises "'off' means the extension genuinely cannot read that host
 * again", that is a privacy-posture defect, not a cosmetic one.
 */
export async function enableObserveFromLoad(
  site: ObserveSite,
  facade?: ObserveChromeFacade,
): Promise<EnableObserveResult> {
  const f = resolve(facade);
  const entry = ENTRY_BY_SITE[site];

  let granted = false;
  try {
    granted = await f.permissions.request({ origins: [entry.origin] });
  } catch {
    // A lost gesture token reads as a denial to the user, and it is: nothing
    // was granted, so there is nothing to roll back.
    return 'denied';
  }
  if (!granted) return 'denied';

  // Idempotence: Chrome rejects a duplicate id, and re-enabling an already-on
  // site is an ordinary thing for a user to do (or for a UI to do on a stale
  // read). Clear the way first, then register.
  await unregister(entry, f);
  try {
    await f.scripting.registerContentScripts([
      {
        id: entry.scriptId,
        js: [CONTENT_SCRIPT_FILE],
        matches: [entry.origin],
        runAt: 'document_idle',
        persistAcrossSessions: true,
      },
    ]);
  } catch {
    // WR-01: the permission is held and nothing is watching. Hand it back
    // before reporting, so the state the user is shown ("off") is the state the
    // extension is actually in. Best-effort — if the revoke itself fails there
    // is nothing further we can do from here, and the outcome is still not a
    // success, so it is still reported as a failure.
    try {
      await f.permissions.remove({ origins: [entry.origin] });
    } catch {
      /* best effort */
    }
    return 'registration-failed';
  }

  await setFlag(entry, f);
  return 'on';
}

export interface DisableObserveResult {
  /** Always true: the site is not observed from load afterwards, either way. */
  readonly off: true;
  /**
   * Did the HOST GRANT actually go away?
   *
   * False when a broader grant — the batch https-wildcard opt-in — is held, since
   * Chrome cannot subtract one host from it. The site is still off (nothing of
   * ours is registered), but the extension can still reach that host through the
   * other opt-in, and the UI must not imply otherwise (WR-06).
   */
  readonly revoked: boolean;
}

/**
 * Turn observe-from-load OFF for one site: unregister, revoke, clear the flag.
 *
 * Idempotent and tolerant — already-unregistered and already-revoked are both
 * "already off", not errors.
 *
 * WR-06: reports WHICH guarantee it delivered. It used to resolve a flat `true`
 * while swallowing a `permissions.remove` rejection, so a user holding the batch
 * grant was told the host had been revoked when it had not been.
 */
export async function disableObserveFromLoad(
  site: ObserveSite,
  facade?: ObserveChromeFacade,
): Promise<DisableObserveResult> {
  const f = resolve(facade);
  const entry = ENTRY_BY_SITE[site];

  // Unregister BEFORE revoking: a registration whose host permission is gone is
  // the orphan state `healObserveStatus` has to clean up, and there is no reason
  // to create it on the way out. This is also the step that actually stops us
  // reading the host, so it happens whether or not the revoke can land.
  await unregister(entry, f);

  let removed = false;
  try {
    removed = await f.permissions.remove({ origins: [entry.origin] });
  } catch {
    /* already revoked, a broader grant, or no API in this context */
  }

  // `remove` resolving true is not proof on its own — re-read. Under the batch
  // grant `contains` keeps answering true, which is exactly the case the flat
  // `true` was hiding.
  let stillHeld = false;
  try {
    stillHeld = await f.permissions.contains({ origins: [entry.origin] });
  } catch {
    stillHeld = false;
  }

  await clearFlag(entry, f);
  return { off: true, revoked: removed && !stillHeld };
}

export interface ObserveStatusRead {
  readonly hasPermission: boolean;
  /** `null` when the registration query failed — UNKNOWN, not absent (WR-05). */
  readonly registered: boolean | null;
  /** Both halves confirmed present. */
  readonly on: boolean;
}

/**
 * Is observe-from-load actually ON for this site right now? PURE.
 *
 * Derived from BOTH halves — `permissions.contains` and the live registration —
 * because either can change without us: the user can revoke the host from
 * chrome://extensions, and a registration can be lost across a profile change.
 *
 * WR-05 — THIS FUNCTION HAS NO SIDE EFFECTS. It used to be named and documented
 * as a read while unregistering and clearing the flag on every non-true outcome.
 * Combined with a swallowed `getRegisteredContentScripts` failure that reported
 * `false`, that made a transient API blip during an ordinary Options-page open
 * enough to silently disable a healthy site. Healing is now something a caller
 * asks for, explicitly, via `healObserveStatus`.
 *
 * Never throws; a broken facade reports off.
 */
export async function readObserveStatus(
  site: ObserveSite,
  facade?: ObserveChromeFacade,
): Promise<ObserveStatusRead> {
  const f = resolve(facade);
  const entry = ENTRY_BY_SITE[site];

  let hasPermission = false;
  try {
    hasPermission = await f.permissions.contains({ origins: [entry.origin] });
  } catch {
    hasPermission = false;
  }

  const registered = await queryRegistered(entry, f);
  return { hasPermission, registered, on: hasPermission && registered === true };
}

/**
 * Read the status AND repair a state that cannot be right (T-07.1-11).
 *
 * Two repairs, each gated on a state we are SURE about:
 *   - permission gone, registration present → unregister the orphan. Without
 *     this, extension code stays registered against a host the user just took
 *     back from chrome://extensions.
 *   - definitely off → clear the flag the content script reads, so it cannot
 *     outlive the grant it stands for.
 *
 * Nothing happens while `registered` is `null` (WR-05): an unanswered API is not
 * evidence, and acting on it is how a blip turned into a silent disable.
 *
 * Called explicitly by the Options page. Never on a hot path.
 */
export async function healObserveStatus(
  site: ObserveSite,
  facade?: ObserveChromeFacade,
): Promise<boolean> {
  const f = resolve(facade);
  const entry = ENTRY_BY_SITE[site];
  const status = await readObserveStatus(site, facade);

  if (status.on) return true;
  // UNKNOWN: report off for this render (we cannot confirm it is on) but touch
  // nothing — the next read will settle it.
  if (status.registered === null) return false;

  if (!status.hasPermission && status.registered) await unregister(entry, f);
  await clearFlag(entry, f);
  return false;
}

/**
 * The persisted per-site flag, as the CONTENT SCRIPT reads it.
 *
 * The content script cannot call `chrome.permissions.contains` cheaply on every
 * page load and has no business calling `chrome.scripting` at all, so it reads
 * this one boolean instead. The flag is written only by `enableObserveFromLoad`
 * and cleared by `disableObserveFromLoad` and by `healObserveStatus`,
 * so it cannot outlive the grant it stands for by more than one Options visit.
 *
 * Default false — strictly opt-in (D-07.1-1).
 */
export async function isObserveEnabled(
  site: ObserveSite,
  facade?: ObserveChromeFacade,
): Promise<boolean> {
  const f = resolve(facade);
  const key = observeFlagKey(site);
  try {
    const out = await f.storage.get(key);
    return out[key] === true;
  } catch {
    return false;
  }
}

/**
 * Live grant/revoke notifications for the two observed origins.
 *
 * Filters on the EXACT registry origin, so the batch `<all_urls>` grant (whose
 * event payload carries the two manifest wildcard patterns, or the `<all_urls>`
 * placeholder) never flips these rows — the two features are independent
 * opt-ins and their UI must say so.
 *
 * Returns an unsubscribe function.
 */
export function subscribeToObserveState(
  cb: (site: ObserveSite, granted: boolean) => void,
  facade?: ObserveChromeFacade,
): () => void {
  const f = resolve(facade);

  const dispatch = (perm: { origins?: string[] }, granted: boolean): void => {
    const origins = perm.origins ?? [];
    for (const entry of OBSERVE_SITES) {
      if (origins.includes(entry.origin)) cb(entry.site, granted);
    }
  };
  const onAdded = (perm: { origins?: string[] }): void => dispatch(perm, true);
  const onRemoved = (perm: { origins?: string[] }): void => dispatch(perm, false);

  try {
    f.permissions.onAdded.addListener(onAdded);
    f.permissions.onRemoved.addListener(onRemoved);
  } catch {
    return () => {};
  }
  return () => {
    try {
      f.permissions.onAdded.removeListener(onAdded);
      f.permissions.onRemoved.removeListener(onRemoved);
    } catch {
      /* ignore */
    }
  };
}
