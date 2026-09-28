// src/lib/observe/__tests__/fromLoad.test.ts
//
// Phase 07.1 plan 04, Task 1 — behavior tests for the observe-from-load
// registration seam, written against a faked chrome facade.
//
// The whole point of the facade is that these are the tests that CAN run: the
// real surface is `chrome.permissions` (which prompts) plus
// `chrome.scripting.registerContentScripts` (which needs a live extension), and
// neither is reachable from vitest. Everything the module decides — which
// origin is requested, which script id is written, what happens on denial, what
// `status()` reports when the grant disappears behind our back — is decided in
// pure code above the facade, so it is all testable here.
//
// Scope honesty: these tests prove the REGISTRATION contract. They do not prove
// that a registered content script actually accumulates turns on a live
// chatgpt.com page — see `e2e/options-observe-from-load.spec.ts` for the
// boundary coverage and the plan summary for the stated limit.

import { describe, expect, it } from 'vitest';
import {
  CONTENT_SCRIPT_FILE,
  OBSERVE_SITES,
  disableObserveFromLoad,
  enableObserveFromLoad,
  isObserveEnabled,
  isSubsetOfHttpsWildcard,
  observeFlagKey,
  observeScriptId,
  healObserveStatus,
  readObserveStatus,
  resolveObserveSite,
  subscribeToObserveState,
  type ObserveChromeFacade,
  type ObserveSite,
  type RegisteredObserveScript,
} from '../fromLoad';
// Section 7 (CR-03) drives the REAL content-script installer against the fake
// facade below. Importing an entrypoint from a src/ test is unusual; it is done
// because the defect under test is the ORDER of gates inside that entrypoint,
// and nothing lower down can observe it.
import {
  installContentScript,
  SOFT_NAV_POLL_MS,
  type ContentScriptDeps,
  type ContentScriptLocation,
} from '../../../../entrypoints/content';
import type { TurnAccumulator } from '@/lib/site-rules/capture';

// ---------------------------------------------------------------------------
// The fake facade
// ---------------------------------------------------------------------------

interface Fake {
  facade: ObserveChromeFacade;
  /** Every facade method name, in call order — the gesture-order assertion. */
  calls: string[];
  granted: Set<string>;
  registered: Map<string, RegisteredObserveScript>;
  storage: Record<string, unknown>;
  requestOutcome: 'granted' | 'denied';
  /** When set, registerContentScripts rejects with this error. */
  registerError: Error | null;
  fireAdded: (origins: string[]) => void;
  fireRemoved: (origins: string[]) => void;
}

