// @vitest-environment happy-dom
//
// Phase 07.1 plan 01 — the persistent turn accumulator.
//
// THE ONE THING THIS FILE PROVES:
//   A conversation whose DOM never holds more than ~5 turns at once still
//   serializes to all 24 turns, in conversation order, keyed by content hashes.
//
// It drives the DATA layer, never a scroll. Measured live on chatgpt.com/c/
// (2026-08-26): every programmatic scroll method moves the offset and mounts
// ZERO turns, so a scroll-driven fixture would model a page that does not
// exist. `mountWindow()` is the user's trusted scroll, stripped of the part we
// cannot simulate. See `__tests__/paginatingFixture.ts`.

import { describe, it, expect, beforeEach } from 'vitest';
import { createTurnAccumulator } from '../accumulator';
import { normalizeTurnText, RECOVERED_TURN_ATTR } from '../turnIdentity';
import {
  createPaginatingFixture,
  FIXTURE_TURN_SELECTOR,
  type PaginatingFixture,
  type PaginatingFixtureOptions,
} from './paginatingFixture';

/**
 * The windows an UPWARD scroll produces: the tail first, then progressively
 * older chunks, each overlapping the last (chatgpt prepends a chunk above the
 * live window; claude's window slides and evicts). Emitted newest-first.
 */
function upwardWindows(
  totalTurns: number,
  size: number,
  step: number,
): number[][] {
  const windows: number[][] = [];
  for (let start = totalTurns - size; start > -step; start -= step) {
    const from = Math.max(0, start);
    const indices: number[] = [];
    for (let i = from; i < Math.min(from + size, totalTurns); i += 1) indices.push(i);
    windows.push(indices);
    if (from === 0) break;
  }
  return windows;
}

function domTurnTexts(): string[] {
  return Array.from(document.querySelectorAll(FIXTURE_TURN_SELECTOR)).map((el) =>
    normalizeTurnText(el.textContent),
  );
}

function makeFixture(options: PaginatingFixtureOptions = {}): PaginatingFixture {
  return createPaginatingFixture(document, options);
}

