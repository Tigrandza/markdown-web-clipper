// e2e/fixtures/mock-permissions.ts
//
// Phase 4 plan-04-01 fixture scaffold for the PRIV-01 / D-18..D-20 surface.
// Phase 4 plan-12 (gap closure Test 4 MAJOR): the backing store now
// models PATTERN-EXACT matching against a Set<string> serialized to
// chrome.storage.local as a string[]. The manifest's optional_host_permissions
// is ['https://*/*', 'http://*/*'] — request grants those patterns into the
// set; remove() only succeeds if every pattern in the payload exact-matches
// a set entry (real Chrome contract). The prior single-boolean
// __permMock:granted erased pattern semantics, so
// batch-permission-revoke.spec.ts passed 4/4 while real Chrome's
// remove({origins:['<all_urls>']}) was a silent no-op.
//
// Why this fixture exists:
//   The optional aggressive-SPA / advanced-capture mode gates on a runtime
//   <all_urls> grant (D-18: just-in-time chrome.permissions.request from
//   the popup overflow click handler). Privacy section's host-access row
//   reads live state via chrome.permissions.contains and offers Grant /
//   Revoke (D-19); revoke broadcasts via chrome.permissions.onRemoved and
//   the popup disables its overflow items live (D-20).
//
//   Real chrome.permissions can't be exercised in Playwright (we'd be
//   prompting Chrome itself). This fixture stubs the four call sites
//   (contains, request, remove, onAdded/onRemoved) and uses
//   chrome.storage.local as the SHARED canonical state across tabs —
//   matching the real chrome.permissions semantics where a revoke in
//   the Options tab propagates to the popup tab via the underlying
//   registry. Plan-07's Test 3 (cross-context revoke) needs this
//   storage-bus design to work without per-test glue.
//
// Pattern parity:
//   Mirrors mock-fsa.ts's FileSystemHandle.prototype.{queryPermission,
//   requestPermission} prototype-style override: same scaffolding posture,
//   same try/catch around chrome.* assignments. The chrome.storage.local
//   backing is what lets revokes propagate across tabs via the existing
//   chrome.storage.onChanged event bus.
//
// What it captures, per page that runs the init script:
//   window.__permMock = {
//     // Note: granted-origin set lives in chrome.storage.local under
//     //  the key '__permMock:granted-origins' as a string[], NOT on this
//     //  object — that's the cross-tab propagation mechanism.
//     requestCalls:    Array<{origins: string[]}>   // chrome.permissions.request
//     removeCalls:     Array<{origins: string[]}>   // chrome.permissions.remove
//     containsCalls:   Array<{origins: string[]}>   // chrome.permissions.contains
//     addedListeners:    number                     // count of onAdded listeners
//     removedListeners:  number                     // count of onRemoved listeners
//   }
//
// Limitations:
//   - Does not simulate Chrome's real permission-prompt UI (Playwright
//     can't auto-click that anyway); requestOutcome configures the
//     synthetic answer.
//   - The shared backing key is '__permMock:granted-origins' — picking a
//     literal key on chrome.storage.local rather than persisting through
//     real production code paths. Plan-07 specs that observe
//     PERMISSION_STATE_CHANGED traffic should still see one event per
//     real flip because the storage.onChanged → onAdded/onRemoved
//     translation runs per page.

import type { BrowserContext, Page } from '@playwright/test';

export interface PermMockState {
  requestCalls: Array<{ origins: string[] }>;
  removeCalls: Array<{ origins: string[] }>;
  containsCalls: Array<{ origins: string[] }>;
  addedListeners: number;
  removedListeners: number;
}

export interface InstallPermissionStubsOptions {
  /** Initial granted state seeded into chrome.storage.local */
  initialGranted: boolean;
  /** Synthetic outcome for chrome.permissions.request — defaults 'granted' */
  requestOutcome?: 'granted' | 'denied';
}