function makeFake(init?: {
  granted?: string[];
  registered?: string[];
  storage?: Record<string, unknown>;
  requestOutcome?: 'granted' | 'denied';
}): Fake {
  const calls: string[] = [];
  const granted = new Set(init?.granted ?? []);
  const registered = new Map<string, RegisteredObserveScript>();
  for (const id of init?.registered ?? []) {
    registered.set(id, {
      id,
      js: [CONTENT_SCRIPT_FILE],
      matches: ['https://example.com/*'],
      runAt: 'document_idle',
      persistAcrossSessions: true,
    });
  }
  const storage: Record<string, unknown> = { ...(init?.storage ?? {}) };

  const addedListeners = new Set<(p: { origins?: string[] }) => void>();
  const removedListeners = new Set<(p: { origins?: string[] }) => void>();

  const state = {
    requestOutcome: init?.requestOutcome ?? ('granted' as const),
    registerError: null as Error | null,
  };

  const facade: ObserveChromeFacade = {
    permissions: {
      contains: async (p) => {
        calls.push('permissions.contains');
        return (p.origins ?? []).every((o) => granted.has(o));
      },
      request: async (p) => {
        calls.push('permissions.request');
        if (state.requestOutcome === 'denied') return false;
        for (const o of p.origins ?? []) granted.add(o);
        return true;
      },
      remove: async (p) => {
        calls.push('permissions.remove');
        for (const o of p.origins ?? []) granted.delete(o);
        return true;
      },
      onAdded: {
        addListener: (cb) => void addedListeners.add(cb),
        removeListener: (cb) => void addedListeners.delete(cb),
      },
      onRemoved: {
        addListener: (cb) => void removedListeners.add(cb),
        removeListener: (cb) => void removedListeners.delete(cb),
      },
    },
    scripting: {
      getRegisteredContentScripts: async (filter) => {
        calls.push('scripting.getRegisteredContentScripts');
        const ids = filter?.ids;
        const all = [...registered.values()];
        return ids ? all.filter((s) => ids.includes(s.id)) : all;
      },
      registerContentScripts: async (scripts) => {
        calls.push('scripting.registerContentScripts');
        if (state.registerError) throw state.registerError;
        for (const s of scripts) {
          if (registered.has(s.id)) {
            throw new Error(`Duplicate script ID '${s.id}'`);
          }
          registered.set(s.id, s);
        }
      },
      unregisterContentScripts: async (filter) => {
        calls.push('scripting.unregisterContentScripts');
        const ids = filter?.ids;
        if (!ids) {
          registered.clear();
          return;
        }
        for (const id of ids) {
          if (!registered.has(id)) {
            // Real Chrome rejects on an unknown id — the module must tolerate it.
            throw new Error(`Nonexistent script ID '${id}'`);
          }
          registered.delete(id);
        }
      },
    },
    storage: {
      get: async (keys) => {
        calls.push('storage.get');
        const list = Array.isArray(keys) ? keys : [keys];
        const out: Record<string, unknown> = {};
        for (const k of list) if (k in storage) out[k] = storage[k];
        return out;
      },
      set: async (items) => {
        calls.push('storage.set');
        Object.assign(storage, items);
      },
      remove: async (keys) => {
        calls.push('storage.remove');
        const list = Array.isArray(keys) ? keys : [keys];
        for (const k of list) delete storage[k];
      },
    },
  };

  return {
    facade,
    calls,
    granted,
    registered,
    storage,
    get requestOutcome() {
      return state.requestOutcome;
    },
    set requestOutcome(v: 'granted' | 'denied') {
      state.requestOutcome = v;
    },
    get registerError() {
      return state.registerError;
    },
    set registerError(v: Error | null) {
      state.registerError = v;
    },
    fireAdded: (origins) => addedListeners.forEach((cb) => cb({ origins })),
    fireRemoved: (origins) => removedListeners.forEach((cb) => cb({ origins })),
  } as Fake;
}

const CHATGPT_ORIGIN = 'https://chatgpt.com/*';
const CLAUDE_ORIGIN = 'https://claude.ai/*';

// ---------------------------------------------------------------------------
// 1. The registry — T-07.1-10 scope containment
// ---------------------------------------------------------------------------

describe('OBSERVE_SITES registry', () => {
  it('contains exactly two sites: chatgpt and claude', () => {
    expect(OBSERVE_SITES.map((s) => s.site)).toEqual(['chatgpt', 'claude']);
  });

  it('uses single-host https match patterns and no http entries', () => {
    for (const entry of OBSERVE_SITES) {
      expect(entry.origin.startsWith('https://')).toBe(true);
      expect(entry.origin.startsWith('http://')).toBe(false);
      // Exactly one host, no wildcard in the host portion.
      expect(entry.origin).toBe(`https://${entry.host}/*`);
      expect(entry.host).not.toContain('*');
    }
  });

  it('every registry pattern is a subset of the shipped https://*/* optional permission (D-07.1-1)', () => {
    for (const entry of OBSERVE_SITES) {
      expect(isSubsetOfHttpsWildcard(entry.origin)).toBe(true);
    }
  });

  it('rejects patterns that are NOT subsets of https://*/*', () => {
    expect(isSubsetOfHttpsWildcard('http://chatgpt.com/*')).toBe(false);
    expect(isSubsetOfHttpsWildcard('<all_urls>')).toBe(false);
    expect(isSubsetOfHttpsWildcard('https://*/*')).toBe(true);
    expect(isSubsetOfHttpsWildcard('file:///*')).toBe(false);
    expect(isSubsetOfHttpsWildcard('ftp://chatgpt.com/*')).toBe(false);
  });

  it('namespaces every registration id under clipper-observe-', () => {
    for (const entry of OBSERVE_SITES) {
      expect(entry.scriptId).toBe(`clipper-observe-${entry.site}`);
      expect(observeScriptId(entry.site)).toBe(entry.scriptId);
    }
  });

  it('namespaces the persisted flag under clipper:observe:', () => {
    expect(observeFlagKey('chatgpt')).toBe('clipper:observe:chatgpt');
    expect(observeFlagKey('claude')).toBe('clipper:observe:claude');
  });
});

