// @vitest-environment happy-dom
//
// Phase 07.1 plan 02 — guided completion (D-07.1-5).
//
// THE ONE THING THIS FILE PROVES:
//   A clip on a paginating app surface never silently returns a partial
//   conversation. It either establishes completeness first, or it enters an
//   EXPLICIT pending state with a live counter that the user's own scroll
//   completes.
//
// Everything here drives the DATA layer and the CLOCK, never a real scroll.
// Measured live on chatgpt.com/c/ (2026-08-26): no programmatic scroll
// method mounts a single turn there, so a scroll-driven fixture would model
// a page that does not exist. `mountWindow()` is the user's trusted scroll
// with the part we cannot simulate removed; `tick()` is the wall clock.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  isGuidedSurface,
  stepCompleteness,
  readCompletenessSample,
  createGuidedClipController,
  INITIAL_COMPLETENESS,
  TOP_EPSILON,
  TOP_STABLE_MS,
  GUIDED_BANNER_SELECTOR,
  type CompletenessSample,
  type GuidedClipController,
} from '../guided';
import { MIN_SCROLL_RANGE, resolveScrollContainerDetailed } from '../scrollCapture';
import { createTurnAccumulator, type TurnAccumulator } from '../accumulator';
import { serializeDom } from '@/lib/dom/serializeDom';
import {
  createPaginatingFixture,
  FIXTURE_TURN_SELECTOR,
  FIXTURE_ROLE_SELECTORS,
  type PaginatingFixture,
} from './paginatingFixture';

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** Minimal chrome.i18n so the banner can render real (English) copy. */
function installI18nStub(): void {
  const messages: Record<string, string> = {
    guided_banner_collecting: 'Collected $1 turns — scroll to the top to finish',
    guided_banner_hint:
      'Share pages always clip completely — create a share link and clip that page',
    guided_banner_clip_now: 'Clip now (partial)',
    guided_banner_dismiss: 'Dismiss',
    guided_banner_finalizing: 'Finishing your clip…',
    guided_banner_saved: 'Clip saved',
    guided_banner_failed: "Couldn't save this clip",
    guided_banner_retry: 'Retry',
    guided_banner_fragmented:
      'Saved, but some turns could not be placed — the conversation may be out of order.',
    guided_banner_gap:
      'A gap was detected above — scroll back over it to collect the turns in between.',
    guided_banner_partial:
      'This clip is partial — some turns of the conversation are missing.',
    error_guided_pending:
      'Collecting the conversation — follow the banner on the page and scroll to the top.',
  };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    i18n: {
      getMessage: (key: string, subs?: string[] | string) => {
        const raw = messages[key];
        if (raw === undefined) return '';
        const list = Array.isArray(subs) ? subs : subs === undefined ? [] : [subs];
        return raw.replace(/\$(\d)/g, (_m, d: string) => list[Number(d) - 1] ?? '');
      },
    },
  };
}

/** A hand-cranked interval scheduler — the controller's only clock source. */
function createFakeScheduler() {
  let nextId = 1;
  const jobs = new Map<number, () => void>();
  return {
    schedule(fn: () => void, _ms: number): number {
      const id = nextId++;
      jobs.set(id, fn);
      return id;
    },
    unschedule(id: number): void {
      jobs.delete(id);
    },
    /** Run every live job once. */
    tick(): void {
      for (const fn of Array.from(jobs.values())) fn();
    },
    get running(): number {
      return jobs.size;
    },
  };
}

/**
 * Give the fixture container a scroll geometry. happy-dom reports 0 for every
 * layout property, so the numbers have to be planted; the predicate reads
 * exactly these three.
 */
