// @vitest-environment happy-dom
//
// Unit tests for the D-45 scroll-capture helpers (plan 07-05).
//
// happy-dom, not the default `node` environment: the engine is pure DOM work
// (querySelectorAll, scrollTop, .click()), and happy-dom lets us build a
// SYNTHETIC VIRTUALIZED CONTAINER that behaves the way a chat SPA does —
// turns mount only once their scroll offset comes into view.
//
// What is locked in here:
//   1. The loop actually de-virtualizes: a 40-turn conversation with 5 turns
//      initially mounted ends with all 40 in the DOM.
//   2. The loop ALWAYS terminates. Three independent guard rails are proven
//      against a hostile page that never stabilizes: the iteration cap, the
//      HARD_ITERATION_CEILING clamp, and the wall-clock deadline (T-07-05-01).
//   3. Dispatch is an exact-match allow-list — Gemini included, look-alike
//      hosts excluded, non-AI-chat pages untouched (T-07-05-02).
//
// The clock and sleeping are injected, so the timeout paths run instantly and
// deterministically instead of actually waiting.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  runScrollCapture,
  clickExpandControls,
  resolveScrollContainer,
  HARD_ITERATION_CEILING,
  type CaptureEnv,
  type ScrollCaptureConfig,
} from '../scrollCapture';
import { CHATGPT_CAPTURE_CONFIG } from '../chatgpt';
import { CLAUDE_CAPTURE_CONFIG } from '../claude';
import { GEMINI_CAPTURE_CONFIG } from '../gemini';
import {
  runCaptureHelper,
  resolveCaptureSite,
  normalizeHost,
  AI_CHAT_CAPTURE_HOSTS,
} from '../index';

// ---------------------------------------------------------------------------
// Injected environment: a fake clock, so `timeoutMs` is reached in zero real
// time and the tests never depend on wall-clock scheduling.
// ---------------------------------------------------------------------------

function makeEnv(msPerSleep = 10): CaptureEnv & { clock: () => number } {
  let clock = 0;
  return {
    doc: document,
    now: () => clock,
    sleep: async (_ms: number) => {
      clock += msPerSleep;
    },
    clock: () => clock,
  };
}

// ---------------------------------------------------------------------------
// Synthetic virtualized conversation.
//
// Models the real thing: the page opens scrolled to the BOTTOM with only the
// last few turns mounted (that is precisely the truncation bug — a one-shot
// extraction sees the tail and nothing else). Turns mount as their offset
// enters the scroll window and, like all three real sites today, stay mounted.
// `windowing: true` switches to an unmounting virtualizer for the honesty test.
// ---------------------------------------------------------------------------

interface VirtualPageOptions {
  totalTurns: number;
  initiallyMounted?: number;
  turnHeight?: number;
  viewport?: number;
  /** true = unmount turns that leave the window (a true windowing virtualizer) */
  windowing?: boolean;
  /** appends a brand-new turn on every scroll — never stabilizes */
  growsForever?: boolean;
  /** how each turn element is built (site-specific hooks) */
  makeTurn?: (index: number) => Element;
  /** how the scroll container is built and attached */
  makeContainer?: () => Element;
}

interface VirtualPage {
  container: Element;
  scrollPositions: number[];
  mountedCount: () => number;
}

function defaultTurn(index: number): Element {
  const el = document.createElement('article');
  el.setAttribute('data-testid', `conversation-turn-${index}`);
  el.textContent = `turn ${index}`;
  return el;
}

function defaultContainer(): Element {
  const main = document.createElement('main');
  const scroller = document.createElement('div');
  scroller.className = 'overflow-y-auto';
  main.appendChild(scroller);
  document.body.appendChild(main);
  return scroller;
}

function makeVirtualPage(options: VirtualPageOptions): VirtualPage {
  const {
    totalTurns,
    initiallyMounted = 5,
    turnHeight = 100,
    viewport = 500,
    windowing = false,
    growsForever = false,
    makeTurn = defaultTurn,
    makeContainer = defaultContainer,
  } = options;

  document.body.innerHTML = '';
  const container = makeContainer();

  let extraTurns = 0;
  const totalHeight = () => (totalTurns + extraTurns) * turnHeight;
  const mounted = new Set<number>();
  const scrollPositions: number[] = [];
  let scrollTop = 0;

  // Open at the bottom with only the newest turns mounted — the real failure.
  for (let i = totalTurns - initiallyMounted; i < totalTurns; i += 1) {
    if (i >= 0) mounted.add(i);
  }

  const render = () => {
    container.innerHTML = '';
    for (const index of Array.from(mounted).sort((a, b) => a - b)) {
      container.appendChild(makeTurn(index));
    }
  };

  const reveal = () => {
    const first = Math.floor(scrollTop / turnHeight);
    const last = Math.ceil((scrollTop + viewport) / turnHeight);
    if (windowing) mounted.clear();
    for (let i = first; i <= last && i < totalTurns + extraTurns; i += 1) {
      if (i >= 0) mounted.add(i);
    }
    if (growsForever) {
      mounted.add(totalTurns + extraTurns);
      extraTurns += 1;
    }
    render();
  };

  Object.defineProperty(container, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      const max = Math.max(0, totalHeight() - viewport);
      scrollTop = Math.max(0, Math.min(Number(value) || 0, max));
      scrollPositions.push(scrollTop);
      reveal();
    },
  });
  Object.defineProperty(container, 'clientHeight', {
    configurable: true,
    get: () => viewport,
  });
  Object.defineProperty(container, 'scrollHeight', {
    configurable: true,
    get: () => totalHeight(),
  });

  render();
  return {
    container,
    scrollPositions,
    mountedCount: () => mounted.size,
  };
}