describe('resolveObserveSite', () => {
  it('matches the two hosts exactly, case- and port-insensitively', () => {
    expect(resolveObserveSite('chatgpt.com')).toBe('chatgpt');
    expect(resolveObserveSite('ChatGPT.com')).toBe('chatgpt');
    expect(resolveObserveSite('chatgpt.com.')).toBe('chatgpt');
    expect(resolveObserveSite('claude.ai')).toBe('claude');
  });

  it('never widens to subdomains or lookalike hosts (T-07.1-10)', () => {
    expect(resolveObserveSite('evil-chatgpt.com')).toBeNull();
    expect(resolveObserveSite('chatgpt.com.attacker.example')).toBeNull();
    expect(resolveObserveSite('www.chatgpt.com')).toBeNull();
    expect(resolveObserveSite('gemini.google.com')).toBeNull();
    expect(resolveObserveSite('')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2. enable()
// ---------------------------------------------------------------------------

describe('enableObserveFromLoad', () => {
  it('requests exactly the one site origin and nothing broader', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    expect([...f.granted]).toEqual([CHATGPT_ORIGIN]);
  });

  it('calls permissions.request as the FIRST facade call (gesture token, D-19 rule)', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    expect(f.calls[0]).toBe('permissions.request');
  });

  it('registers the bundled content script for that host, persistently', async () => {
    const f = makeFake();
    const ok = await enableObserveFromLoad('claude', f.facade);
    expect(ok).toBe('on');
    const script = f.registered.get('clipper-observe-claude');
    expect(script).toEqual({
      id: 'clipper-observe-claude',
      js: [CONTENT_SCRIPT_FILE],
      matches: [CLAUDE_ORIGIN],
      runAt: 'document_idle',
      persistAcrossSessions: true,
    });
  });

  it('persists the per-site flag on success', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    expect(f.storage['clipper:observe:chatgpt']).toBe(true);
    expect(await isObserveEnabled('chatgpt', f.facade)).toBe(true);
  });

  it("on denial: returns 'denied', registers nothing, leaves the flag off", async () => {
    const f = makeFake({ requestOutcome: 'denied' });
    const ok = await enableObserveFromLoad('chatgpt', f.facade);
    expect(ok).toBe('denied');
    expect(f.registered.size).toBe(0);
    expect(f.storage['clipper:observe:chatgpt']).toBeUndefined();
    expect(f.calls).not.toContain('scripting.registerContentScripts');
  });

  it('is idempotent — a second enable replaces rather than duplicate-id-throws', async () => {
    const f = makeFake();
    expect(await enableObserveFromLoad('chatgpt', f.facade)).toBe('on');
    expect(await enableObserveFromLoad('chatgpt', f.facade)).toBe('on');
    expect(f.registered.size).toBe(1);
    expect(f.storage['clipper:observe:chatgpt']).toBe(true);
  });

  it('does not persist the flag when registration fails', async () => {
    const f = makeFake();
    f.registerError = new Error('registration exploded');
    const ok = await enableObserveFromLoad('chatgpt', f.facade);
    expect(ok).toBe('registration-failed');
    expect(f.storage['clipper:observe:chatgpt']).toBeUndefined();
  });

  // ── WR-01 ──────────────────────────────────────────────────────────────
  //
  // The privacy-posture one. The module header promises "'off' means the
  // extension genuinely cannot read that host again" — so a grant that arrived
  // and then produced nothing must not be kept. Pre-fix, `catch { return false }`
  // left `https://chatgpt.com/*` granted forever while the Privacy row rendered
  // the site as off and the user was toasted "denied" for a grant that had in
  // fact succeeded.
  it('WR-01: a failed registration ROLLS BACK the grant it just obtained', async () => {
    const f = makeFake();
    f.registerError = new Error('registration exploded');
    const ok = await enableObserveFromLoad('chatgpt', f.facade);
    expect(ok).toBe('registration-failed');
    // The whole point: nothing is retained.
    expect(f.granted.has(CHATGPT_ORIGIN)).toBe(false);
    expect(f.calls).toContain('permissions.remove');
  });

  it('WR-01: a DENIAL and a FAILED REGISTRATION are distinguishable outcomes', async () => {
    // They need different copy — "Chrome did not grant access" is a lie when
    // Chrome granted it and our own registration is what fell over.
    const denied = makeFake({ requestOutcome: 'denied' });
    const broken = makeFake();
    broken.registerError = new Error('registration exploded');
    expect(await enableObserveFromLoad('chatgpt', denied.facade)).toBe('denied');
    expect(await enableObserveFromLoad('chatgpt', broken.facade)).toBe(
      'registration-failed',
    );
  });

  it('WR-01: a rollback that itself fails still reports the truth', async () => {
    const f = makeFake();
    f.registerError = new Error('registration exploded');
    f.facade.permissions.remove = async () => {
      throw new Error('cannot revoke here');
    };
    await expect(enableObserveFromLoad('chatgpt', f.facade)).resolves.toBe(
      'registration-failed',
    );
  });

  it("returns 'denied' rather than throwing when the request itself rejects", async () => {
    const f = makeFake();
    f.facade.permissions.request = async () => {
      throw new Error('This function must be called during a user gesture');
    };
    await expect(enableObserveFromLoad('chatgpt', f.facade)).resolves.toBe(
      'denied',
    );
  });
});

// ---------------------------------------------------------------------------
// 3. disable()
// ---------------------------------------------------------------------------

describe('disableObserveFromLoad', () => {
  it('unregisters the script, revokes the origin, clears the flag', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    await disableObserveFromLoad('chatgpt', f.facade);
    expect(f.registered.size).toBe(0);
    expect(f.granted.has(CHATGPT_ORIGIN)).toBe(false);
    expect(f.storage['clipper:observe:chatgpt']).toBeUndefined();
  });

  it('only ever targets its own namespaced id', async () => {
    const f = makeFake({ registered: ['someone-elses-script'] });
    await enableObserveFromLoad('chatgpt', f.facade);
    await disableObserveFromLoad('chatgpt', f.facade);
    expect([...f.registered.keys()]).toEqual(['someone-elses-script']);
  });

  it('is tolerant of already-unregistered / already-revoked state', async () => {
    const f = makeFake();
    await expect(disableObserveFromLoad('claude', f.facade)).resolves.toMatchObject({
      off: true,
    });
    await expect(disableObserveFromLoad('claude', f.facade)).resolves.toMatchObject({
      off: true,
    });
  });

  // ── WR-06 ──────────────────────────────────────────────────────────────
  //
  // `permissions.remove({origins:['https://chatgpt.com/*']})` cannot partially
  // revoke the broader batch `https://*/*` grant when the user holds it. The
  // rejection was swallowed and disable resolved `true` regardless, so the
  // header's "off means the extension genuinely cannot read that host again"
  // was not what the code delivered. Unregistering IS what stops us reading the
  // host at load, and that still happens — the fix is to say which of the two
  // we got rather than to claim the stronger one.
  it('WR-06: reports revoked:false when a broader grant blocks the revoke', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    // The batch https://*/* opt-in is held: remove cannot subtract from it, and
    // `contains` keeps answering true because of the wildcard.
    f.facade.permissions.remove = async () => false;
    f.facade.permissions.contains = async () => true;

    const out = await disableObserveFromLoad('chatgpt', f.facade);
    // Still OFF — the registration is gone, which is what actually stops us.
    expect(out.off).toBe(true);
    expect(f.registered.has('clipper-observe-chatgpt')).toBe(false);
    expect(f.storage['clipper:observe:chatgpt']).toBeUndefined();
    // …but honest about the grant.
    expect(out.revoked).toBe(false);
  });

  it('WR-06: reports revoked:true on the ordinary single-grant path', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    const out = await disableObserveFromLoad('chatgpt', f.facade);
    expect(out).toEqual({ off: true, revoked: true });
  });

  it('leaves the OTHER site untouched', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    await enableObserveFromLoad('claude', f.facade);
    await disableObserveFromLoad('chatgpt', f.facade);
    expect([...f.registered.keys()]).toEqual(['clipper-observe-claude']);
    expect(f.granted.has(CLAUDE_ORIGIN)).toBe(true);
    expect(f.storage['clipper:observe:claude']).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4. status()
// ---------------------------------------------------------------------------

describe('healObserveStatus', () => {
  it('is true only when the permission is held AND the script is registered', async () => {
    const f = makeFake();
    expect(await healObserveStatus('chatgpt', f.facade)).toBe(false);
    await enableObserveFromLoad('chatgpt', f.facade);
    expect(await healObserveStatus('chatgpt', f.facade)).toBe(true);
  });

  it('reports off and SELF-HEALS when the permission was revoked behind our back', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    // External revoke (chrome://extensions, or a sibling flow) — the
    // registration survives it, so the script would keep running with no grant.
    f.granted.delete(CHATGPT_ORIGIN);

    expect(await healObserveStatus('chatgpt', f.facade)).toBe(false);
    expect(f.registered.has('clipper-observe-chatgpt')).toBe(false);
    expect(f.storage['clipper:observe:chatgpt']).toBeUndefined();
  });

  it('reports off and clears the flag when the registration disappeared', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    f.registered.delete('clipper-observe-chatgpt');
    expect(await healObserveStatus('chatgpt', f.facade)).toBe(false);
    expect(f.storage['clipper:observe:chatgpt']).toBeUndefined();
  });

  it('degrades to false rather than throwing when the facade is broken', async () => {
    const f = makeFake();
    f.facade.permissions.contains = async () => {
      throw new Error('no permissions API here');
    };
    await expect(healObserveStatus('claude', f.facade)).resolves.toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 4b. WR-05 — the read is a READ
// ---------------------------------------------------------------------------
//
// `observeStatus` was named and documented as a read but mutated on every
// non-true outcome. `isRegistered` swallowed a `getRegisteredContentScripts`
// failure and returned `false`, so a transient API blip during an ordinary
// Options-page open was enough to clear a HEALTHY site's flag — silently
// disabling observe-from-load while the grant stayed. The read and the heal are
// now separate, and neither acts on an UNKNOWN registration.

describe('readObserveStatus — pure', () => {
  it('reports both halves and never mutates', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    const out = await readObserveStatus('chatgpt', f.facade);
    expect(out).toEqual({ hasPermission: true, registered: true, on: true });
    expect(f.registered.has('clipper-observe-chatgpt')).toBe(true);
    expect(f.storage['clipper:observe:chatgpt']).toBe(true);
  });

  it('WR-05: an external revoke does NOT unregister through a read', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    f.granted.delete(CHATGPT_ORIGIN);

    const out = await readObserveStatus('chatgpt', f.facade);
    expect(out.on).toBe(false);
    // Healing is the caller's explicit decision, not a side effect of asking.
    expect(f.registered.has('clipper-observe-chatgpt')).toBe(true);
    expect(f.storage['clipper:observe:chatgpt']).toBe(true);
  });

  it("WR-05: a failed registration query is UNKNOWN, not 'absent'", async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    f.facade.scripting.getRegisteredContentScripts = async () => {
      throw new Error('transient');
    };
    const out = await readObserveStatus('chatgpt', f.facade);
    expect(out.registered).toBeNull();
    expect(out.on).toBe(false);
  });
});

describe('healObserveStatus — WR-05 safety', () => {
  it('refuses to heal while the registration state is UNKNOWN', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    f.facade.scripting.getRegisteredContentScripts = async () => {
      throw new Error('transient');
    };

    await healObserveStatus('chatgpt', f.facade);

    // THE assertion: an API blip must not disable a healthy site. Pre-fix,
    // merely opening the Options page in this state cleared the flag.
    expect(f.storage['clipper:observe:chatgpt']).toBe(true);
    expect(f.registered.has('clipper-observe-chatgpt')).toBe(true);
  });

  it('still heals a REAL orphan — a registration with no grant behind it', async () => {
    const f = makeFake();
    await enableObserveFromLoad('chatgpt', f.facade);
    f.granted.delete(CHATGPT_ORIGIN);

    expect(await healObserveStatus('chatgpt', f.facade)).toBe(false);
    expect(f.registered.has('clipper-observe-chatgpt')).toBe(false);
    expect(f.storage['clipper:observe:chatgpt']).toBeUndefined();
  });
});

