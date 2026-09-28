// src/lib/site-rules/capture/__tests__/injection.test.ts
//
// Phase 07.1 plan 06, Task 2 — CR-05: ONE injection wins.
//
// ─── THE DEFECT ────────────────────────────────────────────────────────────
//
// There are two ways the content script can enter a document: the registered
// content script at `document_idle` (observe-from-load) and the clip gesture's
// `executeScript` recovery in `sendToTabWithInjection`. Before this plan only
// the ACCUMULATOR was deduped across them; `browser.runtime.onMessage
// .addListener` and the guided controller were plain closure variables inside
// `main()`, so a second injection added a second listener and a second
// controller.
//
// Two listeners answering one CLIP_TAB is a race with two very different
// outcomes: injection A (controller already pending) answers
// `{ok:false, code:'GUIDED_PENDING'}` and HOLDS the clip, while injection B —
// fresh controller, fresh INITIAL_COMPLETENESS — can sample-and-proceed and
// answer `{ok:true, html}` carrying only the currently-mounted turns. That
// second answer is a silent partial clip, the precise outcome this phase
// exists to remove. Two controllers also meant two poll timers and a possible
// second GUIDED_CLIP_FINALIZE — a second saved file.
//
// ─── WHAT IS ASSERTED, AND WHY IT IS THE RIGHT THING ───────────────────────
//
// The property under test is observable behaviour, not bookkeeping: after N
// injections, ONE CLIP_TAB produces ONE answer and ONE finalize dispatch. The
// record counters (`listeners`, `owners`, `installs`) are asserted alongside
// because they are what the e2e probe reads from the isolated world, so they
// have to stay truthful.
//
// ─── THE TWO ORDERINGS, BOTH OF WHICH HAPPEN ───────────────────────────────
//
// 1. A live owner is still valid → the second injection is INERT. It must not
//    register a listener, must not build a controller, and above all must not
//    tear down the owner's accumulator: dropping the collected turns on
//    re-injection would itself produce the partial clip.
//
// 2. The owner's context has been invalidated → the second injection TAKES
//    OVER. This is the common case in production, because WXT's
//    `ContentScriptContext` constructor calls `stopOldScripts()`, which
//    invalidates every older context for the entrypoint the moment a newer copy
//    starts. WXT does NOT remove the old `onMessage` listener, so the takeover
//    has to remove it explicitly — otherwise the "one listener" property fails
//    on exactly the path that occurs in the wild. The accumulator survives the
//    takeover; it is a page-side MutationObserver that is still collecting.
//
// ─── MUTATION-CHECKED ──────────────────────────────────────────────────────
//
// Verified to fail against the pre-fix shape: reinstating the per-injection
// `addMessageListener(listener)` (i.e. removing the early `return null` and the
// release-before-register step) turns "one listener / one answer" red.

import { describe, expect, it, vi } from 'vitest';

// The clip pipeline below the content script is not what this file is about.
// Stubbing it keeps every assertion here about instance COUNT.
vi.mock('@/lib/dom/captureForClip', () => ({
  captureForClip: async () => ({ ok: true as const, html: '<p>clip</p>' }),
}));
vi.mock('@/lib/dom/captureMode', () => ({
  loadLastMode: async () => 'auto',
  saveLastMode: async () => {},
}));
vi.mock('@/lib/dom/serializeDom', () => ({
  serializeDom: () => '<p>selection</p>',
}));

import {
  installContentScript,
  CONTENT_SCRIPT_INSTANCE_SLOT,
  SOFT_NAV_POLL_MS,
  type ContentScriptDeps,
  type ContentScriptInstance,
  type ContentScriptLocation,
  type ContentScriptRecord,
} from '../../../../../entrypoints/content';
import type {
  GuidedClipController,
  TurnAccumulator,
} from '@/lib/site-rules/capture';

type Listener = Parameters<NonNullable<ContentScriptDeps['addMessageListener']>>[0];