/**
 * Install chrome.permissions stubs into every page in the context.
 * Backing store: `chrome.storage.local['__permMock:granted-origins']` —
 * string[] of origin patterns currently in the granted set (mirrors
 * Chrome's pattern-exact-match contract).
 *
 * Idempotent within a context (calling twice registers the script twice;
 * just call it once per context).
 */
export async function installPermissionStubs(
  context: BrowserContext,
  opts: InstallPermissionStubsOptions,
): Promise<void> {
  const requestOutcome = opts.requestOutcome ?? 'granted';

  await context.addInitScript(
    (injected: { initialGranted: boolean; requestOutcome: 'granted' | 'denied' }) => {
      if (typeof window === 'undefined') return;
      if (typeof chrome === 'undefined') return;

      // Phase 4 plan-12 gap closure: the mock now models PATTERN-EXACT
      // matching against a Set<string>. The set is serialized as a
      // string[] in chrome.storage.local under the key below.
      const PERM_KEY = '__permMock:granted-origins';

      // The set of origin patterns that the manifest declares as
      // optional_host_permissions. The mock allows request() to grant
      // patterns from this set (mirrors Chrome's contract that you can
      // only request optional permissions actually declared in the
      // manifest). request({origins:['<all_urls>']}) on real Chrome
      // accepts the placeholder and grants the manifest patterns; we
      // mock the same shape.
      const MANIFEST_OPTIONAL_HOST_PERMISSIONS = [
        'https://*/*',
        'http://*/*',
      ] as const;

      // -----------------------------------------------------------------
      // Phase 07.1 plan 04: SUBSET patterns.
      //
      // The prior model only accepted the two manifest patterns verbatim,
      // so `request({origins:['https://chatgpt.com/*']})` resolved true
      // and then quietly granted NOTHING — `contains` for that pattern
      // stayed false forever. Real Chrome grants a subset of a declared
      // optional_host_permissions pattern verbatim and reports it back
      // through `contains`, which is exactly what the per-site
      // observe-from-load rows depend on.
      //
      // `covers(granted, requested)` also models the other half of the
      // real contract: holding `https://*/*` makes `contains` true for
      // any https host under it. `remove` is deliberately NOT changed —
      // it stays exact-match, because that asymmetry is the real Chrome
      // behaviour the Phase 4 plan-12 regression test pins down.
      // -----------------------------------------------------------------
      const parsePattern = (
        p: string,
      ): { scheme: string; host: string } | null => {
        const i = p.indexOf('://');
        if (i < 0) return null;
        const scheme = p.slice(0, i);
        const rest = p.slice(i + 3);
        const slash = rest.indexOf('/');
        if (slash < 0) return null;
        return { scheme, host: rest.slice(0, slash) };
      };

      const covers = (granted: string, requested: string): boolean => {
        if (granted === requested) return true;
        if (granted === '<all_urls>') return true;
        const g = parsePattern(granted);
        const r = parsePattern(requested);
        if (!g || !r) return false;
        if (g.scheme !== r.scheme) return false;
        return g.host === '*' || g.host === r.host;
      };

      /** Is `o` a pattern the manifest's optional permissions can grant? */
      const isRequestable = (o: string): boolean =>
        o === '<all_urls>' ||
        MANIFEST_OPTIONAL_HOST_PERMISSIONS.some((p) => covers(p, o));

      const mock: PermMockState = {
        requestCalls: [],
        removeCalls: [],
        containsCalls: [],
        addedListeners: 0,
        removedListeners: 0,
      };
      (window as unknown as { __permMock: PermMockState }).__permMock = mock;

      // -----------------------------------------------------------------
      // Helpers — read/write the granted-origin set against the canonical
      // chrome.storage.local backing.
      // -----------------------------------------------------------------
      const readGrantedSet = async (): Promise<Set<string>> => {
        try {
          const out = await chrome.storage.local.get(PERM_KEY);
          const raw = out[PERM_KEY];
          if (Array.isArray(raw)) {
            return new Set(raw.filter((x): x is string => typeof x === 'string'));
          }
          return new Set();
        } catch {
          return new Set();
        }
      };
      const writeGrantedSet = async (s: Set<string>): Promise<void> => {
        try {
          await chrome.storage.local.set({ [PERM_KEY]: Array.from(s) });
        } catch {
          /* noop */
        }
      };

      // -----------------------------------------------------------------
      // Seed initial state into chrome.storage.local. Best-effort: if the
      // storage API isn't available yet (rare; runs at document-start, so
      // chrome.storage exists by then), fall back silently.
      // -----------------------------------------------------------------
      const seed = async () => {
        const initial = injected.initialGranted
          ? new Set<string>(MANIFEST_OPTIONAL_HOST_PERMISSIONS as readonly string[])
          : new Set<string>();
        await writeGrantedSet(initial);
      };
      seed();

      // -----------------------------------------------------------------
      // chrome.permissions.contains — read the granted set; return true
      // iff every requested origin is in the set. Mirrors Chrome's
      // contract: an empty origins payload trivially returns true.
      // -----------------------------------------------------------------
      if (chrome.permissions && chrome.permissions.contains) {
        const wrapped = async (perms: chrome.permissions.Permissions): Promise<boolean> => {
          const reqOrigins = perms.origins ?? [];
          mock.containsCalls.push({ origins: reqOrigins });
          const granted = await readGrantedSet();
          if (reqOrigins.length === 0) return true;
          return reqOrigins.every((o) =>
            [...granted].some((g) => covers(g, o)),
          );
        };
        try {
          chrome.permissions.contains = wrapped as typeof chrome.permissions.contains;
        } catch {
          /* noop */
        }
      }

      // -----------------------------------------------------------------
      // chrome.permissions.request — mirror Chrome's "grant the manifest
      // patterns" semantics. The state write triggers chrome.storage
      // .onChanged → onAdded/onRemoved synthesis (below), which is the
      // cross-tab propagation path that mirrors real chrome.permissions
      // semantics.
      //
      // request({origins:['<all_urls>']}) on real Chrome accepts the
      // placeholder and grants the manifest-declared patterns. Patterns
      // that are NOT in optional_host_permissions are silently rejected
      // (Chrome would resolve false). For the documented patterns +
      // <all_urls> placeholder, return true.
      // -----------------------------------------------------------------
      if (chrome.permissions && chrome.permissions.request) {
        const wrapped = async (perms: chrome.permissions.Permissions): Promise<boolean> => {
          const reqOrigins = perms.origins ?? [];
          mock.requestCalls.push({ origins: reqOrigins });
          const isGranted = injected.requestOutcome === 'granted';
          if (!isGranted) return false;
          const next = await readGrantedSet();
          for (const o of reqOrigins) {
            if (o === '<all_urls>') {
              for (const p of MANIFEST_OPTIONAL_HOST_PERMISSIONS) next.add(p);
            } else if (isRequestable(o)) {
              // The declared patterns AND any subset of them (e.g.
              // 'https://chatgpt.com/*') are granted VERBATIM, matching
              // Chrome: the granted-set entry is the pattern that was
              // asked for, which is also the pattern `remove` must later
              // exact-match.
              next.add(o);
            }
            // Anything the manifest cannot grant (a non-http(s) scheme,
            // say) is silently dropped — real Chrome rejects the request
            // outright; here we resolve true only for shapes the manifest
            // actually covers, which is sufficient for current coverage.
          }
          await writeGrantedSet(next);
          return true;
        };
        try {
          chrome.permissions.request = wrapped as typeof chrome.permissions.request;
        } catch {
          /* noop */
        }
      }

      // -----------------------------------------------------------------
      // chrome.permissions.remove — THE LOAD-BEARING CHANGE.
      //
      // Real Chrome contract (developer.chrome.com/docs/extensions/reference/api/permissions):
      // "if provided, this must EXACTLY match the pattern of an existing
      // host access request." Pattern mismatch is a silent no-op that
      // resolves true. THIS IS THE BUG TEST 4 SURFACED — the production
      // fix in plan-12 changes the runtime payload from ['<all_urls>'] to
      // manifest patterns so remove() actually exact-matches and the
      // granted set updates.
      //
      // Mock the EXACT contract: only delete entries that exact-match the
      // payload. If any origin in reqOrigins is NOT in the granted set,
      // that entry is a no-op (NOT an error — Chrome resolves true
      // silently). The set is unchanged for unmatched origins.
      // -----------------------------------------------------------------
      if (chrome.permissions && chrome.permissions.remove) {
        const wrapped = async (perms: chrome.permissions.Permissions): Promise<boolean> => {
          const reqOrigins = perms.origins ?? [];
          mock.removeCalls.push({ origins: reqOrigins });
          const granted = await readGrantedSet();
          for (const o of reqOrigins) {
            if (granted.has(o)) granted.delete(o);
            // Pattern mismatch (e.g. literal '<all_urls>' against a
            // granted-set containing only 'https://*/*' + 'http://*/*')
            // is a silent no-op. The set is unchanged for this origin.
          }
          await writeGrantedSet(granted);
          return true;
        };
        try {
          chrome.permissions.remove = wrapped as typeof chrome.permissions.remove;
        } catch {
          /* noop */
        }
      }

      // -----------------------------------------------------------------
      // chrome.permissions.onAdded / onRemoved — synthesized from
      // chrome.storage.onChanged using the Set delta.
      //
      // We intentionally route through the existing chrome.storage event
      // bus (rather than a custom dispatcher on window) so plan-07 cross-
      // context tests get propagation "for free" — every tab that has the
      // mock installed listens to the same storage namespace.
      // -----------------------------------------------------------------
      if (chrome.permissions) {
        type PermListener = (perms: chrome.permissions.Permissions) => void;
        const addedListeners = new Set<PermListener>();
        const removedListeners = new Set<PermListener>();

        const onAddedShim = {
          addListener: (cb: PermListener) => {
            addedListeners.add(cb);
            mock.addedListeners = addedListeners.size;
          },
          removeListener: (cb: PermListener) => {
            addedListeners.delete(cb);
            mock.addedListeners = addedListeners.size;
          },
          hasListener: (cb: PermListener) => addedListeners.has(cb),
          hasListeners: () => addedListeners.size > 0,
        };
        const onRemovedShim = {
          addListener: (cb: PermListener) => {
            removedListeners.add(cb);
            mock.removedListeners = removedListeners.size;
          },
          removeListener: (cb: PermListener) => {
            removedListeners.delete(cb);
            mock.removedListeners = removedListeners.size;
          },
          hasListener: (cb: PermListener) => removedListeners.has(cb),
          hasListeners: () => removedListeners.size > 0,
        };
        try {
          (chrome.permissions as unknown as {
            onAdded: typeof onAddedShim;
            onRemoved: typeof onRemovedShim;
          }).onAdded = onAddedShim;
          (chrome.permissions as unknown as {
            onAdded: typeof onAddedShim;
            onRemoved: typeof onRemovedShim;
          }).onRemoved = onRemovedShim;
        } catch {
          /* noop */
        }

        // Bridge chrome.storage.onChanged → onAdded/onRemoved on Set delta.
        // added = newSet \ oldSet ; removed = oldSet \ newSet.
        try {
          chrome.storage.onChanged.addListener((changes, areaName) => {
            if (areaName !== 'local') return;
            const change = changes[PERM_KEY];
            if (!change) return;
            const oldArr = Array.isArray(change.oldValue)
              ? (change.oldValue as string[])
              : [];
            const newArr = Array.isArray(change.newValue)
              ? (change.newValue as string[])
              : [];
            const oldSet = new Set(oldArr);
            const newSet = new Set(newArr);
            const added: string[] = newArr.filter((o) => !oldSet.has(o));
            const removed: string[] = oldArr.filter((o) => !newSet.has(o));
            if (added.length > 0) {
              const perms: chrome.permissions.Permissions = { origins: added };
              addedListeners.forEach((cb) => {
                try {
                  cb(perms);
                } catch {
                  /* swallow listener errors so others still fire */
                }
              });
            }
            if (removed.length > 0) {
              const perms: chrome.permissions.Permissions = { origins: removed };
              removedListeners.forEach((cb) => {
                try {
                  cb(perms);
                } catch {
                  /* swallow */
                }
              });
            }
          });
        } catch {
          /* noop */
        }
      }
    },
    { initialGranted: opts.initialGranted, requestOutcome },
  );
}