/**
 * The scope handed to `clickExpandControls` by the click-DISCIPLINE suite.
 *
 * Those tests probe budget, de-duplication and label rules with bare buttons
 * dropped straight into `<body>`, so they declare the whole body in scope on
 * purpose — otherwise every one of them would pass for the wrong reason
 * (refused by containment) and stop testing what it names. Containment has its
 * own suite below (T-07.1-30) and the two are kept apart so neither guard can
 * hide a regression in the other.
 */
function wholeBody(): { container: Element; measured: boolean } {
  return { container: document.body, measured: true };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

// ---------------------------------------------------------------------------
// 1. De-virtualization — the reason this plan exists
// ---------------------------------------------------------------------------

describe('runScrollCapture — de-virtualizes the conversation', () => {
  it('forces every virtualized turn into the DOM and terminates cleanly', async () => {
    const page = makeVirtualPage({ totalTurns: 40, initiallyMounted: 5 });
    const env = makeEnv();

    const before = document.querySelectorAll(
      CHATGPT_CAPTURE_CONFIG.turnSelector,
    ).length;
    expect(before).toBe(5); // the truncation bug, reproduced

    const outcome = await runScrollCapture(CHATGPT_CAPTURE_CONFIG, env);

    // Every turn is now in the DOM — this is the D-43 "every turn present" bar.
    expect(document.querySelectorAll(CHATGPT_CAPTURE_CONFIG.turnSelector)).toHaveLength(
      40,
    );
    expect(outcome.turnsBefore).toBe(5);
    expect(outcome.turnsAfter).toBe(40);
    expect(outcome.retainedAllTurns).toBe(true);
    expect(page.mountedCount()).toBe(40);

    // ...and it TERMINATED on its own, well inside the caps.
    expect(outcome.stopReason).toBe('stable');
    expect(outcome.timedOut).toBe(false);
    expect(outcome.iterations).toBeLessThan(CHATGPT_CAPTURE_CONFIG.maxIterations);
  });

  it('scrolls to the TOP first, then walks downward', async () => {
    const page = makeVirtualPage({ totalTurns: 30, initiallyMounted: 3 });
    await runScrollCapture(CHATGPT_CAPTURE_CONFIG, makeEnv());

    // Oldest turns only mount when the top of the thread comes into view.
    expect(page.scrollPositions[0]).toBe(0);
    const descending = page.scrollPositions.slice(1);
    for (let i = 1; i < descending.length; i += 1) {
      expect(descending[i]!).toBeGreaterThanOrEqual(descending[i - 1]!);
    }
  });

  it('is a no-op on a page with no conversation turns', async () => {
    document.body.innerHTML = '<main><p>an ordinary article</p></main>';
    const outcome = await runScrollCapture(CHATGPT_CAPTURE_CONFIG, makeEnv());

    expect(outcome.stopReason).toBe('no-turns');
    expect(outcome.iterations).toBe(0);
    expect(outcome.expandClicks).toBe(0);
  });

  it('reports retainedAllTurns:false when the page UNMOUNTS turns (true windowing)', async () => {
    makeVirtualPage({ totalTurns: 40, initiallyMounted: 5, windowing: true });
    const outcome = await runScrollCapture(CHATGPT_CAPTURE_CONFIG, makeEnv());

    // The page itself never held every turn at once — that fact is reported
    // whatever the accumulator manages to recover.
    expect(outcome.peakTurns).toBeGreaterThan(outcome.peakMountedTurns);
    expect(outcome.retainedAllTurns).toBe(false);
  });

  // chatgpt.com windows for real — measured 2026-08-22 on a logged-in 24-turn
  // conversation: 5 turns mounted at load, 15 at the peak of a full sweep, but
  // 24 DISTINCT turns seen across it. Every turn IS reachable; it is just never
  // all present in one DOM snapshot, which is the only thing extraction reads.
  // Accumulation is what turns "seen at some point" into "in the final DOM".
  it('ACCUMULATES every turn a windowing page reveals, so extraction sees all of them', async () => {
    makeVirtualPage({ totalTurns: 40, initiallyMounted: 5, windowing: true });
    const outcome = await runScrollCapture(CHATGPT_CAPTURE_CONFIG, makeEnv());

    // The whole point: the final DOM carries all 40 even though the page never
    // mounted more than a windowful.
    expect(outcome.turnsAfter).toBe(40);
    expect(document.querySelectorAll(CHATGPT_CAPTURE_CONFIG.turnSelector)).toHaveLength(40);
  });

  it('keeps accumulated turns in conversation order, without duplicating any', async () => {
    makeVirtualPage({ totalTurns: 24, initiallyMounted: 5, windowing: true });
    await runScrollCapture(CHATGPT_CAPTURE_CONFIG, makeEnv());

    const ids = Array.from(
      document.querySelectorAll(CHATGPT_CAPTURE_CONFIG.turnSelector),
    ).map((el) => el.getAttribute('data-testid'));

    expect(new Set(ids).size).toBe(ids.length); // no duplicates
    const order = ids.map((id) => Number(String(id).replace('conversation-turn-', '')));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  // Phase 07.1 — the turn key migrated from `data-testid` to a content hash,
  // because app-page testid numbering is window-relative (measured 2026-08-26).
  // A content hash gives two IDENTICAL turns the same key by design, so without
  // the occurrence-index suffix the second one would land on the first one's
  // clones-map slot and be dropped — silently, on the benchmarked 24/24 share
  // path, which windows for real (5 mounted at load, 24 distinct across a
  // sweep). This is that regression, pinned.
  it('keeps BOTH of two identical turns across a windowing sweep', async () => {
    const duplicates = new Set([10, 12]); // same role, byte-identical text
    makeVirtualPage({
      totalTurns: 24,
      initiallyMounted: 5,
      windowing: true,
      makeTurn: (index) => {
        const el = document.createElement('article');
        el.setAttribute('data-testid', `conversation-turn-${index}`);
        el.textContent = duplicates.has(index) ? 'yes' : `turn ${index}`;
        return el;
      },
    });

    const outcome = await runScrollCapture(CHATGPT_CAPTURE_CONFIG, makeEnv());

    expect(outcome.turnsAfter).toBe(24);

    const texts = Array.from(
      document.querySelectorAll(CHATGPT_CAPTURE_CONFIG.turnSelector),
    ).map((el) => (el.textContent ?? '').trim());

    expect(texts.filter((text) => text === 'yes')).toHaveLength(2);
    expect(texts).toEqual(
      Array.from({ length: 24 }, (_, index) =>
        duplicates.has(index) ? 'yes' : `turn ${index}`,
      ),
    );
  });

  it('does not accumulate on a page that retains its turns', async () => {
    // A retaining page needs no help; cloning into it would double every turn.
    makeVirtualPage({ totalTurns: 40, initiallyMounted: 5, windowing: false });
    const outcome = await runScrollCapture(CHATGPT_CAPTURE_CONFIG, makeEnv());

    expect(outcome.turnsAfter).toBe(40);
    expect(outcome.retainedAllTurns).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 1b. Container resolution — the element that actually scrolls
// ---------------------------------------------------------------------------

describe('resolveScrollContainer — must find the element that really scrolls', () => {
  // Measured on chatgpt.com 2026-08-22. The ancestor chain above a turn was:
  //   div.flex min-h-0 grow   sh 28992  ch 28929  range    63  overflow visible
  //   MAIN                    sh 29005  ch  1266  range 27739  overflow VISIBLE
  //   div.@w-sm/main…         sh 29057  ch  1318  range 27739  overflow auto
  // `scrollHeight > clientHeight + 2` is true for the first two. Neither
  // scrolls: assigning scrollTop to an `overflow: visible` element does
  // nothing, which is why capture was a silent no-op on ChatGPT.
  it('skips an overflowing but NON-scrollable ancestor and finds the real scroller', () => {
    document.body.innerHTML = '';
    const outer = document.createElement('div'); // the real scroller
    outer.style.overflowY = 'auto';
    const mainEl = document.createElement('main'); // overflows, does not scroll
    mainEl.style.overflowY = 'visible';
    const wrapper = document.createElement('div'); // 63px of slack, not a scroller
    wrapper.style.overflowY = 'visible';
    const turn = document.createElement('article');
    turn.setAttribute('data-testid', 'conversation-turn-0');

    wrapper.appendChild(turn);
    mainEl.appendChild(wrapper);
    outer.appendChild(mainEl);
    document.body.appendChild(outer);

    const geom = (el: Element, sh: number, ch: number) => {
      Object.defineProperty(el, 'scrollHeight', { configurable: true, get: () => sh });
      Object.defineProperty(el, 'clientHeight', { configurable: true, get: () => ch });
    };
    geom(wrapper, 28992, 28929);
    geom(mainEl, 29005, 1266);
    geom(outer, 29057, 1318);

    expect(resolveScrollContainer(CHATGPT_CAPTURE_CONFIG, document)).toBe(outer);
  });
});

// ---------------------------------------------------------------------------
// 2. Boundedness (T-07-05-01) — the loop must ALWAYS terminate
// ---------------------------------------------------------------------------

describe('runScrollCapture — bounded loop (T-07-05-01)', () => {
  it('stops at maxIterations on a page that never stabilizes', async () => {
    makeVirtualPage({ totalTurns: 20, initiallyMounted: 2, growsForever: true });
    const config: ScrollCaptureConfig = {
      ...CHATGPT_CAPTURE_CONFIG,
      maxIterations: 12,
      timeoutMs: 10_000_000, // deliberately unreachable — isolate the cap
    };

    const outcome = await runScrollCapture(config, makeEnv(1));

    expect(outcome.stopReason).toBe('max-iterations');
    expect(outcome.iterations).toBe(12);
    expect(outcome.timedOut).toBe(false);
  });

  it('clamps a runaway config to HARD_ITERATION_CEILING', async () => {
    makeVirtualPage({ totalTurns: 20, initiallyMounted: 2, growsForever: true });
    const config: ScrollCaptureConfig = {
      ...CHATGPT_CAPTURE_CONFIG,
      maxIterations: 10_000,
      timeoutMs: 10_000_000,
    };

    const outcome = await runScrollCapture(config, makeEnv(1));

    expect(outcome.iterations).toBe(HARD_ITERATION_CEILING);
    expect(outcome.stopReason).toBe('max-iterations');
  });

  it('stops at the wall-clock deadline even with iterations to spare', async () => {
    makeVirtualPage({ totalTurns: 500, initiallyMounted: 2, growsForever: true });
    const config: ScrollCaptureConfig = {
      ...CHATGPT_CAPTURE_CONFIG,
      maxIterations: 300,
      timeoutMs: 1_000,
    };

    const outcome = await runScrollCapture(config, makeEnv(600));

    expect(outcome.stopReason).toBe('timeout');
    expect(outcome.timedOut).toBe(true);
    expect(outcome.iterations).toBeLessThan(300);
  });

  it('terminates on a zero-height container that cannot scroll at all', async () => {
    document.body.innerHTML =
      '<main><div class="overflow-y-auto">' +
      '<article data-testid="conversation-turn-1">a</article>' +
      '</div></main>';

    const outcome = await runScrollCapture(CHATGPT_CAPTURE_CONFIG, makeEnv());

    expect(outcome.stopReason).toBe('stable');
    expect(outcome.iterations).toBeLessThanOrEqual(
      CHATGPT_CAPTURE_CONFIG.stableRounds,
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Expand controls — click discipline (T-07-05-02)
// ---------------------------------------------------------------------------

describe('clickExpandControls — click discipline', () => {
  function config(overrides: Partial<ScrollCaptureConfig> = {}): ScrollCaptureConfig {
    return { ...GEMINI_CAPTURE_CONFIG, ...overrides };
  }

  it('clicks a matching control exactly once, however many passes run', () => {
    document.body.innerHTML = '<button class="show-more-button">Show more</button>';
    const button = document.querySelector('button')!;
    const spy = vi.fn();
    button.addEventListener('click', spy);

    const clicked = new WeakSet<Element>();
    const first = clickExpandControls(config(), wholeBody(), clicked, 10);
    const second = clickExpandControls(config(), wholeBody(), clicked, 10);

    expect(first).toBe(1);
    expect(second).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('matches expand controls by label when the class name has rotted', () => {
    document.body.innerHTML =
      '<button class="mdc-x91z-hashed">Show drafts</button>' +
      '<button aria-label="Expand response"></button>';
    const clicked = new WeakSet<Element>();

    expect(clickExpandControls(config(), wholeBody(), clicked, 10)).toBe(2);
  });

  it('ignores prose-length labels, already-expanded and disabled controls', () => {
    document.body.innerHTML =
      `<button>${'show more '.repeat(20)}</button>` +
      '<button aria-expanded="true">Show more</button>' +
      '<button disabled>Show more</button>' +
      '<button>Delete conversation</button>';
    const clicked = new WeakSet<Element>();

    expect(clickExpandControls(config(), wholeBody(), clicked, 10)).toBe(0);
  });

  it('respects the click budget', () => {
    document.body.innerHTML = '<button>Show more</button>'.repeat(10);
    const clicked = new WeakSet<Element>();

    expect(clickExpandControls(config(), wholeBody(), clicked, 3)).toBe(3);
  });

  it('keeps going when a hostile click handler throws', () => {
    document.body.innerHTML =
      '<button id="bad">Show more</button><button id="good">Show more</button>';
    document.querySelector('#bad')!.addEventListener('click', () => {
      throw new Error('hostile page');
    });
    const clicked = new WeakSet<Element>();

    expect(() =>
      clickExpandControls(config(), wholeBody(), clicked, 10),
    ).not.toThrow();
    expect(clicked.has(document.querySelector('#good')!)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 3b. Expand controls — CONTAINMENT (T-07.1-30)
//
// The sweep is the only `.click()` site in the capture path, and until this
// suite it scanned the WHOLE DOCUMENT. `isMenuControl` (LIVE-18) stopped it
// operating menus; it did not stop it reaching outside the conversation. Any
// plain non-menu control anywhere on the page whose label matched the site
// pattern was still a candidate — on the user's own logged-in AI account.
//
// The security register (07.1-SECURITY.md, T-07.1-30) declared "sweep confined
// to the thread" as half the mitigation and shipped only the other half. This
// is that half, and these are the tests that can tell the difference: they are
// written against a scope that CAN express containment, which the old
// `Document` signature could not.
// ---------------------------------------------------------------------------

describe('clickExpandControls — confined to the conversation (T-07.1-30)', () => {
  function config(overrides: Partial<ScrollCaptureConfig> = {}): ScrollCaptureConfig {
    return { ...GEMINI_CAPTURE_CONFIG, ...overrides };
  }

  /** Build a thread container plus an out-of-thread tray, and probe both. */
  function twoZonePage(): { container: Element; fired: string[] } {
    document.body.innerHTML =
      '<infinite-scroller class="chat-history">' +
      '<div class="conversation-container">' +
      '<model-response>' +
      '<button data-probe="in-selector" class="show-more-button">Show more</button>' +
      '<button data-probe="in-text">Show drafts</button>' +
      '</model-response>' +
      '</div>' +
      '</infinite-scroller>' +
      // The Angular CDK overlay shape from LIVE-18: appended to <body>, a
      // sibling of the thread, holding actions on the user's Google account.
      // No menu roles here on purpose — `isMenuControl` must NOT be what
      // saves us, or this test proves nothing about containment.
      '<div class="cdk-overlay-container">' +
      '<button data-probe="out-text">Continue</button>' +
      '<button data-probe="out-selector" class="show-more-button">Show more</button>' +
      '</div>';

    const fired: string[] = [];
    for (const el of Array.from(document.querySelectorAll('[data-probe]'))) {
      el.addEventListener('click', () => fired.push(el.getAttribute('data-probe')!));
    }
    return {
      container: document.querySelector('infinite-scroller')!,
      fired,
    };
  }

  it('clicks matching controls INSIDE the container and none outside it', () => {
    const page = twoZonePage();

    const clicks = clickExpandControls(
      config(),
      { container: page.container, measured: true },
      new WeakSet<Element>(),
      40,
    );

    // The anti-regression half: everything inside the thread still gets
    // pressed. This phase exists to capture conversations COMPLETELY; a
    // containment fix that expanded less inside the thread would trade a
    // bounded security bug for the data-loss bug the phase was built to fix.
    expect(page.fired.sort()).toEqual(['in-selector', 'in-text']);
    expect(clicks).toBe(2);
  });

  it('fails CLOSED: an unmeasured container sweeps nothing at all', () => {
    // `measured:false` means we did not identify the conversation's scroller —
    // every selector rotted and `resolveScrollContainerDetailed` fell through
    // to the document. There is no "inside the thread" to sweep, so there is
    // nothing this function is entitled to press. It must NOT fall back to the
    // document: that is precisely the behaviour being removed.
    const page = twoZonePage();

    const clicks = clickExpandControls(
      config(),
      { container: page.container, measured: false },
      new WeakSet<Element>(),
      40,
    );

    expect(clicks).toBe(0);
    expect(page.fired).toEqual([]);
  });

  it('reaches a control nested arbitrarily deep inside the container', () => {
    // Containment must be `contains`, never "direct child": real expanders sit
    // several wrappers below the scroller.
    document.body.innerHTML =
      '<infinite-scroller><div><div><div><span>' +
      '<button data-probe="deep">Show more</button>' +
      '</span></div></div></div></infinite-scroller>';
    const fired: string[] = [];
    document
      .querySelector('[data-probe]')!
      .addEventListener('click', () => fired.push('deep'));

    clickExpandControls(
      config(),
      { container: document.querySelector('infinite-scroller')!, measured: true },
      new WeakSet<Element>(),
      40,
    );

    expect(fired).toEqual(['deep']);
  });

  it('the out-of-thread tray no longer consumes the click budget', () => {
    // Second-order win, and the reason containment helps completeness rather
    // than costing it: the bounded button scan and the click budget are now
    // spent on the conversation instead of on whatever else the page mounted.
    document.body.innerHTML =
      '<infinite-scroller>' +
      '<button data-probe="real">Show more</button>' +
      '</infinite-scroller>' +
      '<div class="cdk-overlay-container">' +
      '<button>Continue</button>'.repeat(50) +
      '</div>';
    const fired: string[] = [];
    document
      .querySelector('[data-probe]')!
      .addEventListener('click', () => fired.push('real'));

    const clicks = clickExpandControls(
      config(),
      { container: document.querySelector('infinite-scroller')!, measured: true },
      new WeakSet<Element>(),
      3,
    );

    expect(clicks).toBe(1);
    expect(fired).toEqual(['real']);
  });
});

describe('runScrollCapture — the sweep never leaves the thread (T-07.1-30)', () => {
  it('does not click a matching control mounted outside the scroll container', async () => {
    // End-to-end through the real entry point, with the container resolved the
    // way production resolves it. This is the test that fails against the
    // shipped code for the RIGHT reason: it does not mention the signature at
    // all, it just watches whether the sweep reaches out of the conversation.
    makeVirtualPage({
      totalTurns: 12,
      initiallyMounted: 3,
      makeTurn: (index) => {
        const el = document.createElement('article');
        el.setAttribute('data-testid', `conversation-turn-${index}`);
        el.innerHTML = '<button class="in-thread">Show more</button>';
        return el;
      },
    });

    const stray = document.createElement('button');
    stray.textContent = 'Show more';
    stray.id = 'stray';
    const strayFired = vi.fn();
    stray.addEventListener('click', strayFired);
    document.body.appendChild(stray);

    const outcome = await runScrollCapture(CHATGPT_CAPTURE_CONFIG, makeEnv());

    expect(strayFired).not.toHaveBeenCalled();
    // …and the in-thread controls were still pressed, so this passes for the
    // right reason and not because the sweep stopped working.
    expect(outcome.expandClicks).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 4. Container resolution — DOM-churn insurance (D-43 Gemini risk)
// ---------------------------------------------------------------------------

describe('resolveScrollContainer', () => {
  it('prefers a site-specific selector when it is scrollable', () => {
    const page = makeVirtualPage({ totalTurns: 10 });
    expect(resolveScrollContainer(CHATGPT_CAPTURE_CONFIG, document)).toBe(
      page.container,
    );
  });

  it('falls back to the nearest scrollable ancestor when every selector rots', () => {
    const page = makeVirtualPage({
      totalTurns: 10,
      makeContainer: () => {
        const shell = document.createElement('div');
        shell.className = 'renamed-in-a-redesign';
        document.body.appendChild(shell);
        return shell;
      },
    });

    const rotted: ScrollCaptureConfig = {
      ...CHATGPT_CAPTURE_CONFIG,
      containerSelectors: ['.selector-that-no-longer-exists'],
    };

    expect(resolveScrollContainer(rotted, document)).toBe(page.container);
  });

  it('falls back to the document scroller when there is nothing else', () => {
    document.body.innerHTML = '<p>no turns here</p>';
    const rotted: ScrollCaptureConfig = {
      ...CHATGPT_CAPTURE_CONFIG,
      containerSelectors: ['.nope'],
    };

    const resolved = resolveScrollContainer(rotted, document);
    expect(resolved).toBe(document.scrollingElement ?? document.documentElement);
  });
});

// ---------------------------------------------------------------------------
// 5. Dispatch (T-07-05-02) — exact-match allow-list, Gemini included
// ---------------------------------------------------------------------------

describe('runCaptureHelper dispatch', () => {
  it('covers all three D-43 sites, Gemini first', () => {
    expect(Object.keys(AI_CHAT_CAPTURE_HOSTS)[0]).toBe('gemini.google.com');
    expect(resolveCaptureSite('gemini.google.com')).toBe('gemini');
    expect(resolveCaptureSite('chatgpt.com')).toBe('chatgpt');
    expect(resolveCaptureSite('claude.ai')).toBe('claude');
  });

  it('normalizes case, port and the trailing FQDN dot', () => {
    expect(normalizeHost('ChatGPT.com:443')).toBe('chatgpt.com');
    expect(resolveCaptureSite('GEMINI.GOOGLE.COM')).toBe('gemini');
    expect(resolveCaptureSite('claude.ai.')).toBe('claude');
  });

  it('rejects look-alike and subdomain hosts (no scope creep)', () => {
    expect(resolveCaptureSite('evil-chatgpt.com')).toBeNull();
    expect(resolveCaptureSite('chatgpt.com.attacker.example')).toBeNull();
    expect(resolveCaptureSite('notclaude.ai')).toBeNull();
    expect(resolveCaptureSite('gemini.google.com.evil.test')).toBeNull();
    expect(resolveCaptureSite('example.com')).toBeNull();
    expect(resolveCaptureSite('')).toBeNull();
  });

  it('is a zero-work no-op on a non-AI-chat host', async () => {
    const page = makeVirtualPage({ totalTurns: 40, initiallyMounted: 5 });

    const outcome = await runCaptureHelper('example.com');

    expect(outcome).toBeNull();
    expect(page.scrollPositions).toHaveLength(0); // never touched the page
    expect(document.querySelectorAll('[data-testid^="conversation-turn"]')).toHaveLength(
      5,
    );
  });

  it('runs the real helper on a matched host', async () => {
    makeVirtualPage({ totalTurns: 25, initiallyMounted: 4 });

    const outcome = await runCaptureHelper('chatgpt.com', makeEnv());

    expect(outcome?.site).toBe('chatgpt');
    expect(outcome?.turnsAfter).toBe(25);
    expect(outcome?.stopReason).toBe('stable');
  });

  it('de-virtualizes a Gemini conversation via its own selectors', async () => {
    makeVirtualPage({
      totalTurns: 30,
      initiallyMounted: 3,
      makeTurn: (index) => {
        const el = document.createElement('div');
        el.className = 'conversation-container';
        el.innerHTML = `<user-query>q${index}</user-query><model-response>a${index}</model-response>`;
        return el;
      },
      makeContainer: () => {
        const scroller = document.createElement('infinite-scroller');
        scroller.className = 'chat-history';
        document.body.appendChild(scroller);
        return scroller;
      },
    });

    const outcome = await runCaptureHelper('gemini.google.com', makeEnv());

    expect(outcome?.site).toBe('gemini');
    // 30 .conversation-container + 30 user-query + 30 model-response
    expect(outcome?.turnsAfter).toBe(90);
    expect(outcome?.stopReason).toBe('stable');
    expect(outcome?.timedOut).toBe(false);
  });

  it('de-virtualizes a Claude conversation via its own selectors', async () => {
    makeVirtualPage({
      totalTurns: 20,
      initiallyMounted: 2,
      makeTurn: (index) => {
        const el = document.createElement('div');
        el.setAttribute(
          'data-testid',
          index % 2 === 0 ? 'user-message' : 'assistant-message',
        );
        el.textContent = `turn ${index}`;
        return el;
      },
    });

    const outcome = await runCaptureHelper('claude.ai', makeEnv());

    expect(outcome?.site).toBe('claude');
    expect(outcome?.turnsAfter).toBe(20);
    expect(
      document.querySelectorAll('[data-testid="assistant-message"]').length,
    ).toBe(10); // the turns 07-03 patched Defuddle to stop dropping
  });

  it('never throws — a failing helper degrades to "clip what is on screen"', async () => {
    document.body.innerHTML = '<main></main>';
    await expect(runCaptureHelper('claude.ai', makeEnv())).resolves.not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// 6. Config sanity — every site config must stay bounded and CSP-safe
// ---------------------------------------------------------------------------

describe('site capture configs', () => {
  const configs = [
    GEMINI_CAPTURE_CONFIG,
    CHATGPT_CAPTURE_CONFIG,
    CLAUDE_CAPTURE_CONFIG,
  ];

  it.each(configs)('$site config is bounded', (config) => {
    expect(config.maxIterations).toBeGreaterThan(0);
    expect(config.maxIterations).toBeLessThanOrEqual(HARD_ITERATION_CEILING);
    expect(config.timeoutMs).toBeGreaterThan(0);
    expect(config.timeoutMs).toBeLessThanOrEqual(30_000);
    expect(config.maxExpandClicks).toBeGreaterThan(0);
    expect(config.stableRounds).toBeGreaterThan(0);
    expect(config.stepRatio).toBeGreaterThan(0);
    expect(config.stepRatio).toBeLessThanOrEqual(1);
  });

  it.each(configs)('$site expand pattern is non-global (stateless .test)', (config) => {
    // A /g/ regex keeps lastIndex between calls and would skip candidates.
    expect(config.expandTextPattern?.global ?? false).toBe(false);
  });

  // quick-260821 — the claude capture selector named only `.font-claude-message`,
  // the WRAPPER, so on the DOM variant that ships per-turn
  // `.font-claude-response` and no data-testid attributes it matched nothing:
  // runScrollCapture bailed with 'no-turns' and de-virtualization silently did
  // nothing. Fixture-backed so a future selector edit has to answer to real
  // markup instead of a hand-written string.
  it('claude turnSelector matches turns in both claude.ai DOM variants', () => {
    const fixtures = [
      { file: 'claude.html', minTurns: 1 },       // wrapper variant
      { file: 'claude-long.html', minTurns: 6 },  // .font-claude-response variant
    ];

    for (const { file, minTurns } of fixtures) {
      const html = readFileSync(
        resolve(process.cwd(), '__tests__/site-rules/__fixtures__', file),
        'utf-8',
      );
      document.body.innerHTML = html;
      const matched = document.querySelectorAll(CLAUDE_CAPTURE_CONFIG.turnSelector);
      expect(
        matched.length,
        `${file}: turnSelector matched ${matched.length} turns — scroll capture would report 'no-turns'`,
      ).toBeGreaterThanOrEqual(minTurns);
    }
  });

  // CR-01 — the other half of the same selector's contract, and the half that
  // shipped broken. `.font-claude-message` is the thread WRAPPER, so on
  // `claude.html` the selector matched the wrapper AND the four turns inside
  // it. `runScrollCapture` only consumes a count DELTA and did not care;
  // `accumulator.ts` clones, orders and RE-INSERTS every match, so the wrapper
  // became a phantom turn carrying the whole mounted window.
  //
  // Fixture-backed and stated as a RULE rather than as a string comparison: the
  // point is not "the wrapper class is absent", it is "no match contains another
  // match" — which is what stays true if claude renames its classes.
  it('claude turnSelector never matches a CONTAINER of other turns', () => {
    for (const file of ['claude.html', 'claude-long.html']) {
      const html = readFileSync(
        resolve(process.cwd(), '__tests__/site-rules/__fixtures__', file),
        'utf-8',
      );
      document.body.innerHTML = html;
      const matched = Array.from(
        document.querySelectorAll(CLAUDE_CAPTURE_CONFIG.turnSelector),
      );

      for (const el of matched) {
        const contained = matched.filter(
          (other) => other !== el && el.contains(other),
        );
        expect(
          contained.length,
          `${file}: a turnSelector match contains ${contained.length} other match(es) — that element is a wrapper, and the accumulator would clip the whole window as one turn (CR-01)`,
        ).toBe(0);
      }
    }
  });
});


// ---------------------------------------------------------------------------
// 7. Content-script wiring invariants
//
// A SOURCE-level guard, not a behavioral one. `entrypoints/content.ts` is a WXT
// entrypoint built around `defineContentScript` and the ambient `browser`
// global, so it cannot be imported into a unit test — but the two invariants
// below are exactly the kind that regress SILENTLY, with no failing test and no
// visible symptom until a user files a bug:
//
//   - dropping the `mode !== 'selection'` guard re-opens the lost-selection
//     window quick-260610-097 closed (an await before serializeDom gives
//     blur-driven SPA re-renders a tick to destroy the user's selection);
//   - moving the call AFTER captureForClip makes the whole plan a no-op, since
//     the DOM would already have been serialized.
// ---------------------------------------------------------------------------

describe('content-script wiring (entrypoints/content.ts)', () => {
  // `process.cwd()` rather than `import.meta.url`: under the happy-dom
  // environment `import.meta.url` is not a file: URL, so fileURLToPath throws.
  // vitest always runs from the repo root (where vitest.config.ts lives).
  const source = readFileSync(
    resolve(process.cwd(), 'entrypoints/content.ts'),
    'utf8',
  );

  it('imports its capture entry points from the capture dispatch', () => {
    // One import site for everything capture-related, so the allow-list in
    // site-rules/capture/index.ts stays the only place a host can be added.
    const importMatch = source.match(
      /import\s*\{([\s\S]*?)\}\s*from\s*'@\/lib\/site-rules\/capture'/,
    );
    expect(importMatch).not.toBeNull();
    const named = importMatch![1]!;
    expect(named).toMatch(/\brunCaptureHelper\b/);
    expect(named).toMatch(/\bcreateTurnAccumulator\b/);
    expect(named).toMatch(/\bresolveCaptureConfig\b/);
  });

  it("guards the call on mode !== 'selection'", () => {
    // The guard body gained the phase-07.1 accumulator calls, so this no longer
    // matches "{ await runCaptureHelper" adjacently — but the guard itself is
    // still the invariant, and everything it now contains is inside it.
    const guardAt = source.search(/if\s*\(\s*mode\s*!==\s*'selection'\s*\)\s*\{/);
    expect(guardAt).toBeGreaterThan(-1);
    const captureAt = source.indexOf('await runCaptureHelper(');
    expect(captureAt).toBeGreaterThan(guardAt);
    // ...and nothing awaits before the guard except the mode resolution itself.
    expect(source.slice(guardAt, captureAt)).not.toMatch(/await\s+captureForClip/);
  });

  it('runs capture BEFORE captureForClip serializes the DOM', () => {
    const captureAt = source.indexOf('await runCaptureHelper(');
    const serializeAt = source.indexOf('await captureForClip(');
    expect(captureAt).toBeGreaterThan(-1);
    expect(serializeAt).toBeGreaterThan(-1);
    expect(captureAt).toBeLessThan(serializeAt);
  });

  // -------------------------------------------------------------------------
  // Phase 07.1 — the persistent accumulator's call sites.
  //
  // Same reasoning as the two guards above: these regress SILENTLY. Starting
  // the accumulator AFTER the sweep loses whatever the sweep mounted; calling
  // `reinsert` after `captureForClip` re-inserts into a DOM that has already
  // been serialized, which is a no-op that looks like a working feature.
  // -------------------------------------------------------------------------

  it('starts the injection-scoped accumulator inside the same guard', () => {
    expect(source).toMatch(/function\s+ensureTurnAccumulator\s*\(/);
    const startAt = source.indexOf('ensureTurnAccumulator();');
    const captureAt = source.indexOf('await runCaptureHelper(');
    expect(startAt).toBeGreaterThan(-1);
    // Started BEFORE the sweep, so turns the sweep mounts are accumulated too.
    expect(startAt).toBeLessThan(captureAt);
  });

  it('LIVE-14: CLIP_TAB forwards the requested destination into requestClip', () => {
    // The intent has to survive the hold. If this wiring drops, the popup's
    // explicit destination is silently replaced by last-used at finalize time
    // -- the measured deadlock (vault granted, Obsidian clicked, download).
    expect(source).toMatch(/requestClip\(mode as GuidedCaptureMode, requestedDest\)/);
    expect(source).toMatch(/msg\.dest/);
  });

  it('serializes INSIDE the paired reinsert scope, not after a bare reinsert (WR-03)', () => {
    // The pairing is the whole point. `withReinserted` inserts, runs the
    // callback, and removes in a `finally` — so the clones are gone on both
    // the success and the throw path. The bare `.reinsert(document)` this
    // replaces left our nodes sitting in the thread the user was reading
    // after the clip had finished.
    const wrapAt = source.indexOf('.withReinserted(');
    expect(wrapAt).toBeGreaterThan(-1);
    expect(source.slice(wrapAt, wrapAt + 200)).toMatch(/captureForClip\(mode\)/);
    // The unpaired form must not come back.
    expect(source).not.toMatch(/\.reinsert\(document\)/);
  });

  it('keeps the accumulator OUT of the selection path (quick-260610-097)', () => {
    const selectionBranch = source.slice(source.indexOf("msg?.type === 'GET_SELECTION'"));
    expect(selectionBranch).not.toMatch(/ensureTurnAccumulator|\.reinsert\(/);
  });

  it('does not import defuddle into the content script (Pitfall 3)', () => {
    expect(source).not.toMatch(/^\s*import .*from '.*defuddle/m);
  });
});