interface FakeController extends GuidedClipController {
  /** Simulate the completeness predicate firing for THIS controller. */
  fire(): void;
}

/**
 * One document, into which the content script can be injected repeatedly.
 *
 * `win` is the isolated world's shared global — the one thing every injection
 * genuinely sees in common — and the listener registry stands in for
 * `browser.runtime.onMessage`.
 */
function makeDocumentHarness(init?: { hostname?: string; pathname?: string }) {
  const loc: { hostname: string; pathname: string; origin: string; href: string } = {
    hostname: init?.hostname ?? 'chatgpt.com',
    pathname: init?.pathname ?? '/c/abc123',
    origin: `https://${init?.hostname ?? 'chatgpt.com'}`,
    href: `https://${init?.hostname ?? 'chatgpt.com'}${init?.pathname ?? '/c/abc123'}`,
  };
  const win: Record<string, unknown> = {};
  const doc = { title: 'A conversation' } as unknown as Document;

  /** Currently REGISTERED listeners — the thing a CLIP_TAB actually reaches. */
  const listeners: Listener[] = [];
  const accumulators: TurnAccumulator[] = [];
  const controllers: FakeController[] = [];
  const finalizeDispatches: unknown[] = [];
  /** Poll timers that have NOT been cleared by a context invalidation. */
  const liveIntervals: Array<{ handler: () => void; ms: number | undefined }> = [];

  let clipDecision: 'proceed' | 'pending' = 'pending';

  function makeAccumulator(): TurnAccumulator {
    const acc = {
      start: () => {},
      stop: () => {},
      size: () => 3,
      entries: () => [],
      reinsert: () => 3,
      subscribe: () => () => {},
    } as unknown as TurnAccumulator;
    accumulators.push(acc);
    return acc;
  }

  function makeController(
    dispatchFinalize: (msg: unknown) => Promise<unknown>,
  ): FakeController {
    const controller = {
      requestClip: () => clipDecision,
      state: () => 'pending' as const,
      acceptedPartial: () => false,
      acceptPartial: async () => {},
      dismiss: () => {},
      destroy: () => {},
      fire: () => {
        void dispatchFinalize({ type: 'GUIDED_CLIP_FINALIZE', mode: 'auto' });
      },
    } as unknown as FakeController;
    controllers.push(controller);
    return controller;
  }

  interface Injection {
    instance: ContentScriptInstance | null;
    /** Simulate WXT invalidating THIS injection's context. */
    invalidate(): void;
  }

  function inject(): Injection {
    const invalidationCbs: Array<() => void> = [];
    const ownIntervals: Array<{ handler: () => void; ms: number | undefined }> = [];

    const deps: ContentScriptDeps = {
      ctx: {
        setInterval: (handler, ms) => {
          const entry = { handler, ms };
          ownIntervals.push(entry);
          liveIntervals.push(entry);
          return liveIntervals.length;
        },
        onInvalidated: (cb) => {
          invalidationCbs.push(cb);
          return () => {
            const i = invalidationCbs.indexOf(cb);
            if (i >= 0) invalidationCbs.splice(i, 1);
          };
        },
      },
      win,
      doc,
      loc: loc as ContentScriptLocation,
      addMessageListener: (l) => void listeners.push(l),
      removeMessageListener: (l) => {
        const i = listeners.indexOf(l);
        if (i >= 0) listeners.splice(i, 1);
      },
      sendRuntimeMessage: async (msg) => {
        finalizeDispatches.push(msg);
        return { ok: true };
      },
      observeFacade: {
        permissions: {
          contains: async () => false,
          request: async () => false,
          remove: async () => true,
          onAdded: { addListener: () => {}, removeListener: () => {} },
          onRemoved: { addListener: () => {}, removeListener: () => {} },
        },
        scripting: {
          getRegisteredContentScripts: async () => [],
          registerContentScripts: async () => {},
          unregisterContentScripts: async () => {},
        },
        storage: {
          // Observe-from-load is ON for chatgpt in this harness, so the load
          // path arms exactly as it does for an opted-in user.
          get: async () => ({ 'clipper:observe:chatgpt': true }),
          set: async () => {},
          remove: async () => {},
        },
      },
      getMessage: (key) => key,
      createAccumulator: () => makeAccumulator(),
      createGuided: (options) =>
        makeController(
          options.dispatchFinalize as (msg: unknown) => Promise<unknown>,
        ),
      sweep: async () => null,
    };

    const instance = installContentScript(deps);
    return {
      instance,
      invalidate: () => {
        // WXT's ctx.setInterval clears its own timers on invalidation.
        for (const entry of ownIntervals) {
          const i = liveIntervals.indexOf(entry);
          if (i >= 0) liveIntervals.splice(i, 1);
        }
        for (const cb of [...invalidationCbs]) cb();
      },
    };
  }

  /** Deliver ONE message to every REGISTERED listener; collect every answer. */
  async function dispatch(msg: Record<string, unknown>): Promise<unknown[]> {
    const answers: unknown[] = [];
    for (const l of [...listeners]) {
      l(msg as never, {}, (response) => void answers.push(response));
    }
    // The handler is async: drain enough microtasks for the CLIP_TAB chain.
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
    return answers;
  }

  return {
    loc,
    win,
    inject,
    dispatch,
    listeners,
    accumulators,
    controllers,
    finalizeDispatches,
    liveIntervals,
    record: () => win[CONTENT_SCRIPT_INSTANCE_SLOT] as ContentScriptRecord,
    setClipDecision: (d: 'proceed' | 'pending') => {
      clipDecision = d;
    },
  };
}