describe('isObserveEnabled', () => {
  it('is false by default — strictly opt-in (D-07.1-1)', async () => {
    const f = makeFake();
    for (const site of ['chatgpt', 'claude'] as ObserveSite[]) {
      expect(await isObserveEnabled(site, f.facade)).toBe(false);
    }
  });

  it('reads only the exact per-site key', async () => {
    const f = makeFake({ storage: { 'clipper:observe:claude': true } });
    expect(await isObserveEnabled('claude', f.facade)).toBe(true);
    expect(await isObserveEnabled('chatgpt', f.facade)).toBe(false);
  });

  it('degrades to false when storage throws', async () => {
    const f = makeFake();
    f.facade.storage.get = async () => {
      throw new Error('storage unavailable');
    };
    await expect(isObserveEnabled('chatgpt', f.facade)).resolves.toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 5. Live state
// ---------------------------------------------------------------------------

describe('subscribeToObserveState', () => {
  it('fires per site on add and remove of that site origin', async () => {
    const f = makeFake();
    const seen: Array<[ObserveSite, boolean]> = [];
    const unsub = subscribeToObserveState((site, granted) => {
      seen.push([site, granted]);
    }, f.facade);

    f.fireAdded([CHATGPT_ORIGIN]);
    f.fireRemoved([CLAUDE_ORIGIN]);
    expect(seen).toEqual([
      ['chatgpt', true],
      ['claude', false],
    ]);
    unsub();
  });

  it('ignores unrelated origins (the batch <all_urls> grant must not flip these rows)', () => {
    const f = makeFake();
    const seen: Array<[ObserveSite, boolean]> = [];
    const unsub = subscribeToObserveState((site, granted) => {
      seen.push([site, granted]);
    }, f.facade);

    f.fireAdded(['https://*/*', 'http://*/*']);
    f.fireRemoved(['<all_urls>']);
    expect(seen).toEqual([]);
    unsub();
  });

  it('stops firing after unsubscribe', () => {
    const f = makeFake();
    const seen: Array<[ObserveSite, boolean]> = [];
    const unsub = subscribeToObserveState((site, granted) => {
      seen.push([site, granted]);
    }, f.facade);
    unsub();
    f.fireAdded([CHATGPT_ORIGIN]);
    expect(seen).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// 7. CR-03 — the content script's load-time gates, driven through the SAME
//    fake facade the registration tests above use.
// ---------------------------------------------------------------------------
//
// WHY THIS LIVES HERE rather than beside the content script: `isObserveEnabled`
// is the gate under test, this file already owns a faithful fake of the chrome
// surface that gate reads, and the defect CR-03 describes is entirely about the
// ORDER the gates run in. Driving the real `installContentScript` against the
// real `isObserveEnabled` is the only way to assert that order end to end.
//
// The accumulator and the guided controller are faked, because what is asserted
// here is WHEN one is created — never what it collects (that is
// src/lib/site-rules/capture/__tests__/). Everything else is real:
// `resolveObserveSite`, `isObserveEnabled`, `isGuidedSurface` and
// `resolveCaptureConfig` all run their shipped implementations, so a gate that
// stops behaving cannot pass this suite.

describe('observe-from-load gates in the content script (CR-03)', () => {
  interface CsHarness {
    deps: ContentScriptDeps;
    loc: { hostname: string; pathname: string; origin: string; href: string };
    /** One entry per `ctx.setInterval` call — the armed soft-nav watchers. */
    intervals: Array<{ handler: () => void; ms: number | undefined }>;
    /** Run every armed watcher once, then drain the microtask queue. */
    tick: () => Promise<void>;
    accumulatorCount: () => number;
  }

  function makeCsHarness(init: {
    hostname: string;
    pathname: string;
    facade: ObserveChromeFacade;
  }): CsHarness {
    const loc = {
      hostname: init.hostname,
      pathname: init.pathname,
      origin: `https://${init.hostname}`,
      href: `https://${init.hostname}${init.pathname}`,
    };
    const intervals: Array<{ handler: () => void; ms: number | undefined }> = [];
    let accumulators = 0;

    const deps: ContentScriptDeps = {
      ctx: {
        setInterval: (handler, ms) => {
          intervals.push({ handler, ms });
          return intervals.length;
        },
        onInvalidated: () => () => {},
      },
      win: {},
      doc: { title: 'fixture' } as unknown as Document,
      loc: loc as ContentScriptLocation,
      addMessageListener: () => {},
      removeMessageListener: () => {},
      sendRuntimeMessage: async () => undefined,
      observeFacade: init.facade,
      getMessage: () => '',
      createAccumulator: () => {
        accumulators += 1;
        return {
          start: () => {},
          stop: () => {},
          size: () => 0,
          entries: () => [],
          reinsert: () => 0,
          subscribe: () => () => {},
        } as unknown as TurnAccumulator;
      },
      createGuided: () => null,
      sweep: async () => null,
    };

    return {
      deps,
      loc,
      intervals,
      accumulatorCount: () => accumulators,
      tick: async () => {
        for (const i of [...intervals]) i.handler();
        // `startObservingFromLoad` awaits one storage read; draining three
        // times is more than the chain needs and costs nothing.
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      },
    };
  }

  it('arms the soft-navigation watcher on an opted-in HOST, before the path gate', async () => {
    const f = makeFake({ storage: { 'clipper:observe:chatgpt': true } });
    // The dominant SPA entry path: the app ROOT, not a conversation.
    const h = makeCsHarness({
      hostname: 'chatgpt.com',
      pathname: '/',
      facade: f.facade,
    });

    const instance = installContentScript(h.deps);
    expect(instance).not.toBeNull();
    await instance!.startObservingFromLoad();

    // Nothing is accumulated yet — `/` is not a conversation, and gate 2 still
    // decides that.
    expect(instance!.record.accumulator).toBeNull();
    // …but SOMETHING is watching for the pushState that follows. This is the
    // whole of CR-03: pre-fix, `armSoftNavigationReset()` sat AFTER the path
    // gate and this array was empty on every entry except a direct hit on a
    // conversation URL.
    expect(h.intervals).toHaveLength(1);
    expect(h.intervals[0]!.ms).toBe(SOFT_NAV_POLL_MS);
  });

  it('starts accumulating when a sidebar click pushStates into /c/<id>', async () => {
    const f = makeFake({ storage: { 'clipper:observe:chatgpt': true } });
    const h = makeCsHarness({
      hostname: 'chatgpt.com',
      pathname: '/',
      facade: f.facade,
    });
    const instance = installContentScript(h.deps)!;
    await instance.startObservingFromLoad();

    // The sidebar click: a pushState from the app root into a conversation.
    h.loc.pathname = '/c/abc123';
    h.loc.href = 'https://chatgpt.com/c/abc123';
    await h.tick();

    expect(instance.record.accumulator).not.toBeNull();
    expect(h.accumulatorCount()).toBe(1);
  });

  it('claude.ai behaves the same — / then a pushState to /chat/<id>', async () => {
    const f = makeFake({ storage: { 'clipper:observe:claude': true } });
    const h = makeCsHarness({
      hostname: 'claude.ai',
      pathname: '/',
      facade: f.facade,
    });
    const instance = installContentScript(h.deps)!;
    await instance.startObservingFromLoad();
    expect(h.intervals).toHaveLength(1);

    h.loc.pathname = '/chat/xyz';
    await h.tick();
    expect(instance.record.accumulator).not.toBeNull();
  });

  it('a toggled-OFF host arms nothing and accumulates nothing (gate 3 still first)', async () => {
    const f = makeFake(); // no flag written
    const h = makeCsHarness({
      hostname: 'chatgpt.com',
      pathname: '/c/abc123', // even ON a conversation
      facade: f.facade,
    });
    const instance = installContentScript(h.deps)!;
    await instance.startObservingFromLoad();

    expect(h.intervals).toHaveLength(0);
    expect(instance.record.accumulator).toBeNull();
    // One host lookup and one storage read — and nothing else, ever.
    expect(f.calls).toEqual(['storage.get']);
  });

  it('a non-registry host does not even read storage', async () => {
    const f = makeFake({ storage: { 'clipper:observe:chatgpt': true } });
    const h = makeCsHarness({
      hostname: 'example.com',
      pathname: '/c/abc123',
      facade: f.facade,
    });
    const instance = installContentScript(h.deps)!;
    await instance.startObservingFromLoad();

    expect(h.intervals).toHaveLength(0);
    expect(f.calls).toEqual([]);
  });

  it('leaving a conversation for a non-conversation path clears the accumulator', async () => {
    const f = makeFake({ storage: { 'clipper:observe:chatgpt': true } });
    const h = makeCsHarness({
      hostname: 'chatgpt.com',
      pathname: '/c/abc123',
      facade: f.facade,
    });
    const instance = installContentScript(h.deps)!;
    await instance.startObservingFromLoad();
    expect(instance.record.accumulator).not.toBeNull();

    h.loc.pathname = '/'; // back to the app root
    await h.tick();
    expect(instance.record.accumulator).toBeNull();
    // Still watching: the NEXT sidebar click must be noticed too.
    expect(h.intervals).toHaveLength(1);
  });

  it('moving between two conversations replaces the accumulator (no cross-thread bleed)', async () => {
    const f = makeFake({ storage: { 'clipper:observe:chatgpt': true } });
    const h = makeCsHarness({
      hostname: 'chatgpt.com',
      pathname: '/c/aaa',
      facade: f.facade,
    });
    const instance = installContentScript(h.deps)!;
    await instance.startObservingFromLoad();
    const first = instance.record.accumulator;

    h.loc.pathname = '/c/bbb';
    await h.tick();

    expect(instance.record.accumulator).not.toBeNull();
    expect(instance.record.accumulator).not.toBe(first);
    expect(h.accumulatorCount()).toBe(2);
  });

  it('re-reads the opt-in on every soft navigation — a toggle-off mid-session stops it', async () => {
    const f = makeFake({ storage: { 'clipper:observe:chatgpt': true } });
    const h = makeCsHarness({
      hostname: 'chatgpt.com',
      pathname: '/',
      facade: f.facade,
    });
    const instance = installContentScript(h.deps)!;
    await instance.startObservingFromLoad();

    delete f.storage['clipper:observe:chatgpt'];
    h.loc.pathname = '/c/abc123';
    await h.tick();

    expect(instance.record.accumulator).toBeNull();
  });
});