function setGeometry(
  el: Element,
  geometry: { scrollTop: number; scrollHeight: number; clientHeight: number },
): void {
  Object.defineProperty(el, 'scrollTop', {
    value: geometry.scrollTop,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(el, 'scrollHeight', {
    value: geometry.scrollHeight,
    configurable: true,
  });
  Object.defineProperty(el, 'clientHeight', {
    value: geometry.clientHeight,
    configurable: true,
  });
  // The strict container resolver also requires a scrollable computed style.
  (el as HTMLElement).style.overflowY = 'auto';
}

function sample(over: Partial<CompletenessSample> = {}): CompletenessSample {
  return {
    now: 0,
    scrollTop: 0,
    scrollRange: 10_000,
    size: 5,
    firstKey: 'k0',
    // CR-02: the default is the MEASURED case — we found the conversation's
    // own scroller. Tests that model selector rot set this to false
    // explicitly, so no test can accidentally exercise the fail-open path.
    measured: true,
    // LIVE-04: the default is a CONNECTED precedence graph — every adjacency
    // in the order was observed. Tests that model a gap in the user's scroll
    // set this above 1 explicitly.
    componentCount: 1,
    // The default order is fully JUSTIFIED — every adjacent pair in it was
    // observed adjacent. componentCount alone does not establish that: one
    // connected component can still leave two roots whose relative order is a
    // discovery-id coin toss, which is exactly how the connectivity gate came
    // to pass on a scrambled live clip. Tests modelling that set this above 0.
    unjustifiedJunctions: 0,
    // LIVE-07: the default order is FORCED by the edges — Kahn never had a
    // choice. Tests modelling a branchy graph set this true.
    orderAmbiguous: false,
    ...over,
  };
}

function flushMutations(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Let the finalize chain settle. Dispatch is async, so every assertion about
 * it has to cross at least two microtask turns.
 */
async function flushFinalize(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

// ---------------------------------------------------------------------------
// 1. Paginating-surface predicate
// ---------------------------------------------------------------------------

describe('isGuidedSurface — which pages get the guided treatment', () => {
  it('claims chatgpt.com conversation paths, including GPT conversations', () => {
    expect(isGuidedSurface('chatgpt.com', '/c/abc-123')).toBe(true);
    // A conversation inside a custom GPT: /g/<gpt-id>/c/<conversation-id>.
    expect(isGuidedSurface('chatgpt.com', '/g/g-p-xyz/c/abc-123')).toBe(true);
  });

  it('claims claude.ai chat paths', () => {
    expect(isGuidedSurface('claude.ai', '/chat/abc-123')).toBe(true);
  });

  it('leaves SHARE pages alone — they already clip completely (D-45 sweep)', () => {
    expect(isGuidedSurface('chatgpt.com', '/share/abc-123')).toBe(false);
    expect(isGuidedSurface('claude.ai', '/share/abc-123')).toBe(false);
  });

  it('leaves gemini and every non-AI-chat host alone', () => {
    expect(isGuidedSurface('gemini.google.com', '/app/abc')).toBe(false);
    expect(isGuidedSurface('example.com', '/c/abc')).toBe(false);
  });

  it('is an EXACT host match — no suffix or prefix spoofing', () => {
    expect(isGuidedSurface('evil-chatgpt.com', '/c/abc')).toBe(false);
    expect(isGuidedSurface('chatgpt.com.attacker.example', '/c/abc')).toBe(false);
    expect(isGuidedSurface('notclaude.ai', '/chat/abc')).toBe(false);
  });

  it('normalizes case, port and trailing FQDN dot like the capture allow-list', () => {
    expect(isGuidedSurface('ChatGPT.com:443', '/c/abc')).toBe(true);
    expect(isGuidedSurface('claude.ai.', '/chat/abc')).toBe(true);
  });

  it('does not claim the chatgpt or claude landing page', () => {
    expect(isGuidedSurface('chatgpt.com', '/')).toBe(false);
    expect(isGuidedSurface('claude.ai', '/')).toBe(false);
    expect(isGuidedSurface('claude.ai', '/new')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. Completeness predicate
// ---------------------------------------------------------------------------

describe('stepCompleteness — the signal that says "the whole thread is here"', () => {
  // ── CR-02 ────────────────────────────────────────────────────────────────
  //
  // This pair replaces the single test that used to live here,
  // `"(a) an unscrollable container is complete immediately"`. That test
  // asserted `complete === true` for ANY sample whose `scrollRange` was at or
  // below MIN_SCROLL_RANGE — which pinned the fail-OPEN behaviour as correct.
  //
  // Why that was wrong: `readCompletenessSample` reports `scrollRange = 0` when
  // no container could be read, and `resolveScrollContainer` NEVER returns
  // null — its last resort is `doc.scrollingElement`/`documentElement`, whose
  // range is ≈0 on an app-shell page. So "the thread is short" and "our
  // selectors rotted and we cannot measure anything" produced the same verdict,
  // and that verdict was *proceed with a silent clip* — the exact 4-of-24
  // outcome success criterion 2 exists to forbid.
  //
  // The discriminator is `sample.measured` — whether a REAL conversation
  // scroller was found — NOT the range value on its own. Both directions are
  // pinned below so the fix cannot over-correct into a banner that never goes
  // away. DO NOT restore the old single assertion.
  it('CR-02: an UNMEASURABLE container is NOT complete — the predicate fails CLOSED', () => {
    const out = stepCompleteness(
      INITIAL_COMPLETENESS,
      // Exactly what selector rot produces: the document fallback, whose
      // scrollHeight - clientHeight is ~0 on an app shell.
      sample({ measured: false, scrollRange: 0 }),
    );
    expect(out.complete).toBe(false);
    expect(out.reason).toBeNull();
    // And it never accrues an at-top window off an unmeasurable sample, so a
    // later measurable one starts the clock honestly.
    expect(out.state).toEqual(INITIAL_COMPLETENESS);
  });

  it('CR-02: an unmeasurable sample never completes, however long it holds', () => {
    let out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ measured: false, scrollRange: 0, now: 0 }),
    );
    for (const now of [1000, TOP_STABLE_MS, TOP_STABLE_MS * 10]) {
      out = stepCompleteness(out.state, sample({ measured: false, scrollRange: 0, now }));
      expect(out.complete).toBe(false);
    }
  });

  it('(a) a MEASURED container with no scroll range IS complete — short threads still finish', () => {
    // The other half of CR-02. Failing closed must not mean "always hold": a
    // genuinely short conversation that fits without scrolling is whole, and
    // its clip must proceed on the first sample with no banner at all.
    const out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ measured: true, scrollRange: MIN_SCROLL_RANGE }),
    );
    expect(out.complete).toBe(true);
    expect(out.reason).toBe('no-scroll-range');
  });

  it('a container with real scroll range is NOT complete on the first sample', () => {
    const out = stepCompleteness(INITIAL_COMPLETENESS, sample());
    expect(out.complete).toBe(false);
    expect(out.reason).toBeNull();
  });

  it('(b) is never satisfied while the user is away from the top', () => {
    let state = INITIAL_COMPLETENESS;
    for (const now of [0, 1000, 2000, 5000, 10_000]) {
      const out = stepCompleteness(
        state,
        sample({ now, scrollTop: TOP_EPSILON + 1 }),
      );
      state = out.state;
      expect(out.complete).toBe(false);
    }
  });

  it('(b) requires the top to hold for TOP_STABLE_MS, not just be touched', () => {
    let out = stepCompleteness(INITIAL_COMPLETENESS, sample({ now: 0 }));
    expect(out.complete).toBe(false);
    out = stepCompleteness(out.state, sample({ now: TOP_STABLE_MS - 1 }));
    expect(out.complete).toBe(false);
    out = stepCompleteness(out.state, sample({ now: TOP_STABLE_MS }));
    expect(out.complete).toBe(true);
    expect(out.reason).toBe('top-stable');
  });

  it('(b) restarts the window when the accumulated count is still rising', () => {
    let out = stepCompleteness(INITIAL_COMPLETENESS, sample({ now: 0, size: 5 }));
    // Turns are still arriving at the top — the thread is NOT settled.
    out = stepCompleteness(out.state, sample({ now: 1000, size: 6 }));
    expect(out.complete).toBe(false);
    // The clock restarted at 1000, so the old deadline must not fire.
    out = stepCompleteness(out.state, sample({ now: TOP_STABLE_MS, size: 6 }));
    expect(out.complete).toBe(false);
    out = stepCompleteness(out.state, sample({ now: 1000 + TOP_STABLE_MS, size: 6 }));
    expect(out.complete).toBe(true);
  });

  it('(b) restarts the window when a turn is PREPENDED above the first entry', () => {
    let out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ now: 0, size: 8, firstKey: 'k5' }),
    );
    // Same count (an eviction traded for a prepend) but the head moved: the
    // page just handed us older history, so the top we are sitting on is not
    // the top of the conversation.
    out = stepCompleteness(
      out.state,
      sample({ now: 900, size: 8, firstKey: 'k0' }),
    );
    expect(out.complete).toBe(false);
    out = stepCompleteness(
      out.state,
      sample({ now: 900 + TOP_STABLE_MS, size: 8, firstKey: 'k0' }),
    );
    expect(out.complete).toBe(true);
  });

  it('scrolling back down mid-window cancels stability outright', () => {
    let out = stepCompleteness(INITIAL_COMPLETENESS, sample({ now: 0 }));
    out = stepCompleteness(out.state, sample({ now: 500, scrollTop: 4000 }));
    expect(out.state.atTopSince).toBeNull();
    out = stepCompleteness(out.state, sample({ now: TOP_STABLE_MS + 1 }));
    expect(out.complete).toBe(false);
  });

  // ── LIVE-04: connectivity, not scroll position, is completeness ──────────
  //
  // The 2026-08-27 live clip satisfied clause (b) exactly as designed — the
  // user was at the top, the count had settled, the head had not moved — and
  // the file it produced was scrambled, because the precedence graph was in
  // five pieces and the order BETWEEN pieces was the discovery-id tie-break.
  // See `accumulator.test.ts`, "a DISCONNECTED graph scrambles order".
  //
  // So scroll stability was only ever a PROXY. The property that decides
  // whether the order is derivable from evidence is whether a single connected
  // chain covers every turn about to be emitted, and that is checkable from
  // data the accumulator already holds.

  it('a FRAGMENTED graph is not complete, whatever the scroll range says', () => {
    // Clause (a) would fire here on its own: measured container, no range left
    // to scroll. Connectivity overrules it — an unbridged block means turns
    // exist whose position relative to the rest was never observed.
    const out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ scrollRange: MIN_SCROLL_RANGE, componentCount: 2 }),
    );
    expect(out.complete).toBe(false);
    expect(out.reason).toBeNull();
  });

  it('a FRAGMENTED graph never completes, however long the top holds', () => {
    // The live failure, pinned: at the top, count settled, head unmoved, for
    // ten stability windows. Clause (b) is satisfied throughout and the answer
    // is still "not complete", because the order cannot be justified.
    let out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ now: 0, componentCount: 5 }),
    );
    for (const now of [TOP_STABLE_MS, TOP_STABLE_MS * 2, TOP_STABLE_MS * 10]) {
      out = stepCompleteness(out.state, sample({ now, componentCount: 5 }));
      expect(out.complete).toBe(false);
    }
  });

  it('connectivity is only ever a reason to HOLD, never a reason to complete', () => {
    // Clause (0) still runs first. A perfectly connected graph on a page we
    // could not measure is still not complete — connectivity must not become a
    // second way to fail open past the CR-02 guard.
    const out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ measured: false, scrollRange: 0, componentCount: 1 }),
    );
    expect(out.complete).toBe(false);
    expect(out.state).toEqual(INITIAL_COMPLETENESS);
  });

  it('completes as soon as the user closes the gap', () => {
    // The interaction the banner exists to produce. While fragmented we hold;
    // the moment a bridging window knits the graph together, the ordinary
    // stability window runs and the clip proceeds.
    let out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ now: 0, componentCount: 3 }),
    );
    expect(out.complete).toBe(false);

    out = stepCompleteness(out.state, sample({ now: 2000, componentCount: 1 }));
    expect(out.complete).toBe(false); // the window starts now, not retroactively
    out = stepCompleteness(
      out.state,
      sample({ now: 2000 + TOP_STABLE_MS, componentCount: 1 }),
    );
    expect(out.complete).toBe(true);
    expect(out.reason).toBe('top-stable');
  });

  // ── LIVE-06: connectivity was NOT enough ────────────────────────────────
  //
  // The connectivity gate above shipped, and then failed to fire on the very
  // clip it was written for. Measured 2026-08-28: a connected graph
  // (componentCount === 1) still emitted a wrong order, because connectivity
  // asks whether the graph is in one piece while the property that matters is
  // whether it pins down a TOTAL order.
  //
  // Observe `U2 → A3` and then `U1 → A3` — what an upward scroll produces
  // whenever a later pair is seen before an earlier one. Undirected, that is
  // ONE component. But U1 and U2 are both roots, so their relative order falls
  // to the discovery-id tie-break, and U2 was discovered first.
  //
  // The live tell was a clip whose HEAD was correctly ordered (those windows
  // overlapped) while its middle was scrambled, with the gate silent throughout.

  it('LIVE-06: holds when the order has an unobserved junction, even fully connected', () => {
    const out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ componentCount: 1, unjustifiedJunctions: 1 }),
    );
    expect(out.complete).toBe(false);
    expect(out.state).toEqual(INITIAL_COMPLETENESS);
  });

  it('LIVE-06: a junction holds even at the top, settled, with the count stable', () => {
    // Exactly the shape that produced the scrambled 24-turn clip: every
    // scroll-derived clause satisfied, connectivity satisfied, order still
    // partly guessed.
    let out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ now: 0, componentCount: 1, unjustifiedJunctions: 4 }),
    );
    out = stepCompleteness(
      out.state,
      sample({ now: TOP_STABLE_MS * 2, componentCount: 1, unjustifiedJunctions: 4 }),
    );
    expect(out.complete).toBe(false);
  });

  it('LIVE-06: completes once the last junction is observed', () => {
    let out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ now: 0, unjustifiedJunctions: 2 }),
    );
    expect(out.complete).toBe(false);
    out = stepCompleteness(out.state, sample({ now: 3000, unjustifiedJunctions: 0 }));
    expect(out.complete).toBe(false); // window starts on the first justified sample
    out = stepCompleteness(
      out.state,
      sample({ now: 3000 + TOP_STABLE_MS, unjustifiedJunctions: 0 }),
    );
    expect(out.complete).toBe(true);
    expect(out.reason).toBe('top-stable');
  });

  // ── LIVE-07: the criterion that finally fits the measurement ────────────
  //
  // Instrumented on a real signed-in claude.ai thread, 2026-08-28. The sample
  // that COMPLETED a scrambled 24-turn clip reported, verbatim:
  //
  //     entries 24 · components 1 · junctions 0 · edges 32 · scrollTop 0
  //
  // Both earlier gates passed it, correctly by their own definitions. A
  // 24-turn chain needs 23 edges; the nine extra are false ADJACENCIES from an
  // evicting window mounting turns with holes. They branch the graph, so more
  // than one valid order exists — and the one Kahn walked was edge-backed at
  // every step and still wrong.

  it('LIVE-07: holds on the exact live sample that completed a scrambled clip', () => {
    const out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({
        size: 24,
        componentCount: 1, // the connectivity gate passed this
        unjustifiedJunctions: 0, // and so did the junction gate
        orderAmbiguous: true, // the edges admit more than one order
        scrollTop: 0,
        scrollRange: 24_683,
      }),
    );
    expect(out.complete).toBe(false);
  });

  it('LIVE-07: an ambiguous order holds even when settled at the top', () => {
    let out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ now: 0, orderAmbiguous: true }),
    );
    out = stepCompleteness(
      out.state,
      sample({ now: TOP_STABLE_MS * 3, orderAmbiguous: true }),
    );
    expect(out.complete).toBe(false);
  });

  it('LIVE-07: completes once the edges force a single order', () => {
    let out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ now: 0, orderAmbiguous: true }),
    );
    expect(out.complete).toBe(false);
    out = stepCompleteness(out.state, sample({ now: 5000, orderAmbiguous: false }));
    expect(out.complete).toBe(false); // stability window starts here
    out = stepCompleteness(
      out.state,
      sample({ now: 5000 + TOP_STABLE_MS, orderAmbiguous: false }),
    );
    expect(out.complete).toBe(true);
    expect(out.reason).toBe('top-stable');
  });

  // ── LIVE-05: the over-correction guard ──────────────────────────────────
  //
  // This is the SECOND time in this phase that a fail-closed fix risked
  // decaying into "always hold" (the first was CR-02, pinned above). A banner
  // that never goes away is its own bug, so both directions are pinned here.
  // DO NOT weaken these.

  it('LIVE-05: a SHORT fully-observed conversation still completes on sample 1', () => {
    const out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ scrollRange: MIN_SCROLL_RANGE, componentCount: 1 }),
    );
    expect(out.complete).toBe(true);
    expect(out.reason).toBe('no-scroll-range');
  });

  it('LIVE-05: an EMPTY accumulator does not hold the clip forever', () => {
    // A page with no turns at all reports 0 components, not 1. That is not
    // fragmentation — there is no order to get wrong — and treating "not
    // exactly 1" as fragmented would hold every non-conversation clip for
    // ever. Only MORE than one component is a missing-evidence signal.
    const out = stepCompleteness(
      INITIAL_COMPLETENESS,
      sample({ scrollRange: MIN_SCROLL_RANGE, size: 0, componentCount: 0 }),
    );
    expect(out.complete).toBe(true);
    expect(out.reason).toBe('no-scroll-range');
  });

  it('LIVE-05: a connected long thread completes on top-stable as it always did', () => {
    let out = stepCompleteness(INITIAL_COMPLETENESS, sample({ now: 0 }));
    expect(out.complete).toBe(false);
    out = stepCompleteness(out.state, sample({ now: TOP_STABLE_MS }));
    expect(out.complete).toBe(true);
    expect(out.reason).toBe('top-stable');
  });
});