// ---------------------------------------------------------------------------
// Ordering 1 — the first owner is still live
// ---------------------------------------------------------------------------

describe('double injection while the first instance is live (CR-05)', () => {
  it('the second injection is inert: no listener, no controller, no timer', async () => {
    const h = makeDocumentHarness();

    const a = h.inject();
    expect(a.instance).not.toBeNull();
    await a.instance!.startObservingFromLoad();
    expect(h.listeners).toHaveLength(1);
    expect(h.liveIntervals).toHaveLength(1);

    const b = h.inject();
    expect(b.instance).toBeNull();
    await Promise.resolve();

    expect(h.listeners).toHaveLength(1);
    expect(h.liveIntervals).toHaveLength(1);
    expect(h.record().listeners).toBe(1);
    expect(h.record().installs).toBe(2);
    expect(h.record().owners).toBe(1);
  });

  it('the inert injection does NOT tear down the owner’s accumulator', async () => {
    const h = makeDocumentHarness();
    const a = h.inject();
    await a.instance!.startObservingFromLoad();
    const collected = h.record().accumulator;
    expect(collected).not.toBeNull();

    h.inject();

    // Same object, still on the record. Dropping it here would trade one
    // instance of the partial-clip bug for another.
    expect(h.record().accumulator).toBe(collected);
    expect(h.accumulators).toHaveLength(1);
  });

  it('one CLIP_TAB produces exactly ONE answer', async () => {
    const h = makeDocumentHarness();
    const a = h.inject();
    await a.instance!.startObservingFromLoad();
    h.inject();

    const answers = await h.dispatch({ type: 'CLIP_TAB', mode: 'auto' });

    expect(answers).toHaveLength(1);
    // …and it is the HELD answer, not a silent partial clip.
    expect(answers[0]).toMatchObject({
      ok: false,
      error: { code: 'GUIDED_PENDING' },
    });
    expect(h.controllers).toHaveLength(1);
  });

  it('a proceeding CLIP_TAB also produces exactly one answer', async () => {
    const h = makeDocumentHarness();
    h.setClipDecision('proceed');
    const a = h.inject();
    await a.instance!.startObservingFromLoad();
    h.inject();
    h.inject();

    const answers = await h.dispatch({ type: 'CLIP_TAB', mode: 'auto' });
    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ ok: true, html: '<p>clip</p>' });
    expect(h.record().installs).toBe(3);
    expect(h.record().owners).toBe(1);
  });

  it('one controller means one GUIDED_CLIP_FINALIZE dispatch', async () => {
    const h = makeDocumentHarness();
    const a = h.inject();
    await a.instance!.startObservingFromLoad();
    h.inject();
    await h.dispatch({ type: 'CLIP_TAB', mode: 'auto' });

    expect(h.controllers).toHaveLength(1);
    for (const c of h.controllers) c.fire();
    await Promise.resolve();

    // Two controllers would have meant two finalizes — and two saved files.
    expect(h.finalizeDispatches).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Ordering 2 — WXT already invalidated the first owner (the common case)
// ---------------------------------------------------------------------------

describe('re-injection after the owner’s context is invalidated (CR-05)', () => {
  it('removes the dead listener before registering the new one', async () => {
    const h = makeDocumentHarness();
    const a = h.inject();
    await a.instance!.startObservingFromLoad();
    expect(h.listeners).toHaveLength(1);

    // This is what WXT's stopOldScripts() does to the older context the moment
    // a newer copy of the same entrypoint starts.
    a.invalidate();
    expect(h.listeners).toHaveLength(0);

    const b = h.inject();
    expect(b.instance).not.toBeNull();
    await b.instance!.startObservingFromLoad();

    expect(h.listeners).toHaveLength(1);
    expect(h.record().listeners).toBe(1);
    expect(h.record().owners).toBe(2);

    const answers = await h.dispatch({ type: 'CLIP_TAB', mode: 'auto' });
    expect(answers).toHaveLength(1);
  });

  it('the new owner inherits the accumulator instead of starting blind', async () => {
    const h = makeDocumentHarness();
    const a = h.inject();
    await a.instance!.startObservingFromLoad();
    const collected = h.record().accumulator;

    a.invalidate();
    const b = h.inject();
    await b.instance!.startObservingFromLoad();

    expect(h.record().accumulator).toBe(collected);
    // Exactly one accumulator has ever been built for this document.
    expect(h.accumulators).toHaveLength(1);
  });

  it('leaves exactly one live poll timer (WR-04)', async () => {
    const h = makeDocumentHarness();
    const a = h.inject();
    await a.instance!.startObservingFromLoad();
    expect(h.liveIntervals).toHaveLength(1);

    a.invalidate();
    // The dead injection's interval went with its context — no orphan.
    expect(h.liveIntervals).toHaveLength(0);

    const b = h.inject();
    await b.instance!.startObservingFromLoad();
    expect(h.liveIntervals).toHaveLength(1);
    expect(h.liveIntervals[0]!.ms).toBe(SOFT_NAV_POLL_MS);
  });

  it('an invalidated owner leaves no listener behind even with no successor', async () => {
    const h = makeDocumentHarness();
    const a = h.inject();
    await a.instance!.startObservingFromLoad();

    a.invalidate();

    expect(h.listeners).toHaveLength(0);
    expect(h.record().listeners).toBe(0);
    expect(h.record().alive).toBe(false);
    expect(h.liveIntervals).toHaveLength(0);
    // A CLIP_TAB now reaches nobody, which is correct: the extension context is
    // gone. `sendToTabWithInjection` re-injects on the next clip gesture.
    expect(await h.dispatch({ type: 'CLIP_TAB', mode: 'auto' })).toHaveLength(0);
  });

  it('invalidation is idempotent and does not double-count listeners', async () => {
    const h = makeDocumentHarness();
    const a = h.inject();
    await a.instance!.startObservingFromLoad();

    a.invalidate();
    a.invalidate();

    expect(h.record().listeners).toBe(0);
  });
});