/** Let happy-dom deliver queued MutationObserver records. */
function flushMutations(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

beforeEach(() => {
  document.body.textContent = '';
});

// ---------------------------------------------------------------------------
// The tracer: one path, end to end.
// ---------------------------------------------------------------------------

describe('turn accumulator — recovers a fully paginated conversation', () => {
  it('keeps every turn that EVER mounts and re-inserts them in order', () => {
    const fixture = makeFixture({ totalTurns: 24, profile: 'chatgpt' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    // The page as the user finds it: the tail of the thread, nothing above it.
    fixture.mountRange(19, 24);
    accumulator.start();
    expect(accumulator.size()).toBe(5);
    expect(document.querySelectorAll(FIXTURE_TURN_SELECTOR)).toHaveLength(5);

    const sizes: number[] = [accumulator.size()];
    for (const window of upwardWindows(24, 5, 2).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
      sizes.push(accumulator.size());
    }

    // The DOM never held more than a windowful — that is the whole problem.
    expect(document.querySelectorAll(FIXTURE_TURN_SELECTOR).length).toBeLessThanOrEqual(5);
    expect(accumulator.size()).toBe(24);

    // The live counter plan 02's banner reads only ever grows.
    for (let i = 1; i < sizes.length; i += 1) {
      expect(sizes[i]!).toBeGreaterThanOrEqual(sizes[i - 1]!);
    }

    const recovered = accumulator.reinsert(document);
    expect(recovered).toBe(19); // 24 accumulated − 5 still mounted

    // The bar: extraction reads the DOM, and the DOM now holds the thread.
    expect(domTurnTexts()).toEqual(fixture.expectedTexts());
  });

  it('ignores window-relative data-testids entirely', () => {
    // The app page numbers the tail `conversation-turn-6..10` where the share
    // page numbers the same turns 20..24, and the mounted set goes
    // non-monotonic after a scroll. Keying on that attribute mis-identifies
    // turns; this fixture variant emits exactly that hazard.
    const fixture = makeFixture({
      totalTurns: 24,
      profile: 'chatgpt',
      misleadingTestids: true,
    });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 2).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }

    // Every window re-used the ids `conversation-turn-0..4`. A testid-keyed
    // accumulator would have stopped at 5 turns.
    expect(accumulator.size()).toBe(24);
    accumulator.reinsert(document);
    expect(domTurnTexts()).toEqual(fixture.expectedTexts());
  });

  it('survives a NON-CONTIGUOUS mounted set (the measured {8,9,10,16..20})', () => {
    const fixture = makeFixture({ totalTurns: 24 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountWindow([8, 9, 10, 16, 17, 18, 19, 20]);
    accumulator.start();
    expect(accumulator.size()).toBe(8);

    // A gap-filling chunk arrives; 16..20 stay mounted alongside it.
    fixture.mountWindow([10, 11, 12, 13, 14, 15, 16]);
    accumulator.scan();
    expect(accumulator.size()).toBe(13); // 8..20 inclusive

    accumulator.reinsert(document);
    expect(domTurnTexts()).toEqual(
      fixture.expectedTexts().slice(8, 21),
    );
  });

  it("recovers claude's ~5-turn window that evicts while it mounts", () => {
    const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 1).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
      // The page's own count never budges from the pinned window size.
      expect(document.querySelectorAll(FIXTURE_TURN_SELECTOR)).toHaveLength(5);
    }

    expect(accumulator.size()).toBe(24);
    accumulator.reinsert(document);
    expect(domTurnTexts()).toEqual(fixture.expectedTexts());
  });

  it('re-inserts ABOVE the live window when older turns are recovered', () => {
    // chatgpt prepends older chunks, so at clip time the recovered turns belong
    // BEFORE everything currently mounted — the next-sibling anchor.
    const fixture = makeFixture({ totalTurns: 12 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(0, 5);
    accumulator.start();
    fixture.mountRange(4, 9);
    accumulator.scan();
    fixture.mountRange(8, 12); // only the newest turns are live now
    accumulator.scan();

    accumulator.reinsert(document);
    expect(domTurnTexts()).toEqual(fixture.expectedTexts());
  });

  it('is idempotent — a second reinsert leaves the same DOM', () => {
    // IDEMPOTENT IN THE DOM, which is the property that matters, not in the
    // return value. This test used to assert the second call returned 0,
    // because it ADOPTED the clones already present instead of re-inserting
    // them. That adoption was the LIVE-08 bug: adopting means accepting
    // whatever position a stale clone already had, so a wrong arrangement
    // survived into the next clip and was built around. Re-insertion now
    // purges and rebuilds, so it inserts the same 5 clones every time and the
    // resulting document is identical — which is what "idempotent" has to mean
    // for a function whose whole job is to make the DOM match `ordered`.
    const fixture = makeFixture({ totalTurns: 12 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(0, 5);
    accumulator.start();
    fixture.mountRange(7, 12);
    accumulator.scan();

    expect(accumulator.reinsert(document)).toBe(5);
    const afterFirst = domTurnTexts();
    expect(accumulator.reinsert(document)).toBe(5);
    expect(domTurnTexts()).toEqual(afterFirst);
  });
});

// ---------------------------------------------------------------------------
// Identity semantics — duplicates, re-mounts, eviction.
//
// This is the half of the accumulator that cannot be proved by counting turns.
// A content hash gives two identical messages ("yes" twice) the SAME key on
// purpose, so every case below turns on the same question: is this element a
// turn we already have, coming back, or a different turn that happens to say
// the same thing? Getting it wrong in one direction loses a turn from the clip;
// getting it wrong in the other duplicates one, forever, in every later clip.
// ---------------------------------------------------------------------------

describe('turn accumulator — duplicate / re-mount / eviction semantics', () => {
  it('keeps two IDENTICAL turns mounted side by side as two entries', () => {
    // Two live elements can never be one turn, whatever their content says.
    const fixture = makeFixture({ totalTurns: 24, duplicateAt: [6, 8] });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountWindow([5, 6, 7, 8, 9]);
    accumulator.start();

    expect(accumulator.size()).toBe(5);
    accumulator.reinsert(document);
    expect(domTurnTexts()).toEqual(fixture.expectedTexts().slice(5, 10));
    expect(domTurnTexts().filter((text) => text === 'yes')).toHaveLength(2);
  });

  it('treats an evicted-then-re-mounted turn as ONE entry, position unchanged', () => {
    const fixture = makeFixture({ totalTurns: 12 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(0, 5);
    accumulator.start();
    const firstPass = accumulator.entries().map((entry) => entry.id);

    fixture.unmountAll(); // claude's window evicting to nothing mid-navigation
    accumulator.scan();
    fixture.mountRange(0, 5); // ...and coming back as BRAND NEW elements
    accumulator.scan();

    expect(accumulator.size()).toBe(5);
    expect(accumulator.entries().map((entry) => entry.id)).toEqual(firstPass);
  });

  it('separates identical turns that are NEVER co-mounted, by neighbor context', () => {
    // The hard case: the claim filter has nothing to say, because the first
    // "yes" is not on the page when the second one mounts. The only evidence
    // left is what sits AROUND each of them — and it only counts as evidence
    // once those neighbours are themselves already-known entries.
    const fixture = makeFixture({ totalTurns: 24, duplicateAt: [6, 16] });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    // The first "yes", among turns 4..8.
    fixture.mountWindow([4, 5, 6, 7, 8]);
    accumulator.start();
    expect(accumulator.size()).toBe(5);

    // A later stretch of the thread, with a hole where turn 16 will land — a
    // non-contiguous mounted set is measured reality on this page.
    fixture.mountWindow([14, 15, 17, 18]);
    accumulator.scan();
    expect(accumulator.size()).toBe(9);

    // Now the second "yes" mounts between two turns we already know, and they
    // are nowhere near the first "yes" in the accumulated order.
    fixture.mountWindow([14, 15, 16, 17, 18]);
    accumulator.scan();

    expect(accumulator.size()).toBe(10);
    expect(
      accumulator.entries().filter((entry) => entry.text === 'yes'),
    ).toHaveLength(2);

    // ...and it landed between turns 15 and 17, not next to the first "yes".
    const texts = accumulator.entries().map((entry) => entry.text);
    const expected = fixture.expectedTexts();
    expect(texts.indexOf(expected[15]!)).toBeLessThan(texts.lastIndexOf('yes'));
    expect(texts.lastIndexOf('yes')).toBeLessThan(texts.indexOf(expected[17]!));
  });

  it('does not fork a turn on whitespace-only re-render churn', () => {
    const fixture = makeFixture({ totalTurns: 12 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(0, 5);
    accumulator.start();

    // Same turns, new elements, different whitespace and different hashed
    // classes — the WeakMap cannot help, the key has to.
    fixture.setRenderChurn(true);
    fixture.mountRange(0, 5);
    accumulator.scan();

    expect(accumulator.size()).toBe(5);
  });

  it('keeps a STREAMING turn as one entry and clones its final state', () => {
    const fixture = makeFixture({ totalTurns: 12 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(0, 5);
    accumulator.start();

    // The assistant is still typing: same element, growing text. Element
    // identity has to win over hash drift, or one answer becomes six entries.
    fixture.editMounted(4, 'Answer number 5. Partial');
    accumulator.scan();
    fixture.editMounted(4, 'Answer number 5. Partial, then complete at last.');
    accumulator.scan();

    expect(accumulator.size()).toBe(5);
    const last = accumulator.entries()[4]!;
    expect(last.text).toBe('Answer number 5. Partial, then complete at last.');
    expect(normalizeTurnText(last.clone.textContent)).toBe(
      'Answer number 5. Partial, then complete at last.',
    );
  });

  it('reconstructs conversation order from a NON-MONOTONIC chatgpt replay', () => {
    // The measured sequence: tail-ish window with a gap, then the very top,
    // then a chunk that bridges the two. Arrival order carries no information;
    // only the observed neighbour pairs do.
    const fixture = makeFixture({ totalTurns: 24 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountWindow([7, 8, 9, 15, 16, 17, 18, 19]);
    accumulator.start();
    fixture.mountWindow([0, 1, 2, 3, 4]);
    accumulator.scan();
    fixture.mountWindow([4, 5, 6, 7, 8, 9]);
    accumulator.scan();

    expect(accumulator.size()).toBe(15);

    const expected = fixture.expectedTexts();
    expect(accumulator.entries().map((entry) => entry.text)).toEqual([
      ...expected.slice(0, 10),
      ...expected.slice(15, 20),
    ]);
  });
});

// ---------------------------------------------------------------------------
// Lifecycle — the observer is what makes this work without a sweep.
// ---------------------------------------------------------------------------

describe('turn accumulator — lifecycle', () => {
  it('collects turns the page mounts on its own, with no scan() call', async () => {
    const fixture = makeFixture({ totalTurns: 12 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(7, 12);
    accumulator.start();
    expect(accumulator.size()).toBe(5);

    fixture.mountRange(2, 7); // the user scrolls; the page paginates
    await flushMutations();

    expect(accumulator.size()).toBe(10);
    expect(accumulator.isRunning()).toBe(true);
  });

  it('stops observing on stop(), keeping what it already has', async () => {
    const fixture = makeFixture({ totalTurns: 12 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(7, 12);
    accumulator.start();
    accumulator.stop();

    fixture.mountRange(0, 5);
    await flushMutations();

    expect(accumulator.size()).toBe(5); // unchanged
    expect(accumulator.isRunning()).toBe(false);
  });

  it('reports size changes to onChange subscribers', () => {
    const fixture = makeFixture({ totalTurns: 12 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    const seen: number[] = [];
    const unsubscribe = accumulator.onChange((size) => seen.push(size));

    fixture.mountRange(7, 12);
    accumulator.start();
    fixture.mountRange(2, 7);
    accumulator.scan();
    unsubscribe();
    fixture.mountRange(0, 3);
    accumulator.scan();

    expect(seen).toEqual([5, 10]);
  });

  it('saturates instead of growing without bound (T-07.1-01)', () => {
    const fixture = makeFixture({ totalTurns: 24 });
    const accumulator = createTurnAccumulator(
      { ...fixture.config, maxEntries: 8 },
      { doc: document },
    );

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 2).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }

    expect(accumulator.size()).toBe(8);
    expect(accumulator.isSaturated()).toBe(true);
  });

  it('never throws on a page with no turns at all', () => {
    document.body.textContent = '';
    const paragraph = document.createElement('p');
    paragraph.textContent = 'an ordinary article';
    document.body.appendChild(paragraph);

    const accumulator = createTurnAccumulator(
      { turnSelector: FIXTURE_TURN_SELECTOR },
      { doc: document },
    );
    expect(() => accumulator.start()).not.toThrow();
    expect(accumulator.size()).toBe(0);
    expect(accumulator.reinsert(document)).toBe(0);
  });

  it('never throws on a malformed turn selector', () => {
    const accumulator = createTurnAccumulator(
      { turnSelector: ':::not a selector:::' },
      { doc: document },
    );
    expect(() => accumulator.start()).not.toThrow();
    expect(accumulator.size()).toBe(0);
  });

  it('bounds the precedence-edge set and degrades ORDER, never turns (WR-02)', () => {
    // The header claims "every loop here is bounded" and then lists four
    // bounds; `successors` was not among them. A page that keeps REORDERING its
    // turns drives it toward O(maxEntries²), with an O(E) topological sort
    // behind every entries()/reinsert()/completeness read.
    //
    // The cap is set absurdly low here so the degraded path is the one under
    // test. What must survive: every turn is still retained, nothing throws,
    // and the saturation is reported rather than silent.
    const fixture = makeFixture({ totalTurns: 24 });
    const accumulator = createTurnAccumulator(
      { ...fixture.config, maxEdges: 3 },
      { doc: document },
    );

    fixture.mountRange(19, 24);
    accumulator.start();
    expect(() => {
      for (const window of upwardWindows(24, 5, 2).slice(1)) {
        fixture.mountWindow(window);
        accumulator.scan();
      }
    }).not.toThrow();

    expect(accumulator.stats().edges).toBeLessThanOrEqual(3);
    expect(accumulator.stats().edgesSaturated).toBe(true);

    // Turns are NOT dropped — only the constraints between them are.
    expect(accumulator.size()).toBe(24);
    expect(accumulator.entries()).toHaveLength(24);
    expect(new Set(accumulator.entries().map((entry) => entry.text)).size).toBe(24);

    // ...and re-insertion still puts all 24 into the DOM, whatever the order.
    accumulator.reinsert(document);
    expect(domTurnTexts().slice().sort()).toEqual(
      fixture.expectedTexts().slice().sort(),
    );
  });

  it('leaves edges unbounded-looking but bounded on an honest conversation', () => {
    // The cap must not be reachable by normal use: a 24-turn thread observed
    // through a sliding window records tens of edges, not thousands.
    const fixture = makeFixture({ totalTurns: 24 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 1).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }

    expect(accumulator.size()).toBe(24);
    expect(accumulator.stats().edgesSaturated).toBe(false);
    expect(accumulator.stats().edges).toBeLessThan(200);
  });
});

// ---------------------------------------------------------------------------
// WR-03 — the user's page is left as we found it.
//
// The recovered clones exist for one reason: serializeDom has to see the whole
// thread. Before this, nothing took them out again, so after a clip the user's
// own tab showed duplicated turns until they reloaded — and the extra nodes
// changed the scroll container's height, so a SECOND clip measured a scroll
// range that was not the page's own.
// ---------------------------------------------------------------------------

describe('turn accumulator — restores the live DOM after a clip', () => {
  /** The page exactly as the user has it, clones excluded. */
  function pageMarkup(): string {
    return document.body.innerHTML;
  }

  it('removeReinserted() puts the DOM back byte for byte', () => {
    const fixture = makeFixture({ totalTurns: 24 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 2).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }
    fixture.mountRange(19, 24); // back to the tail the user is looking at

    const before = pageMarkup();
    const inserted = accumulator.reinsert(document);
    expect(inserted).toBe(19);
    expect(pageMarkup()).not.toBe(before);

    expect(accumulator.removeReinserted(document)).toBe(19);
    expect(pageMarkup()).toBe(before);
    expect(
      document.querySelectorAll('[data-clipper-recovered-turn]'),
    ).toHaveLength(0);
  });

  it('withReinserted() shows extraction the whole thread, then cleans up', async () => {
    const fixture = makeFixture({ totalTurns: 24 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 2).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }
    fixture.mountRange(19, 24);

    const before = pageMarkup();
    let seenByExtraction: string[] = [];

    const result = await accumulator.withReinserted(() => {
      // This is what serializeDom() reads.
      seenByExtraction = domTurnTexts();
      return 'markdown';
    }, document);

    expect(result).toBe('markdown');
    expect(seenByExtraction).toEqual(fixture.expectedTexts());
    expect(pageMarkup()).toBe(before);
  });

  it('withReinserted() cleans up when extraction THROWS', async () => {
    // The `finally` is the whole point: a clip that fails is exactly when the
    // user is still looking at the page we polluted.
    const fixture = makeFixture({ totalTurns: 24 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 2).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }
    fixture.mountRange(19, 24);

    const before = pageMarkup();

    await expect(
      accumulator.withReinserted(() => {
        throw new Error('offscreen conversion failed');
      }, document),
    ).rejects.toThrow('offscreen conversion failed');

    expect(pageMarkup()).toBe(before);
    expect(
      document.querySelectorAll('[data-clipper-recovered-turn]'),
    ).toHaveLength(0);
  });

  it('a second clip on the same page is not measuring our own nodes', async () => {
    // The feedback loop WR-03 flagged: leftover clones inflate the scroll
    // container, so the completeness predicate's `scrollRange` on the NEXT clip
    // is a number we invented. Two clips in a row must leave identical markup.
    const fixture = makeFixture({ totalTurns: 24 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 2).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }
    fixture.mountRange(19, 24);

    const before = pageMarkup();
    const first = await accumulator.withReinserted(() => domTurnTexts(), document);
    const afterFirst = pageMarkup();
    const second = await accumulator.withReinserted(() => domTurnTexts(), document);

    expect(second).toEqual(first);
    expect(afterFirst).toBe(before);
    expect(pageMarkup()).toBe(before);
  });

  it('removeReinserted() is a no-op on a page it never touched', () => {
    const fixture = makeFixture({ totalTurns: 12 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(0, 12); // nothing to recover — the thread is all mounted
    accumulator.start();

    const before = pageMarkup();
    expect(accumulator.reinsert(document)).toBe(0);
    expect(accumulator.removeReinserted(document)).toBe(0);
    expect(pageMarkup()).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// LIVE-04 — the root cause, reproduced.
// ---------------------------------------------------------------------------
//
// THE GATE THIS BLOCK EXISTS TO PASS (plan 07.1-09): the scramble had TWO
// candidate causes, and the live output shape alone could not separate them.
//
//   (A) `computeOrder()` returns a wrong order because the precedence graph is
//       DISCONNECTED. Every component root has indegree 0 at once, so the order
//       BETWEEN components is decided by the ready-heap's discovery-id
//       tie-break — which is roughly REVERSE conversation order, because the
//       clip starts at the bottom of the thread and the user scrolls UP.
//
//   (B) `ordered` is correct and `reinsert()` scrambles it during placement.
//       Plausible on its face: the anchor chain assumes the LIVE elements sit
//       in the DOM in the same relative order as `ordered`, and the guided
//       finalize sweep scrolls the page back to the BOTTOM immediately before
//       capture — so at reinsert time the live set is the tail window and most
//       of the thread arrives as clones.
//
// These tests decide it. (A) reproduces the live shape down to the detail that
// made the bug invisible. (B) is FALSIFIED: reinsert lays out whatever order it
// is handed, unchanged, from a tail-only and from a middle-only live window.
//
// This block characterises the CURRENT (wrong) behaviour deliberately. It is
// the evidence the fix rests on, so it asserts what the code does today. The
// fix does not change these outputs — it stops the guided flow from ever
// PRESENTING one (see `guided.test.ts`, connectivity gate).

/** Turn index recovered from the fixture's generated text. */
function turnIndexOf(text: string): number {
  const match = /number (\d+)/.exec(text);
  return match ? Number(match[1]) - 1 : -1;
}

/** The fixture alternates: even index = user, odd = assistant. */
function headingOf(index: number): string {
  return index % 2 === 0 ? '## User' : '## Claude';
}

/** How many adjacent pairs repeat a role — the visible tell, if there is one. */
function sameRoleAdjacencies(indices: readonly number[]): number {
  let count = 0;
  for (let i = 1; i < indices.length; i += 1) {
    if (headingOf(indices[i]!) === headingOf(indices[i - 1]!)) count += 1;
  }
  return count;
}

/**
 * A human scrolling UP past claude's evicting window at human speed: the tail
 * first, then progressively older windows that DO NOT OVERLAP. No shared turn
 * between two windows means no precedence edge between them, which is exactly
 * how the live graph came apart.
 */
const DISJOINT_UPWARD_WINDOWS: readonly (readonly number[])[] = [
  [19, 20, 21, 22, 23],
  [14, 15, 16, 17, 18],
  [9, 10, 11, 12, 13],
  [4, 5, 6, 7, 8],
  [0, 1, 2, 3],
];

/** Overlapping windows — a continuous scroll. The graph stays connected. */
function accumulateConnected(): ReturnType<typeof createTurnAccumulator> {
  const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
  const accumulator = createTurnAccumulator(fixture.config, { doc: document });
  fixture.mountWindow([19, 20, 21, 22, 23]);
  accumulator.start();
  for (let start = 18; start >= 0; start -= 1) {
    const window: number[] = [];
    for (let i = start; i < Math.min(start + 5, 24); i += 1) window.push(i);
    fixture.mountWindow(window);
    accumulator.scan();
  }
  return accumulator;
}

function accumulateDisjoint(): ReturnType<typeof createTurnAccumulator> {
  const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
  const accumulator = createTurnAccumulator(fixture.config, { doc: document });
  fixture.mountWindow(DISJOINT_UPWARD_WINDOWS[0]!);
  accumulator.start();
  for (const window of DISJOINT_UPWARD_WINDOWS.slice(1)) {
    fixture.mountWindow(window);
    accumulator.scan();
  }
  return accumulator;
}

describe('turn accumulator — a DISCONNECTED graph scrambles order (LIVE-04)', () => {
  it('emits internally-correct blocks in REVERSE conversation order', () => {
    const accumulator = accumulateDisjoint();
    expect(accumulator.size()).toBe(24);

    const order = accumulator.entries().map((entry) => turnIndexOf(entry.text));

    // Every turn is present — nothing was dropped. Only the ORDER is wrong,
    // which is precisely what makes this failure silent.
    expect([...order].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 24 }, (_, i) => i),
    );

    // The blocks come out newest-first: discovery order, because the clip began
    // at the bottom. The conversation's LAST turns are emitted FIRST.
    expect(order).toEqual([
      19, 20, 21, 22, 23, 14, 15, 16, 17, 18, 9, 10, 11, 12, 13, 4, 5, 6, 7, 8,
      0, 1, 2, 3,
    ]);

    // Each block is INTERNALLY correct. That is why every answer in the live
    // file is a real answer to something — just not to the question above it.
    for (const window of DISJOINT_UPWARD_WINDOWS) {
      const positions = window.map((index) => order.indexOf(index));
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    }
  });

  it('keeps User/Claude alternation in 22 of 23 places — why it looks fine', () => {
    const order = accumulateDisjoint()
      .entries()
      .map((entry) => turnIndexOf(entry.text));

    // ONE same-role adjacency in a whole 24-turn file, at a block boundary. The
    // live clip showed exactly this tell: two consecutive `## User` turns at
    // lines 445/449. Everywhere else the roles alternate convincingly, so a
    // reader — or an LLM consuming the file — gets no warning at all.
    expect(sameRoleAdjacencies(order)).toBe(1);

    // And the very first thing in the file is a turn from the END of the
    // conversation, which is the reported symptom: the file opened with
    // "Summarise everything so far as a decision table".
    expect(order[0]).toBe(19);
    expect(order[0]!).toBeGreaterThan(order[order.length - 1]!);
  });

  it('(B) RULED OUT — reinsert() lays out the order it is handed, unchanged', () => {
    const accumulator = accumulateDisjoint();
    const ordered = accumulator.entries().map((entry) => turnIndexOf(entry.text));

    // The guided finalize sweep has just scrolled back to the BOTTOM, so only
    // the tail window is live when reinsert runs — the exact state the live
    // clip was captured in.
    const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
    fixture.mountWindow([19, 20, 21, 22, 23]);
    accumulator.reinsert(document);

    // Byte for byte the accumulator's order. Placement adds NO scramble of its
    // own: it faithfully reproduces whatever `computeOrder()` decided, so the
    // wrong order in the live file came from the sort, not from placement.
    expect(domTurnTexts().map(turnIndexOf)).toEqual(ordered);
  });

  it('(B) RULED OUT — a CONNECTED graph survives a tail-only live window', () => {
    const accumulator = accumulateConnected();
    expect(accumulator.size()).toBe(24);

    // Sweep scrolled back to the bottom → 19 of 24 turns arrive as clones.
    const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
    fixture.mountWindow([19, 20, 21, 22, 23]);
    accumulator.reinsert(document);
    expect(domTurnTexts().map(turnIndexOf)).toEqual(
      Array.from({ length: 24 }, (_, i) => i),
    );
  });

  it('(B) RULED OUT — a CONNECTED graph survives a MIDDLE live window', () => {
    // The harder placement case: recovered turns belong both ABOVE and BELOW
    // the live set, so the next-live anchor and the previous-clone anchor are
    // both exercised in a single pass.
    const accumulator = accumulateConnected();
    const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
    fixture.mountWindow([10, 11, 12, 13, 14]);
    accumulator.reinsert(document);
    expect(domTurnTexts().map(turnIndexOf)).toEqual(
      Array.from({ length: 24 }, (_, i) => i),
    );
  });
});

// ---------------------------------------------------------------------------
// CONNECTIVITY IS COMPLETENESS (LIVE-04, plan 07.1-09).
// ---------------------------------------------------------------------------
//
// The block above proves the accumulator can emit an order it has no evidence
// for. `componentCount` is what makes that fact READABLE instead of silent: a
// single weakly-connected component means every adjacency in the emitted order
// was actually observed; more than one means the order BETWEEN components is a
// guess, whatever the scroll position says.
//
// It is deliberately NOT a better tie-break. Ordering disconnected components
// by id, DOM position or timestamp is guessing dressed up as evidence, and
// would restore the same silent scramble in a different arrangement.

describe('turn accumulator — weak connectivity (componentCount)', () => {
  it('reports 0 for an empty accumulator and 1 for a single turn', () => {
    const fixture = makeFixture({ totalTurns: 24 });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.unmountAll();
    accumulator.start();
    expect(accumulator.stats().componentCount).toBe(0);

    fixture.mountWindow([7]);
    accumulator.scan();
    expect(accumulator.size()).toBe(1);
    expect(accumulator.stats().componentCount).toBe(1);
  });

  it('reports 1 for a conversation observed through OVERLAPPING windows', () => {
    // The contract the ORDER comment always assumed. Every adjacency was seen,
    // so the topological sort is reconstruction rather than guesswork.
    const accumulator = accumulateConnected();
    expect(accumulator.size()).toBe(24);
    expect(accumulator.stats().componentCount).toBe(1);
  });

  it('reports one component per DISJOINT block', () => {
    const accumulator = accumulateDisjoint();
    expect(accumulator.size()).toBe(24);
    expect(accumulator.stats().componentCount).toBe(
      DISJOINT_UPWARD_WINDOWS.length,
    );
  });

  it('drops back to 1 when a bridging window closes every gap', () => {
    // This is the interaction the guided banner is asking for: the user keeps
    // scrolling, the missing windows mount, and the graph knits together.
    const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountWindow([0, 1, 2]);
    accumulator.start();
    fixture.mountWindow([6, 7, 8]);
    accumulator.scan();
    expect(accumulator.stats().componentCount).toBe(2);

    // One window that overlaps BOTH blocks bridges them in a single scan.
    fixture.mountWindow([2, 3, 4, 5, 6]);
    accumulator.scan();
    expect(accumulator.size()).toBe(9);
    expect(accumulator.stats().componentCount).toBe(1);
  });

  it('is a fully-observed SHORT conversation on its first sample', () => {
    // The over-correction guard (LIVE-05). A short thread that mounts whole is
    // one component immediately — "fail closed" must never decay into
    // "always hold", and a banner that never goes away is its own bug.
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(0, 6);
    accumulator.start();
    expect(accumulator.size()).toBe(6);
    expect(accumulator.stats().componentCount).toBe(1);
  });

  it('recomputes after a scan that adds turns, not just after edges', () => {
    // Cached alongside the order, and invalidated by the same events. A stale
    // count would report "connected" while a new block sat unbridged.
    const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountWindow([0, 1, 2]);
    accumulator.start();
    expect(accumulator.stats().componentCount).toBe(1);

    fixture.mountWindow([10, 11, 12]);
    accumulator.scan();
    expect(accumulator.stats().componentCount).toBe(2);

    fixture.mountWindow([20, 21, 22]);
    accumulator.scan();
    expect(accumulator.stats().componentCount).toBe(3);
  });

  it('counts a saturated-edge graph honestly rather than optimistically', () => {
    // Past `maxEdges` the constraints are DROPPED, so turns really do become
    // unbridged and the order really does degrade. The count must say so —
    // reporting 1 here would hide the degradation the cap causes.
    const fixture = makeFixture({ totalTurns: 12, profile: 'claude' });
    const accumulator = createTurnAccumulator(
      { ...fixture.config, maxEdges: 0 },
      { doc: document },
    );

    fixture.mountRange(0, 12);
    accumulator.start();
    expect(accumulator.size()).toBe(12);
    expect(accumulator.stats().edgesSaturated).toBe(true);
    expect(accumulator.stats().componentCount).toBe(12);
  });
});

// ── LIVE-06 ────────────────────────────────────────────────────────────────
//
// `componentCount` shipped as the completeness gate and then failed to fire on
// the live clip it was written for. This block is why, and it is the reason the
// gate now reads `unjustifiedJunctions` instead.
//
// Connectivity asks whether the graph is in ONE PIECE. What actually has to be
// true is that the graph pins down a TOTAL ORDER — that every adjacent pair in
// the emitted order was observed adjacent. A graph can satisfy the first and
// fail the second, and an upward scroll produces exactly that shape whenever a
// later pair is observed before an earlier one.
describe('turn accumulator — connectivity does not imply a justified order (LIVE-06)', () => {
  it('reports a seam when two roots share a successor', () => {
    const fixture = makeFixture({ totalTurns: 3, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    // Scrolling UP: the LATER pair mounts first, so it is discovered first.
    fixture.mountWindow([1, 2]); // edge turn1 -> turn2
    accumulator.scan();
    fixture.mountWindow([0, 2]); // edge turn0 -> turn2
    accumulator.scan();

    const stats = accumulator.stats();
    // Undirected: turn0 — turn2 — turn1 is a single component...
    expect(stats.componentCount).toBe(1);
    // ...yet turn0 and turn1 are both roots, so one junction in the emitted
    // order was never observed. THIS is the signal the gate needs.
    expect(stats.unjustifiedJunctions).toBeGreaterThan(0);
  });

  it('reports zero seams when every adjacency was observed', () => {
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    // Overlapping windows: each one shares a turn with the last, so every
    // consecutive pair in the conversation is witnessed by some batch.
    fixture.mountWindow([3, 4, 5]);
    accumulator.scan();
    fixture.mountWindow([1, 2, 3]);
    accumulator.scan();
    fixture.mountWindow([0, 1]);
    accumulator.scan();

    const stats = accumulator.stats();
    expect(stats.componentCount).toBe(1);
    expect(stats.unjustifiedJunctions).toBe(0);
  });

  it('LIVE-08: a second reinsert repositions stale clones instead of adopting them', () => {
    // THE BUG THIS PINS, measured live 2026-08-28. The accumulator's order was
    // provably correct — dumped before AND after the sweep — while the saved
    // file was scrambled. The DOM dump explained it:
    //
    //     recovered=0  liveAnchors=5  domMatches=24
    //
    // The call inserted NOTHING, because 19 recovered clones from the previous
    // clip were still in the page. The old code adopted each as an anchor
    // (`anchorEl = spares.shift(); continue;`) WITHOUT repositioning it, so the
    // previous arrangement was inherited and built around. Nothing ever
    // reconciled the document to the order the accumulator had computed.
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountRange(0, 6); // observe the whole thread in order
    accumulator.scan();
    const wanted = accumulator.entries().map((e) => e.text.trim());

    // First clip: only the tail is live, the rest come back as clones.
    fixture.mountWindow([4, 5]);
    expect(accumulator.reinsert(document)).toBeGreaterThan(0);
    const afterFirst = Array.from(
      document.querySelectorAll(FIXTURE_TURN_SELECTOR),
    ).map((el) => (el.textContent ?? '').trim());
    expect(afterFirst).toEqual(wanted);

    // Now scramble the leftovers the way a real page did, WITHOUT clearing
    // them — the previous clip's removal having failed is the precondition.
    const stale = Array.from(
      document.querySelectorAll(`[${'data-clipper-recovered-turn'}]`),
    );
    const parent = stale[0]?.parentNode;
    if (parent) for (const el of stale.slice().reverse()) parent.appendChild(el);
    const scrambled = Array.from(
      document.querySelectorAll(FIXTURE_TURN_SELECTOR),
    ).map((el) => (el.textContent ?? '').trim());
    expect(scrambled).not.toEqual(wanted); // precondition really is broken

    // Second clip: re-insertion must REBUILD, not inherit.
    accumulator.reinsert(document);
    const afterSecond = Array.from(
      document.querySelectorAll(FIXTURE_TURN_SELECTOR),
    ).map((el) => (el.textContent ?? '').trim());
    expect(afterSecond).toEqual(wanted);
  });

  it('LIVE-07: a false adjacency branches the graph and makes the order ambiguous', () => {
    // The live shape: an evicting window mounts turns with a HOLE, so two DOM
    // neighbours that are not conversation neighbours get an edge. That edge is
    // a true precedence and a false adjacency — and it branches the graph.
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountWindow([0, 1, 4, 5]); // hole: 2 and 3 are evicted → false edge 1->4
    accumulator.scan();
    fixture.mountWindow([1, 2, 3]); // the true continuation from 1
    accumulator.scan();

    const stats = accumulator.stats();
    // Connected, and every emitted step has SOME edge behind it...
    expect(stats.componentCount).toBe(1);
    // ...but 1 now has two successors, so Kahn had a choice.
    expect(stats.orderAmbiguous).toBe(true);
  });

  it('LIVE-07: a false adjacency alongside the TRUE chain is not ambiguous', () => {
    // The benign case the gate must NOT fire on. A spanning edge 0->5 next to
    // the full chain 0->1->2->3->4->5 leaves 5 with in-degree 2, so it is not
    // ready until 4 is emitted — exactly one node is ready at every step.
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountWindow([0, 5]); // false adjacency 0->5
    accumulator.scan();
    fixture.mountRange(0, 6); // then the whole thread, in order
    accumulator.scan();

    const stats = accumulator.stats();
    expect(stats.componentCount).toBe(1);
    expect(stats.orderAmbiguous).toBe(false);
  });

  it('reports no seam for a single turn or an empty accumulator', () => {
    const fixture = makeFixture({ totalTurns: 1, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();
    expect(accumulator.stats().unjustifiedJunctions).toBe(0);

    fixture.mountRange(0, 1);
    accumulator.scan();
    expect(accumulator.size()).toBe(1);
    // One turn has no adjacent pair to justify — that is zero seams, not one.
    expect(accumulator.stats().unjustifiedJunctions).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// LIVE-09 — the records ARE the evidence.
//
// `attach()` used to wire the observer as `new Observer(() => { scan(); })`,
// which throws the MutationRecords away and asks the CURRENT DOM instead.
// Observer callbacks arrive as batched microtasks and claude.ai evicts hard, so
// a turn that mounts and unmounts inside one batch is already gone from the
// document by the time `scan()` looks. It was in `record.addedNodes` the whole
// time — the turns are not missed because they never appeared, they appeared,
// we were notified, and we looked in the wrong place.
//
// Measured live 2026-08-28 (WINDOWS #15): a FAST scroll produced a 5-turn file
// out of a 24-turn thread — the opening answer plus the last four turns, with
// turns 2..19 never accumulated, and nothing saying it was partial.
// ---------------------------------------------------------------------------

/** A MutationRecord, structurally — the slice `ingestRecords` reads. */
function mutationRecord(
  added: readonly Node[],
  previousSibling: Node | null = null,
  nextSibling: Node | null = null,
): {
  addedNodes: readonly Node[];
  previousSibling: Node | null;
  nextSibling: Node | null;
} {
  return { addedNodes: added, previousSibling, nextSibling };
}

describe('turn accumulator — record-driven capture (LIVE-09)', () => {
  it('captures a turn that was evicted before the callback ran', () => {
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    // The live failure in miniature: turns mount...
    fixture.mountRange(2, 4);
    const added = Array.from(document.querySelectorAll(FIXTURE_TURN_SELECTOR));
    expect(added).toHaveLength(2);
    // ...and are gone again before the batched callback gets to run.
    fixture.unmountAll();
    expect(document.querySelectorAll(FIXTURE_TURN_SELECTOR)).toHaveLength(0);
    expect(accumulator.scan()).toBe(0); // the live DOM knows nothing

    accumulator.ingestRecords([mutationRecord(added)]);

    expect(accumulator.size()).toBe(2);
    expect(accumulator.entries().map((entry) => entry.text)).toEqual([
      fixture.textOf(2),
      fixture.textOf(3),
    ]);
  });

  it('the observer itself reads its records, not only the live DOM', async () => {
    const fixture = makeFixture({ totalTurns: 12, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(9, 12);
    accumulator.start();
    expect(accumulator.size()).toBe(3);

    // A fast scroll: a whole window mounts and is evicted inside ONE batch.
    fixture.mountRange(4, 7);
    fixture.mountRange(9, 12);
    await flushMutations();

    expect(accumulator.size()).toBe(6);
  });

  it('finds turns NESTED inside an added subtree, not only added turns', () => {
    const fixture = makeFixture({ totalTurns: 4, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountRange(0, 3);
    // React mounts a chunk WRAPPER; the turns are inside it, not the added node.
    const wrapper = document.createElement('div');
    for (const el of Array.from(
      document.querySelectorAll(FIXTURE_TURN_SELECTOR),
    )) {
      wrapper.appendChild(el);
    }
    fixture.unmountAll();
    expect(accumulator.scan()).toBe(0);

    accumulator.ingestRecords([mutationRecord([wrapper])]);
    expect(accumulator.size()).toBe(3);
  });

  it('uses the EXISTING identity path — a re-delivered record adds nothing', () => {
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountRange(1, 4);
    const added = Array.from(document.querySelectorAll(FIXTURE_TURN_SELECTOR));
    fixture.unmountAll();

    accumulator.ingestRecords([mutationRecord(added)]);
    expect(accumulator.size()).toBe(3);
    // The same elements again (WeakMap fast path), then the same CONTENT as
    // fresh elements (content-key path). Neither may fork an entry.
    accumulator.ingestRecords([mutationRecord(added)]);
    expect(accumulator.size()).toBe(3);
    fixture.mountRange(1, 4);
    const remounted = Array.from(
      document.querySelectorAll(FIXTURE_TURN_SELECTOR),
    );
    fixture.unmountAll();
    accumulator.ingestRecords([mutationRecord(remounted)]);
    expect(accumulator.size()).toBe(3);
  });

  it('bridges records by previousSibling — the adjacency that survives eviction', () => {
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountRange(0, 4);
    const live = Array.from(document.querySelectorAll(FIXTURE_TURN_SELECTOR));
    fixture.unmountAll();

    // Delivered as four separate records, exactly as four appendChild calls do,
    // each carrying the node it was inserted after.
    accumulator.ingestRecords([
      mutationRecord([live[0]!]),
      mutationRecord([live[1]!], live[0]!),
      mutationRecord([live[2]!], live[1]!),
      mutationRecord([live[3]!], live[2]!),
    ]);

    expect(accumulator.size()).toBe(4);
    expect(accumulator.entries().map((entry) => entry.text)).toEqual([
      fixture.textOf(0),
      fixture.textOf(1),
      fixture.textOf(2),
      fixture.textOf(3),
    ]);
    // Every junction observed: the sibling links are real adjacency evidence.
    expect(accumulator.stats().unjustifiedJunctions).toBe(0);
  });

  it('records NO edge across records whose siblings resolve to nothing', () => {
    const fixture = makeFixture({ totalTurns: 8, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountRange(0, 1);
    const head = Array.from(document.querySelectorAll(FIXTURE_TURN_SELECTOR));
    fixture.unmountAll();
    fixture.mountRange(6, 8);
    const tail = Array.from(document.querySelectorAll(FIXTURE_TURN_SELECTOR));
    fixture.unmountAll();

    // Two unrelated records, no sibling evidence between them. A guessed edge
    // here is exactly the false adjacency that welded head to tail live.
    accumulator.ingestRecords([mutationRecord(head), mutationRecord(tail)]);

    expect(accumulator.size()).toBe(3);
    expect(accumulator.stats().componentCount).toBe(2);
  });

  it('ignores our own recovered clones and non-element nodes', () => {
    const fixture = makeFixture({ totalTurns: 4, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountRange(0, 2);
    const added = Array.from(document.querySelectorAll(FIXTURE_TURN_SELECTOR));
    added[1]!.setAttribute(RECOVERED_TURN_ATTR, '');
    fixture.unmountAll();

    accumulator.ingestRecords([
      mutationRecord([document.createTextNode('noise'), ...added]),
    ]);

    expect(accumulator.size()).toBe(1);
  });

  it('a manual scan() still works unchanged — the record path is additive', () => {
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountRange(0, 3);
    expect(accumulator.scan()).toBe(3);
    fixture.mountRange(3, 6);
    expect(accumulator.scan()).toBe(6);
    expect(accumulator.entries().map((entry) => entry.text)).toEqual(
      fixture.expectedTexts(),
    );
  });
});

// ---------------------------------------------------------------------------
// LIVE-10 — a jump is a seam.
//
// The five turns that survived the live fast scroll formed a CLEAN chain: one
// component, zero seams, unambiguous. Every completeness gate passed, correctly
// by its own definition. "At the top with a stable count" means no more turns
// are arriving RIGHT NOW; it has never meant "I have them all".
//
// The missing signal is COVERAGE. Two consecutive censuses that share no turn
// prove the user scrolled past content nobody ever saw, and any edge later
// recorded across that boundary is a false adjacency rather than evidence.
// ---------------------------------------------------------------------------

describe('turn accumulator — a jump past content is a seam (LIVE-10)', () => {
  it('catches the welded head+tail clip that read as complete', () => {
    const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountWindow([20, 21, 22, 23]); // where a clip starts: the tail
    accumulator.scan();
    fixture.mountWindow([0]); // a FAST scroll lands at the top...
    accumulator.scan(); // ...sharing NO turn with the last census
    fixture.mountWindow([0, 20, 21, 22, 23]); // a brief co-mount welds them
    accumulator.scan();

    const stats = accumulator.stats();
    expect(stats.jumps).toBe(1);

    // The exact shape that shipped a 5-turn file as a whole conversation:
    // every pre-existing gate is satisfied.
    expect(stats.componentCount).toBe(1);
    expect(stats.orderAmbiguous).toBe(false);

    // And it no longer reads as complete.
    expect(stats.unjustifiedJunctions).toBeGreaterThan(0);
  });

  it('a contiguous scroll records no jump and still completes', () => {
    const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 2).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }

    const stats = accumulator.stats();
    expect(stats.jumps).toBe(0);
    expect(accumulator.size()).toBe(24);
    expect(stats.componentCount).toBe(1);
    expect(stats.unjustifiedJunctions).toBe(0);
    expect(stats.orderAmbiguous).toBe(false);
    expect(accumulator.entries().map((entry) => entry.text)).toEqual(
      fixture.expectedTexts(),
    );
  });

  it('an empty window between two overlapping ones is not a jump', () => {
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountRange(0, 3);
    accumulator.scan();
    fixture.unmountAll(); // claude evicting to nothing mid-navigation
    accumulator.scan();
    fixture.mountRange(2, 5); // still overlaps the last census that saw anything
    accumulator.scan();

    expect(accumulator.stats().jumps).toBe(0);
  });

  it('a record batch is a DELTA, not a census — it cannot prove a jump', () => {
    // Records carry only what CHANGED. Two consecutive deltas legitimately
    // share no turn during a perfectly contiguous slow scroll, so treating one
    // as a discontinuity would hold every well-behaved clip for ever.
    const fixture = makeFixture({ totalTurns: 6, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountRange(0, 3);
    accumulator.scan();
    fixture.mountRange(3, 6);
    const added = Array.from(document.querySelectorAll(FIXTURE_TURN_SELECTOR));
    accumulator.ingestRecords([mutationRecord(added)]);

    expect(accumulator.size()).toBe(6);
    expect(accumulator.stats().jumps).toBe(0);
  });

  it('a jump HEALS when the user scrolls back over the gap', () => {
    // Holding must not be a dead end. The banner asks the user to scroll the
    // gap shut, and scrolling it shut is what mounts the bridging windows — so
    // once the boundary is spanned by real turns it must stop counting.
    const fixture = makeFixture({ totalTurns: 8, profile: 'claude' });
    const accumulator = createTurnAccumulator(fixture.config, { doc: document });
    accumulator.start();

    fixture.mountWindow([6, 7]);
    accumulator.scan();
    fixture.mountWindow([0]); // jumped past 1..5
    accumulator.scan();
    fixture.mountWindow([0, 6, 7]); // welded
    accumulator.scan();
    expect(accumulator.stats().unjustifiedJunctions).toBeGreaterThan(0);

    // Now the user scrolls back over the gap, slowly and upward — the motion
    // the banner asks for, and the one the guided flow is built around.
    for (const window of [
      [5, 6, 7],
      [4, 5, 6],
      [3, 4, 5],
      [2, 3, 4],
      [1, 2, 3],
      [0, 1, 2],
    ]) {
      fixture.mountWindow(window);
      accumulator.scan();
    }

    expect(accumulator.size()).toBe(8);
    expect(accumulator.entries().map((entry) => entry.text)).toEqual(
      fixture.expectedTexts(),
    );
    // The jump was real and is still reported; the SEAM it created is gone,
    // because the boundary is no longer an adjacency in the emitted order.
    expect(accumulator.stats().jumps).toBe(1);
    expect(accumulator.stats().unjustifiedJunctions).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// THE FAST-SCROLL HARNESS — what record-driven capture actually bought.
//
// Measured live 2026-08-28 (WINDOWS #14/#15): a SLOW scroll of a 24-turn
// claude.ai thread produced 24/24 with every question beside its own answer,
// while a FAST scroll of the same thread produced 5 turns. Both numbers are
// baselines now, not aspirations, and this section pins them.
//
// The difference between the two is the OBSERVER BATCH. Scrolling slowly, one
// window mounts per callback and the document still holds it when the callback
// runs. Scrolling fast, several windows mount and evict inside ONE batch, and
// the document holds only the last of them — so a DOM census sees a fraction of
// what went past, while the records carry all of it.
// ---------------------------------------------------------------------------

/** How the accumulator is told about a batch. */
type Delivery = 'records' | 'dom-only';

/**
 * Deliver ONE observer batch.
 *
 * `windows` all mount before the callback runs, so only the LAST is still in
 * the document when it does — that is what "fast" means here. The records are
 * built the way a real `appendChild` sequence builds them: one per turn,
 * carrying the turn it was inserted after.
 *
 * `'dom-only'` is the pre-LIVE-09 behaviour — `new Observer(() => { scan(); })`
 * — kept so the harness measures the DIFFERENCE rather than asserting a number
 * with nothing to compare it to.
 */
function deliverBatch(
  fixture: PaginatingFixture,
  accumulator: ReturnType<typeof createTurnAccumulator>,
  windows: readonly (readonly number[])[],
  delivery: Delivery,
): void {
  const records: ReturnType<typeof mutationRecord>[] = [];
  for (const window of windows) {
    fixture.mountWindow(window);
    const mounted = Array.from(document.querySelectorAll(FIXTURE_TURN_SELECTOR));
    for (let i = 0; i < mounted.length; i += 1) {
      records.push(
        mutationRecord([mounted[i]!], i > 0 ? mounted[i - 1]! : null),
      );
    }
  }
  if (delivery === 'records') accumulator.ingestRecords(records);
  accumulator.scan();
}

/** Upward windows of `size`, moving `step` turns at a time. Bottom first. */
function scrollWindows(total: number, size: number, step: number): number[][] {
  const windows: number[][] = [];
  for (let start = total - size; ; start -= step) {
    const from = Math.max(0, start);
    const window: number[] = [];
    for (let i = from; i < Math.min(from + size, total); i += 1) window.push(i);
    windows.push(window);
    if (from === 0) break;
  }
  return windows;
}

/** Split a window schedule into batches of `perBatch` — the "fast" knob. */
function inBatches<T>(items: readonly T[], perBatch: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += perBatch) {
    batches.push(items.slice(i, i + perBatch));
  }
  return batches;
}

function runScroll(
  windows: readonly (readonly number[])[],
  perBatch: number,
  delivery: Delivery,
): { accumulator: ReturnType<typeof createTurnAccumulator>; fixture: PaginatingFixture } {
  const fixture = makeFixture({ totalTurns: 24, profile: 'claude' });
  const accumulator = createTurnAccumulator(fixture.config, { doc: document });
  accumulator.start();
  for (const batch of inBatches(windows, perBatch)) {
    deliverBatch(fixture, accumulator, batch, delivery);
  }
  return { accumulator, fixture };
}

describe('turn accumulator — fast-scroll capture rate', () => {
  // Windows overlapping by ONE turn: the shape a real evicting window produces
  // when the user is moving quickly but not teleporting. The overlap is what
  // lets the blocks be ORDERED; without it they can only be COLLECTED.
  const OVERLAPPING = scrollWindows(24, 5, 4);
  // Windows that share nothing at all: the user flings the scrollbar.
  const DISJOINT = scrollWindows(24, 4, 4);

  it('DOM-only delivery loses most of a fast scroll — the measured 2026-08-28 bug', () => {
    // 3 windows per batch: 15 turns go past between callbacks and only the
    // last 5 are still mounted when one runs. This is the shape that produced
    // a 5-turn file out of a 24-turn thread.
    const { accumulator } = runScroll(OVERLAPPING, 3, 'dom-only');
    expect(accumulator.size()).toBe(10);
  });

  it('record-driven delivery captures the whole thread, in order', () => {
    const { accumulator, fixture } = runScroll(OVERLAPPING, 3, 'records');

    // THE NUMBER. 24 of 24 — up from the 10 above, on the identical schedule.
    expect(accumulator.size()).toBe(24);

    // And the one-turn overlap is enough to reconstruct the conversation: the
    // shared turn is the same ENTRY in both windows, so the two chains join.
    const stats = accumulator.stats();
    expect(stats.componentCount).toBe(1);
    expect(stats.unjustifiedJunctions).toBe(0);
    expect(stats.orderAmbiguous).toBe(false);
    expect(accumulator.entries().map((entry) => entry.text)).toEqual(
      fixture.expectedTexts(),
    );
  });

  it('a DISJOINT fling is collected but NOT orderable — and says so', () => {
    // The honest residue. Windows that share no turn give the accumulator no
    // way to know how the blocks fit together, so it collects everything and
    // refuses to claim an order. Nothing here is guessed, and the guided flow
    // will not call this complete.
    const domOnly = runScroll(DISJOINT, 3, 'dom-only').accumulator;
    expect(domOnly.size()).toBe(8);

    const { accumulator } = runScroll(DISJOINT, 3, 'records');
    expect(accumulator.size()).toBe(24); // every turn kept...
    const stats = accumulator.stats();
    expect(stats.componentCount).toBeGreaterThan(1); // ...and the gap declared
    expect(stats.unjustifiedJunctions).toBeGreaterThan(0);
  });

  it('SLOW scroll is unchanged: every turn, in order, with nothing flagged', () => {
    // The 2026-08-28 measured baseline — 24 turns, every question beside its
    // own answer. Any change that improves fast scrolling at the expense of
    // this is a regression, whatever else it buys.
    const { accumulator, fixture } = runScroll(OVERLAPPING, 1, 'records');

    expect(accumulator.size()).toBe(24);
    expect(accumulator.entries().map((entry) => entry.text)).toEqual(
      fixture.expectedTexts(),
    );
    const stats = accumulator.stats();
    expect(stats.componentCount).toBe(1);
    expect(stats.unjustifiedJunctions).toBe(0);
    expect(stats.orderAmbiguous).toBe(false);
    expect(stats.jumps).toBe(0);
    expect(stats.nestedRejected).toBe(0);
  });

  it('SLOW scroll through the DOM alone is unchanged too', () => {
    // The record path is additive: it must not be load-bearing for the case
    // that already worked, or a future failure in it would take the slow path
    // down with it.
    const { accumulator, fixture } = runScroll(OVERLAPPING, 1, 'dom-only');

    expect(accumulator.size()).toBe(24);
    expect(accumulator.entries().map((entry) => entry.text)).toEqual(
      fixture.expectedTexts(),
    );
    expect(accumulator.stats().unjustifiedJunctions).toBe(0);
    expect(accumulator.stats().jumps).toBe(0);
  });
});