describe('readCompletenessSample — carries connectivity off the accumulator', () => {
  it('reports the accumulator component count', () => {
    const fixture = createPaginatingFixture(document, {
      totalTurns: 24,
      profile: 'claude',
    });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    // Two blocks with no window that ever held a turn from both.
    fixture.mountWindow([0, 1, 2]);
    accumulator.start();
    fixture.mountWindow([10, 11, 12]);
    accumulator.scan();

    const resolution = resolveScrollContainerDetailed(
      fixture.config as unknown as Parameters<
        typeof resolveScrollContainerDetailed
      >[0],
      document,
    );
    const out = readCompletenessSample(resolution, accumulator, 0);
    expect(out.componentCount).toBe(2);
    expect(out.size).toBe(6);
  });

  it('degrades to 0 rather than throwing when the accumulator fails', () => {
    // An accumulator that throws must not take the clip down with it. 0 means
    // "no fragmentation known", so the pre-existing clauses — which already
    // fail closed on `measured` — decide alone.
    const broken = {
      size: () => {
        throw new Error('gone');
      },
      entries: () => [],
      stats: () => {
        throw new Error('gone');
      },
    } as unknown as TurnAccumulator;

    const out = readCompletenessSample(null, broken, 0);
    expect(out.componentCount).toBe(0);
    expect(out.measured).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. The controller + banner
// ---------------------------------------------------------------------------

describe('GuidedClipController — pending state, banner, finalize', () => {
  let fixture: PaginatingFixture;
  let accumulator: TurnAccumulator;
  let scheduler: ReturnType<typeof createFakeScheduler>;
  let clock: number;
  let dispatched: unknown[];
  let controller: GuidedClipController;
  /**
   * One-shot timers, hand-cranked. The success terminal state auto-dismisses
   * after SUCCESS_DISMISS_MS (DIV-07.1-09), and a real 3s wait in a unit test
   * is both slow and a source of flake.
   */
  let timeouts: Array<{ id: number; fn: () => void; ms: number }>;
  let nextTimeoutId: number;

  /** Fire every pending one-shot timer, in order. */
  function runTimeouts(): void {
    const due = timeouts;
    timeouts = [];
    for (const t of due) t.fn();
  }

  function build(
    over: Partial<Parameters<typeof createGuidedClipController>[0]> = {},
  ): GuidedClipController {
    return createGuidedClipController({
      scheduleOnce: (fn: () => void, ms: number) => {
        const id = nextTimeoutId++;
        timeouts.push({ id, fn, ms });
        return id;
      },
      cancelOnce: (id: number) => {
        timeouts = timeouts.filter((t) => t.id !== id);
      },
      config: {
        site: 'chatgpt',
        turnSelector: FIXTURE_TURN_SELECTOR,
        containerSelectors: ['.conversation-scroller'],
        roleSelectors: FIXTURE_ROLE_SELECTORS,
      },
      accumulator,
      doc: document,
      now: () => clock,
      schedule: scheduler.schedule,
      unschedule: scheduler.unschedule,
      dispatchFinalize: async (msg) => {
        dispatched.push(msg);
        return { ok: true };
      },
      ...over,
    });
  }

  beforeEach(() => {
    installI18nStub();
    scheduler = createFakeScheduler();
    clock = 0;
    dispatched = [];
    timeouts = [];
    nextTimeoutId = 1;
    fixture = createPaginatingFixture(document, { totalTurns: 24 });
    accumulator = createTurnAccumulator({
      turnSelector: FIXTURE_TURN_SELECTOR,
      containerSelectors: ['.conversation-scroller'],
      roleSelectors: FIXTURE_ROLE_SELECTORS,
    });
    accumulator.start();
    fixture.mountRange(19, 24);
    accumulator.scan();
    // A long thread with the user parked at the bottom — the exact state the
    // 2026-08-26 diagnosis measured as producing a silent 5-turn file.
    setGeometry(fixture.container, {
      scrollTop: 9000,
      scrollHeight: 10_000,
      clientHeight: 1000,
    });
  });

  it('holds the clip and shows exactly one banner when completeness is unknown', () => {
    controller = build();
    expect(controller.requestClip('auto')).toBe('pending');
    expect(controller.state()).toBe('pending');
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);
    // The counter reads the accumulator, not the DOM.
    expect(document.querySelector(GUIDED_BANNER_SELECTOR)!.textContent).toContain(
      String(accumulator.size()),
    );
  });

  it('a second clip while pending REFRESHES the banner, never stacks a second', () => {
    controller = build();
    controller.requestClip('auto');
    controller.requestClip('full-page');
    expect(controller.state()).toBe('pending');
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);
  });

  it('the counter rises as the user scrolls older turns into view', async () => {
    controller = build();
    controller.requestClip('auto');
    const before = accumulator.size();
    fixture.mountRange(12, 19);
    await flushMutations();
    expect(accumulator.size()).toBeGreaterThan(before);
    expect(document.querySelector(GUIDED_BANNER_SELECTOR)!.textContent).toContain(
      String(accumulator.size()),
    );
  });

  it('finalizes automatically once the top is observed stable', async () => {
    controller = build();
    controller.requestClip('auto');
    // The user scrolls to the top; the thread stops changing.
    setGeometry(fixture.container, {
      scrollTop: 0,
      scrollHeight: 10_000,
      clientHeight: 1000,
    });
    scheduler.tick();
    expect(controller.state()).toBe('pending');
    clock += TOP_STABLE_MS;
    scheduler.tick();
    await flushFinalize();
    expect(controller.state()).not.toBe('pending');
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({
      type: 'GUIDED_CLIP_FINALIZE',
      mode: 'auto',
    });
  });

  // ── LIVE-14: the finalize carries the destination the user ASKED for ────
  //
  // A held clip finalizes headlessly, long after the popup is gone. Resolving
  // the destination from loadLastDest at that point is a DEADLOCK on
  // paginating hosts: a held clip never records a destination (saveLastDest
  // runs only after a successful dispatch), so the user's explicit choice can
  // never become the last-used one. Measured live: vault granted, Obsidian
  // clicked, file downloaded anyway.

  it('LIVE-14: the finalize message carries the requested destination', async () => {
    controller = build();
    controller.requestClip('auto', 'obsidian');
    await controller.acceptPartial();
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toMatchObject({ mode: 'auto', dest: 'obsidian' });
  });

  it('LIVE-14: no requested destination -> no dest key (SW falls back to last-used)', async () => {
    controller = build();
    controller.requestClip('auto');
    await controller.acceptPartial();
    expect(dispatched).toHaveLength(1);
    expect(Object.keys(dispatched[0] as object)).not.toContain('dest');
  });

  it('LIVE-14: a re-request while pending refreshes the destination, not just the mode', async () => {
    // The user clicks Download, changes their mind, clicks Obsidian while the
    // banner is still up. The clip must land where the LAST click asked.
    controller = build();
    controller.requestClip('auto', 'download');
    controller.requestClip('auto', 'obsidian');
    await controller.acceptPartial();
    expect(dispatched[0]).toMatchObject({ dest: 'obsidian' });
  });

  it('LIVE-13: finalize dispatches with NO programmatic sweep', async () => {
    // The finalize sweep is deliberately GONE. On the only surfaces this
    // controller runs on, the kill chain proved programmatic scrolling mounts
    // nothing — and its self-scroll at finalize disoriented a live UAT user
    // who had just been coached to scroll to the top and hold still. The
    // options type no longer even accepts a sweep hook; this test pins that
    // the dispatch happens directly.
    controller = build();
    controller.requestClip('auto');
    await controller.acceptPartial();
    expect(dispatched).toHaveLength(1);
  });

  it("'Clip now (partial)' is an explicit escape that finalizes immediately", async () => {
    controller = build();
    controller.requestClip('full-page');
    const button = document.querySelector<HTMLElement>(
      '[data-clipper-guided-action="clip-now"]',
    );
    expect(button).not.toBeNull();
    button!.click();
    await flushFinalize();
    expect(controller.acceptedPartial()).toBe(true);
    expect(dispatched[0]).toMatchObject({
      type: 'GUIDED_CLIP_FINALIZE',
      mode: 'full-page',
    });
  });

  it('offers the share-page assist hint as the no-scroll path', () => {
    controller = build();
    controller.requestClip('auto');
    expect(document.querySelector(GUIDED_BANNER_SELECTOR)!.textContent).toContain(
      'Share pages always clip completely',
    );
  });

  it('names the GAP once one is detected, instead of the share-page hint', () => {
    // LIVE-11. "Scroll to the top" is not actionable once the user has already
    // scrolled past something: the top is where they are. What they need told
    // is that there is a hole ABOVE, and that scrolling back over it fills it.
    fixture.mountWindow([0, 1, 2]); // shares no turn with the 19..23 census
    accumulator.scan();
    expect(accumulator.stats().jumps).toBe(1);

    controller = build();
    controller.requestClip('auto');

    const text = document.querySelector(GUIDED_BANNER_SELECTOR)!.textContent ?? '';
    expect(text).toContain(String(accumulator.size())); // how many are held
    expect(text).toContain('gap');
    expect(text).not.toContain('Share pages always clip completely');
  });

  it('keeps the share-page hint while no gap has been detected', () => {
    controller = build();
    controller.requestClip('auto');
    scheduler.tick();
    const text = document.querySelector(GUIDED_BANNER_SELECTOR)!.textContent ?? '';
    expect(text).toContain('Share pages always clip completely');
    expect(text).not.toContain('gap');
  });

  it('dismiss cancels the pending clip, removes the banner and dispatches nothing', () => {
    controller = build();
    controller.requestClip('auto');
    document
      .querySelector<HTMLElement>('[data-clipper-guided-action="dismiss"]')!
      .click();
    expect(controller.state()).toBe('cancelled');
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(0);
    expect(dispatched).toHaveLength(0);
    expect(scheduler.running).toBe(0);
  });

  it('lets the SW-driven capture through while finalizing (bypass)', async () => {
    let insideFinalize: string | null = null;
    controller = build({
      dispatchFinalize: async (msg) => {
        // This is the SW round trip: runClipPipeline's CLIP_TAB lands here.
        insideFinalize = controller.requestClip('auto');
        dispatched.push(msg);
        return { ok: true };
      },
    });
    controller.requestClip('auto');
    await controller.acceptPartial();
    expect(insideFinalize).toBe('proceed');
    expect(dispatched).toHaveLength(1);
  });

  it('proceeds inline with no banner when the thread is short enough to be whole', () => {
    // CR-02, the over-correction guard. The container IS resolvable here (the
    // fixture's `.conversation-scroller` matches the config), it simply has
    // nothing to scroll. A fail-closed predicate that held THIS case would be
    // a banner that never goes away — a different bug, not a fix.
    setGeometry(fixture.container, {
      scrollTop: 0,
      scrollHeight: 1000,
      clientHeight: 1000,
    });
    controller = build();
    expect(controller.requestClip('auto')).toBe('proceed');
    expect(controller.state()).toBe('idle');
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(0);
  });

  it('CR-02: rotted selectors HOLD the clip instead of silently clipping the shell', () => {
    // The measured failure mode. Both class-name-based resolution paths miss —
    // the site renamed everything — so `resolveScrollContainer` falls through
    // to `document.documentElement`, whose scrollRange is ~0 on an app shell.
    // Pre-fix this read as "nothing to scroll → complete", `requestClip`
    // answered 'proceed', and the user got the currently-mounted window with
    // no banner and no indication anything was missing.
    controller = build({
      config: {
        site: 'chatgpt',
        turnSelector: '.rotted-turn-class',
        containerSelectors: ['.rotted-scroller-class'],
        roleSelectors: FIXTURE_ROLE_SELECTORS,
      },
    });
    expect(controller.requestClip('auto')).toBe('pending');
    expect(controller.state()).toBe('pending');
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);
  });

  it('never touches a page that is not a guided surface (guard is the caller\'s, state stays idle)', () => {
    // The controller is only constructed on a guided surface; the predicate is
    // the gate. Proven above — here we only pin that a destroyed controller is
    // inert, which is what a hard navigation leaves behind.
    controller = build();
    controller.requestClip('auto');
    controller.destroy();
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(0);
    expect(scheduler.running).toBe(0);
    expect(controller.requestClip('auto')).toBe('proceed');
  });

  it('holds again on the NEXT clip after a dismissal — partiality is never inherited', () => {
    controller = build();
    controller.requestClip('auto');
    document
      .querySelector<HTMLElement>('[data-clipper-guided-action="dismiss"]')!
      .click();
    expect(controller.requestClip('auto')).toBe('pending');
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);
  });

  it('survives a failing dispatch without stranding the page in "finalizing"', async () => {
    controller = build({
      dispatchFinalize: async () => {
        throw new Error('service worker asleep');
      },
    });
    controller.requestClip('auto');
    await controller.acceptPartial();
    expect(controller.state()).not.toBe('finalizing');
  });
});