/** Read the current `__permMock` snapshot from a page. */
export async function readPermMock(page: Page): Promise<PermMockState> {
  return (await page.evaluate(() => {
    const w = window as unknown as { __permMock: PermMockState };
    return w.__permMock;
  })) as PermMockState;
}

/**
 * Read the canonical permission state from chrome.storage.local. Bypasses
 * the per-page mock state so cross-tab propagation can be verified.
 *
 * Phase 4 plan-12: backed by Set<string> internally; preserved boolean
 * return for back-compat — true iff the granted-origin set is non-empty.
 */
export async function readPermGranted(page: Page): Promise<boolean> {
  return (await page.evaluate(async () => {
    const out = await chrome.storage.local.get('__permMock:granted-origins');
    const arr = out['__permMock:granted-origins'];
    return Array.isArray(arr) && arr.length > 0;
  })) as boolean;
}

/**
 * Read the raw granted-origin set as a sorted string[] (test diagnostic
 * helper — Phase 4 plan-12 gap closure regression test).
 */
export async function readPermGrantedOrigins(page: Page): Promise<string[]> {
  return (await page.evaluate(async () => {
    const out = await chrome.storage.local.get('__permMock:granted-origins');
    const arr = out['__permMock:granted-origins'];
    return (Array.isArray(arr)
      ? arr.filter((x): x is string => typeof x === 'string')
      : []
    ).sort();
  })) as string[];
}