// ---------------------------------------------------------------------------
// 3b. CR-04 — the finalize reports what actually happened
// ---------------------------------------------------------------------------
//
// THE ONE THING THIS BLOCK PROVES: a save that failed is visibly different from
// a save that succeeded.
//
// Pre-fix, `finalize()` awaited the dispatch, ignored the resolved value, and
// tore the banner down in a `finally`. `browser.runtime.sendMessage` RESOLVES
// with a failure envelope rather than rejecting, so "clip saved", "clip failed
// downstream" and "clip was never dispatched at all" produced the identical
// user-visible outcome: the banner disappeared. That is the same broken promise
// as the silent partial clip, wearing a different hat (D-07.1-5, UI-04, UI-05).
//
// Four distinct outcomes are pinned here, matching the UI-SPEC DIV-07.1-09
// contract table.

describe('CR-04 — finalize terminal states', () => {
  let fixture: PaginatingFixture;
  let accumulator: TurnAccumulator;
  let scheduler: ReturnType<typeof createFakeScheduler>;
  let dispatched: unknown[];
  let timeouts: Array<{ id: number; fn: () => void; ms: number }>;
  let nextTimeoutId: number;
  let controller: GuidedClipController;

  function runTimeouts(): void {
    const due = timeouts;
    timeouts = [];
    for (const t of due) t.fn();
  }

  function bannerText(): string {
    return document.querySelector(GUIDED_BANNER_SELECTOR)?.textContent ?? '';
  }

  function build(
    over: Partial<Parameters<typeof createGuidedClipController>[0]> = {},
  ): GuidedClipController {
    return createGuidedClipController({
      config: {
        site: 'chatgpt',
        turnSelector: FIXTURE_TURN_SELECTOR,
        containerSelectors: ['.conversation-scroller'],
        roleSelectors: FIXTURE_ROLE_SELECTORS,
      },
      accumulator,
      doc: document,
      now: () => 0,
      schedule: scheduler.schedule,
      unschedule: scheduler.unschedule,
      scheduleOnce: (fn: () => void, ms: number) => {
        const id = nextTimeoutId++;
        timeouts.push({ id, fn, ms });
        return id;
      },
      cancelOnce: (id: number) => {
        timeouts = timeouts.filter((t) => t.id !== id);
      },
      dispatchFinalize: async (msg) => {
        dispatched.push(msg);
        return { ok: true };
      },
      ...over,
    });
  }

  beforeEach(() => {
    installI18nStub();
    scheduler = createFakeScheduler();
    dispatched = [];
    timeouts = [];
    nextTimeoutId = 1;
    fixture = createPaginatingFixture(document, { totalTurns: 24 });
    accumulator = createTurnAccumulator({
      turnSelector: FIXTURE_TURN_SELECTOR,
      containerSelectors: ['.conversation-scroller'],
      roleSelectors: FIXTURE_ROLE_SELECTORS,
    });
    accumulator.start();
    fixture.mountRange(19, 24);
    accumulator.scan();
    setGeometry(fixture.container, {
      scrollTop: 9000,
      scrollHeight: 10_000,
      clientHeight: 1000,
    });
  });

  it('SUCCESS: holds a success line with the saved path, then auto-dismisses', async () => {
    controller = build({
      dispatchFinalize: async (msg) => {
        dispatched.push(msg);
        return { ok: true, savedAs: 'Clippings/my-conversation.md' };
      },
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    // The banner is STILL THERE, saying what happened.
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);
    expect(bannerText()).toContain('Clip saved');
    expect(bannerText()).toContain('Clippings/my-conversation.md');
    expect(controller.state()).toBe('done');

    // …and it retires itself, so a success does not leave litter on the page.
    runTimeouts();
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(0);
  });

  // ── LIVE-04: an accepted partial that could not be ORDERED says so ───────
  //
  // D-07.1-5 gives the user an explicit partial escape, and plan 07 made a
  // partial TURN COUNT visible. This is the same contract applied to ORDER:
  // the user may accept a clip we cannot fully order — that is their call —
  // but the file must not arrive without anyone having said so. A scrambled
  // file reads as complete, which is exactly what makes it worse than a short
  // one.

  it('FRAGMENTED PARTIAL: the success line says the order is not trustworthy', async () => {
    // Two blocks the user never bridged: no window ever held a turn from both,
    // so no edge joins them and the order between them is a guess.
    fixture.mountWindow([0, 1, 2]);
    accumulator.scan();
    expect(accumulator.stats().componentCount).toBeGreaterThan(1);

    controller = build({
      dispatchFinalize: async (msg) => {
        dispatched.push(msg);
        return { ok: true, savedAs: 'Clippings/my-conversation.md' };
      },
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    expect(bannerText()).toContain('Clip saved');
    expect(bannerText()).toContain('Clippings/my-conversation.md');
    // The honest part: the receipt qualifies the success.
    expect(bannerText()).toContain('may be out of order');
  });

  it('CONNECTED PARTIAL: no fragmentation warning is invented', async () => {
    // A partial can be short WITHOUT being unorderable — the user simply
    // stopped scrolling. Saying "may be out of order" here would be a false
    // alarm, and a warning that always fires is a warning nobody reads.
    expect(accumulator.stats().componentCount).toBe(1);

    controller = build({
      dispatchFinalize: async (msg) => {
        dispatched.push(msg);
        return { ok: true, savedAs: 'Clippings/my-conversation.md' };
      },
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    expect(bannerText()).toContain('Clip saved');
    expect(bannerText()).not.toContain('may be out of order');
    // The share-page hint still goes on success, exactly as before.
    expect(bannerText()).not.toContain('Share pages always clip completely');
  });

  // ── LIVE-11: a SHORT partial is declared too ─────────────────────────────
  //
  // `guided_banner_fragmented` only ever fired when the GRAPH was fragmented.
  // A partial by TURN COUNT — cleanly ordered, missing most of the thread —
  // said nothing at all, in the banner or in the file. That is the original
  // silent-partial bug in a narrower form, and it is what the live fast scroll
  // produced on 2026-08-28: five turns of twenty-four, saved without a word.

  it('SHORT PARTIAL: a cleanly ordered partial still says it is partial', async () => {
    // One component, no seams, no jump — and five turns of a 24-turn thread.
    expect(accumulator.stats().componentCount).toBe(1);
    expect(accumulator.stats().jumps).toBe(0);

    controller = build({
      dispatchFinalize: async (msg) => {
        dispatched.push(msg);
        return { ok: true, savedAs: 'Clippings/my-conversation.md' };
      },
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    expect(bannerText()).toContain('Clip saved');
    expect(bannerText()).toContain('This clip is partial');
    // Not a fragmentation claim — that would be a different, false statement.
    expect(bannerText()).not.toContain('may be out of order');
  });

  it('SHORT PARTIAL: the saved FILE carries the declaration too', async () => {
    controller = build();
    controller.requestClip('auto');
    await controller.acceptPartial();

    // The clip serializes the live DOM with the recovered turns in it, so the
    // declaration has to travel the same way the turns do.
    accumulator.reinsert(document);
    expect(serializeDom('auto')).toContain('This clip is partial');

    // ...and it is OUR node, so it leaves with the rest of them (WR-03).
    accumulator.removeReinserted(document);
    expect(serializeDom('auto')).not.toContain('This clip is partial');
  });

  it('a clip that became COMPLETE before the click is not declared partial', async () => {
    controller = build({
      dispatchFinalize: async (msg) => {
        dispatched.push(msg);
        return { ok: true, savedAs: 'Clippings/my-conversation.md' };
      },
    });
    controller.requestClip('auto');
    // The whole thread mounts and the scroller runs out of range while the
    // banner is up. Declaring THIS partial would be a false alarm, and a
    // warning that always fires is a warning nobody reads.
    fixture.mountRange(0, 24);
    accumulator.scan();
    setGeometry(fixture.container, {
      scrollTop: 0,
      scrollHeight: 1000,
      clientHeight: 1000,
    });
    await controller.acceptPartial();

    expect(bannerText()).toContain('Clip saved');
    expect(bannerText()).not.toContain('This clip is partial');

    accumulator.reinsert(document);
    expect(serializeDom('auto')).not.toContain('This clip is partial');
    accumulator.removeReinserted(document);
  });

  it('the declaration does not leak into the NEXT clip', async () => {
    controller = build();
    controller.requestClip('auto');
    await controller.acceptPartial();

    // A fresh clip starts over — "explicit" must not decay into "explicit
    // once, then stamped on every later file on this page".
    controller.requestClip('auto');
    accumulator.reinsert(document);
    expect(serializeDom('auto')).not.toContain('This clip is partial');
    accumulator.removeReinserted(document);
  });

  it('FRAGMENTED PARTIAL: a FAILED clip reports the failure, not the order', async () => {
    // Nothing was saved, so there is no file to qualify. The failure line and
    // its retry control are the whole message.
    fixture.mountWindow([0, 1, 2]);
    accumulator.scan();

    controller = build({
      dispatchFinalize: async (msg) => {
        dispatched.push(msg);
        return { ok: false, error: { message: 'no destination configured' } };
      },
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    expect(bannerText()).toContain("Couldn't save this clip");
    expect(bannerText()).not.toContain('may be out of order');
  });

  it('a fresh clip does not inherit the previous clip fragmentation', async () => {
    // Same rule as `acceptedPartial`: "explicit" must not decay into
    // "explicit once, then stuck on forever".
    fixture.mountWindow([0, 1, 2]);
    accumulator.scan();
    controller = build();
    controller.requestClip('auto');
    await controller.acceptPartial();
    expect(bannerText()).toContain('may be out of order');

    // The gap closes, and the next clip is taken on a connected graph.
    fixture.mountWindow([2, 3, 4, 5, 19]);
    accumulator.scan();
    expect(accumulator.stats().componentCount).toBe(1);

    expect(controller.requestClip('auto')).toBe('pending');
    await controller.acceptPartial();
    // A real second receipt, not an absent banner passing by default.
    expect(bannerText()).toContain('Clip saved');
    expect(bannerText()).not.toContain('may be out of order');
  });

  it('FAILURE ENVELOPE: a resolved {ok:false} is a failure, not a silent teardown', async () => {
    // The subtlety the pre-fix code missed: sendMessage RESOLVES here. Nothing
    // throws, so a `try/catch` around the dispatch sees a clean success.
    controller = build({
      dispatchFinalize: async (msg) => {
        dispatched.push(msg);
        return {
          ok: false,
          error: { code: 'GUIDED_FINALIZE_FAILED', message: 'capture' },
        };
      },
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);
    expect(bannerText()).toContain("Couldn't save this clip");
    expect(bannerText()).toContain('capture');
    // Manual dismiss only — a failure the user never saw is a silent failure.
    runTimeouts();
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);
    // …and a retry control is offered.
    expect(
      document.querySelector('[data-clipper-guided-action="retry"]'),
    ).not.toBeNull();
  });

  // ── quick-260906-g46 defect 1 ────────────────────────────────────────────
  // The share-page hint is advice about a clip that has NOT happened yet:
  // "create a share link and clip that page". Left on the failure state it
  // sat directly under three different failure headlines during live UAT on
  // 2026-09-06 — a renamed vault folder, a lapsed grant — on ordinary
  // chatgpt.com/c/ and gemini.google.com/app/ URLs that were not share links
  // at all. It was answering a question nobody asked, next to the answer to
  // the one they did. The failure detail is the only second line that belongs
  // here; if a failure ever IS share-specific, that belongs in the detail
  // string the SW produces, because the banner cannot know why a save failed.
  it('FAILURE DROPS THE CAPTURE HINT: the second line is the failure, not stale advice', async () => {
    controller = build({
      dispatchFinalize: async () => ({
        ok: false,
        error: { code: 'GUIDED_FINALIZE_FAILED', message: 'disk on fire' },
      }),
    });
    controller.requestClip('auto');
    // While pending the hint is correct and must still be there — otherwise
    // this test would pass against a banner that never showed it.
    expect(bannerText()).toContain('Share pages always clip completely');

    await controller.acceptPartial();

    expect(bannerText()).toContain("Couldn't save this clip");
    expect(bannerText()).toContain('disk on fire');
    expect(bannerText()).not.toContain('Share pages always clip completely');
    // The gap variant of the same line is advice too, and goes for the same
    // reason: `setCount` may have swapped it in before the clip failed.
    expect(bannerText()).not.toContain('A gap was detected above');
  });

  it('SENDMESSAGE REJECTION: an asleep SW reports the same failure line', async () => {
    controller = build({
      dispatchFinalize: async () => {
        throw new Error('Could not establish connection.');
      },
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);
    expect(bannerText()).toContain("Couldn't save this clip");
    // Never left in 'finalizing' — that state permanently bypasses the guard.
    expect(controller.state()).not.toBe('finalizing');
    runTimeouts();
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);
  });

  // The 'SWEEP REJECTION still dispatches' test is gone WITH the sweep
  // (LIVE-13): a failure mode that can no longer occur pins nothing. The other
  // three CR-04 outcomes (resolved failure envelope, sendMessage rejection,
  // success) remain pinned above.

  it('RETRY re-dispatches the finalize message only', async () => {
    let attempt = 0;
    controller = build({
      dispatchFinalize: async (msg) => {
        attempt += 1;
        dispatched.push(msg);
        return attempt === 1 ? { ok: false, error: { message: 'boom' } } : { ok: true };
      },
    });
    controller.requestClip('auto');
    await controller.acceptPartial();
    expect(bannerText()).toContain("Couldn't save this clip");

    document
      .querySelector<HTMLElement>('[data-clipper-guided-action="retry"]')!
      .click();
    await flushFinalize();

    expect(dispatched).toHaveLength(2);
    expect(bannerText()).toContain('Clip saved');
  });

  // ── vault-regrant-false-aichat ──────────────────────────────────────────
  // When the vault grant has lapsed by the time the headless finalize runs,
  // the clip is preserved as a download and the envelope carries its OWN
  // headline. Two things have to be true at once on that banner, and the
  // ordinary failure state only gets one of them right:
  //   - it must NOT say "Couldn't save this clip", because a file now exists;
  //   - it must still be the FAILURE state, because the vault copy does not
  //     exist yet.
  it('DEGRADED SAVE: shows the envelope headline instead of the failure line', async () => {
    controller = build({
      dispatchFinalize: async () => ({
        ok: false,
        error: {
          headline: 'Saved to Downloads, not your vault',
          message:
            'Vault access was not available, so the clip went to Downloads. ' +
            'Open Clipper and click "Put the last clip in your vault".',
          retryable: false,
        },
      }),
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    // The false claim is gone…
    expect(bannerText()).not.toContain("Couldn't save this clip");
    // …replaced by what actually happened, plus the recovery.
    expect(bannerText()).toContain('Saved to Downloads, not your vault');
    expect(bannerText()).toContain('Open Clipper');
    // quick-260906-g46: this is one of the three live screenshots — the
    // share-page hint sat directly under this headline on a non-share URL.
    expect(bannerText()).not.toContain('Share pages always clip completely');
    // Still terminal-failure semantics: never auto-dismissed.
    runTimeouts();
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);
  });

  // ── quick-260906-gej ────────────────────────────────────────────────────
  // Retry is WITHDRAWN for this outcome, and only this one.
  //
  // It used to be the recovery, back when the popup's vault button was
  // believed to be a re-grant button. It is not — it runs a whole new pipeline
  // on the current tab — and live UAT on 2026-09-06 produced a failure toast
  // and a SECOND downloaded file when the owner followed that instruction
  // exactly. The recovery moved into the popup (useVaultRescue.ts), and Retry
  // now has no world in which it helps:
  //   - grant still dormant → the degrade fires again → another download;
  //   - clip already rescued → the re-run writes the note a second time,
  //     uniquified to `…-2.md` by the vault writer (D-09).
  it('DEGRADED SAVE: withdraws Retry, because a re-run can only duplicate', async () => {
    controller = build({
      dispatchFinalize: async () => ({
        ok: false,
        error: {
          headline: 'Saved to Downloads, not your vault',
          message: 'Vault access was not available, so the clip went to Downloads.',
          retryable: false,
        },
      }),
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    expect(
      document.querySelector('[data-clipper-guided-action="retry"]'),
    ).toBeNull();
    // Dismiss survives. A terminal banner the user cannot clear is its own
    // defect, and this one never auto-dismisses.
    const dismiss = document.querySelector<HTMLElement>(
      '[data-clipper-guided-action="dismiss"]',
    );
    expect(dismiss).not.toBeNull();
    dismiss!.click();
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(0);
  });

  it('keeps Retry for a failure that merely FORGOT to mention retryability', async () => {
    // Absence means retryable, not "unknown". A malformed or older envelope
    // must not silently lose the recovery for every other failure.
    controller = build({
      dispatchFinalize: async () => ({
        ok: false,
        error: { message: 'No space left on device' },
      }),
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    expect(
      document.querySelector('[data-clipper-guided-action="retry"]'),
    ).not.toBeNull();
  });

  it('an ordinary failure still uses the ordinary failure line', async () => {
    // The headline override must be scoped to the envelope that sends one. A
    // real failure with no file behind it keeps saying so.
    controller = build({
      dispatchFinalize: async () => ({
        ok: false,
        error: { message: 'No space left on device' },
      }),
    });
    controller.requestClip('auto');
    await controller.acceptPartial();

    expect(bannerText()).toContain("Couldn't save this clip");
    expect(bannerText()).toContain('No space left on device');
  });

  it('a terminal banner can always be dismissed by hand', async () => {
    controller = build({
      dispatchFinalize: async () => ({ ok: false, error: { message: 'boom' } }),
    });
    controller.requestClip('auto');
    await controller.acceptPartial();
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(1);

    document
      .querySelector<HTMLElement>('[data-clipper-guided-action="dismiss"]')!
      .click();
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(0);
  });

  it('destroy() clears a pending auto-dismiss timer', async () => {
    controller = build();
    controller.requestClip('auto');
    await controller.acceptPartial();
    expect(timeouts).toHaveLength(1);
    controller.destroy();
    expect(timeouts).toHaveLength(0);
    expect(document.querySelectorAll(GUIDED_BANNER_SELECTOR)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// 3c. CR-04, the service-worker half (source-level, same rationale as §5)
// ---------------------------------------------------------------------------
//
// The SW cannot be imported into vitest — it reaches for `browser.*` at module
// scope — so its half of the contract is pinned the way this suite already pins
// the content-script wiring: by reading the source. The e2e spec exercises the
// live round trip.

describe('service-worker wiring (CR-04)', () => {
  const read = (path: string): string => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { readFileSync } = require('node:fs') as typeof import('node:fs');
    const { resolve } = require('node:path') as typeof import('node:path');
    return readFileSync(resolve(process.cwd(), path), 'utf8');
  };
  const pipeline = read('entrypoints/background/contextMenus.ts');
  const sw = read('entrypoints/background/index.ts');

  it('runClipPipeline reports an outcome instead of returning void', () => {
    expect(pipeline).toMatch(/Promise<ClipPipelineOutcome>/);
    // Each of the three failure stages is REPORTED, not early-returned blind.
    expect(pipeline).toMatch(/stage: 'capture'/);
    expect(pipeline).toMatch(/stage: 'process'/);
    expect(pipeline).toMatch(/stage: 'save'/);
  });

  it('GUIDED_CLIP_FINALIZE answers with the outcome, never an unconditional ok:true', () => {
    const handler = sw.slice(sw.indexOf('const guidedFinalize ='));
    const body = handler.slice(0, handler.indexOf('// CLIP_REQUEST'));
    expect(body).toMatch(/runClipPipeline\(/);
    // The pre-fix defect, stated as an assertion: the response must be derived
    // from the pipeline outcome and must be able to carry a failure.
    expect(body).toMatch(/GUIDED_FINALIZE_FAILED/);
    expect(body).toMatch(/outcome\.ok/);
  });
});

// ---------------------------------------------------------------------------
// 4. The banner must never reach the clip
// ---------------------------------------------------------------------------

describe('the banner is extension UI, not page content', () => {
  beforeEach(() => {
    installI18nStub();
  });

  it('carries data-clipper-ui, so serializeDom strips it from EVERY mode', () => {
    const fixture = createPaginatingFixture(document, { totalTurns: 6 });
    fixture.mountRange(0, 6);
    const accumulator = createTurnAccumulator({
      turnSelector: FIXTURE_TURN_SELECTOR,
      containerSelectors: ['.conversation-scroller'],
      roleSelectors: FIXTURE_ROLE_SELECTORS,
    });
    accumulator.start();
    accumulator.scan();
    setGeometry(fixture.container, {
      scrollTop: 5000,
      scrollHeight: 10_000,
      clientHeight: 1000,
    });
    const scheduler = createFakeScheduler();
    const controller = createGuidedClipController({
      config: {
        site: 'chatgpt',
        turnSelector: FIXTURE_TURN_SELECTOR,
        containerSelectors: ['.conversation-scroller'],
        roleSelectors: FIXTURE_ROLE_SELECTORS,
      },
      accumulator,
      doc: document,
      now: () => 0,
      schedule: scheduler.schedule,
      unschedule: scheduler.unschedule,
      dispatchFinalize: async () => ({ ok: true }),
    });
    controller.requestClip('auto');

    // The banner IS in the live DOM…
    expect(document.querySelector(GUIDED_BANNER_SELECTOR)).not.toBeNull();
    // …and in NEITHER serialized capture mode. 'auto' is the default mode, so
    // a strip that only covered 'full-page' would leak the banner into
    // essentially every clip.
    expect(serializeDom('auto')).not.toContain('guided-banner');
    expect(serializeDom('full-page')).not.toContain('guided-banner');
    // …and the live document is untouched by serializing.
    expect(document.querySelector(GUIDED_BANNER_SELECTOR)).not.toBeNull();
    controller.destroy();
  });
});

// ---------------------------------------------------------------------------
// 5. Content-script wiring (source-level, same rationale as capture.test.ts)
// ---------------------------------------------------------------------------

describe('content-script wiring (entrypoints/content.ts)', () => {
  const source = (() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { readFileSync } = require('node:fs') as typeof import('node:fs');
    const { resolve } = require('node:path') as typeof import('node:path');
    return readFileSync(resolve(process.cwd(), 'entrypoints/content.ts'), 'utf8');
  })();

  it('gates the clip on the guided controller BEFORE the D-45 sweep', () => {
    const gateAt = source.indexOf('requestClip(');
    const sweepAt = source.indexOf('await runCaptureHelper(');
    expect(gateAt).toBeGreaterThan(-1);
    expect(sweepAt).toBeGreaterThan(-1);
    expect(gateAt).toBeLessThan(sweepAt);
  });

  it('responds with the GUIDED_PENDING envelope instead of a partial clip', () => {
    // The code travels as the shared constant, not a re-typed literal, so a
    // rename cannot silently desync the CS from the popup's branch.
    expect(source).toMatch(/GUIDED_PENDING_CODE/);
    const pendingAt = source.indexOf('code: GUIDED_PENDING_CODE');
    const serializeAt = source.indexOf('await captureForClip(');
    expect(pendingAt).toBeGreaterThan(-1);
    // The held clip answers BEFORE anything is serialized — that is what makes
    // "no silent partial file" structural rather than a matter of care.
    expect(pendingAt).toBeLessThan(serializeAt);
  });

  it('keeps the guided gate OUT of the selection path', () => {
    const selectionBranch = source.slice(
      source.indexOf("msg?.type === 'GET_SELECTION'"),
    );
    expect(selectionBranch).not.toMatch(/requestClip\(|GUIDED_PENDING_CODE/);
  });
});

// Keep vi imported-and-used so the lint gate does not strip the import that
// future spies will need.
void vi;