/**
 * Synthetic flip from outside the page — useful when a spec needs to revoke
 * permission "from the system" rather than via chrome.permissions.remove.
 * Fires the storage.onChanged event bus, so onRemoved listeners on all
 * subscribed tabs fire.
 *
 * Phase 4 plan-12: the boolean granted argument seeds (true) or empties
 * (false) the manifest-declared patterns into the granted-origin set,
 * preserving the prior boolean shape for callers.
 */
export async function setPermGranted(page: Page, granted: boolean): Promise<void> {
  await page.evaluate(async (g) => {
    const next = g ? ['https://*/*', 'http://*/*'] : [];
    await chrome.storage.local.set({ '__permMock:granted-origins': next });
  }, granted);
}

/**
 * Replace the granted-origin set with an EXACT list of patterns.
 *
 * `setPermGranted` above is the boolean shorthand for the batch flow and it
 * writes the two manifest wildcards; the per-site observe-from-load rows need
 * to revoke one single-host pattern while leaving the rest of the set alone, so
 * they need to say precisely what the set becomes. Writing through
 * chrome.storage.local means the onChanged → onRemoved bridge fires exactly as
 * it does for a real external revoke.
 *
 * Phase 07.1 plan 04.
 */
export async function setPermGrantedOrigins(
  page: Page,
  origins: string[],
): Promise<void> {
  await page.evaluate(async (next) => {
    await chrome.storage.local.set({ '__permMock:granted-origins': next });
  }, origins);
}
