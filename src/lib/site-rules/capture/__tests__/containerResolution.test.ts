// @vitest-environment happy-dom
//
// Phase 07.1 plan 08 — LIVE-01: the resolved scroll container must CONTAIN a turn.
//
// WHAT BROKE IN THE REAL WORLD (2026-08-27, signed-in Chrome, after this phase
// had passed every automated gate):
//   `CLAUDE_CAPTURE_CONFIG.containerSelectors[0]` is
//   `div.overflow-y-auto[class*="flex"]`. On today's claude.ai that matches
//   `div.dframe-nav-scroll.relative.flex` — the LEFT SIDEBAR's
//   conversation-list scroller. `querySelector` returns the first match in
//   document order and the sidebar precedes the thread, so the STRICT selector
//   pass returned the sidebar and the ancestor walk — which finds the correct
//   scroller at hop 11, range 20696 — never ran.
//
//   Everything the user saw followed from that: the completeness predicate
//   measured the sidebar (scrollTop 0, never changes when you scroll the
//   CONVERSATION), so the at-top window was trivially stable, `TOP_STABLE_MS`
//   elapsed, and finalize fired ~1.5s after the banner with 5 of 24 turns and
//   no partial marker. The finalize sweep then ran against that same sidebar
//   and clicked its "View all conversations" button, navigating the page to
//   /chats mid-clip.
//
// WHY THE FIXTURES BELOW LOOK LIKE THIS:
//   Every geometry number and every class name is transcribed from
//   `.planning/debug/claude-app-page-wrong-scroll-container.md`, which recorded
//   them from the live pages. They are not invented. A fixture built from
//   guesses would prove nothing about the bug that actually shipped.
//
// WHY THIS TESTS AN INVARIANT AND NOT A SELECTOR LIST:
//   The `dframe-*` names are themselves evidence that claude.ai already
//   redesigned once underneath these selectors. Re-ordering or tightening the
//   allow-list against today's names buys one redesign. The invariant — the
//   conversation scroller is BY DEFINITION an ancestor of the turns, and a
//   sidebar never is — makes the whole bug class unrepresentable no matter what
//   claude.ai renames next.
//
// CR-02 tested provenance against the DOCUMENT (`container !==
// scrollingElement && container !== documentElement`). The sidebar is neither,
// so it sailed through. `measured` must also test whether the element is the
// THREAD, which is what the last describe block pins.

import { describe, it, expect, beforeEach } from 'vitest';
import {
  resolveScrollContainer,
  resolveScrollContainerDetailed,
} from '../scrollCapture';
import { CLAUDE_CAPTURE_CONFIG } from '../claude';
import { CHATGPT_CAPTURE_CONFIG } from '../chatgpt';

// ---------------------------------------------------------------------------
// Geometry helper — happy-dom reports 0 for every layout metric, so the numbers
// that decide `isRealScroller` have to be installed explicitly.
// ---------------------------------------------------------------------------

function geom(el: Element, scrollHeight: number, clientHeight: number): void {
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    get: () => scrollHeight,
  });
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    get: () => clientHeight,
  });
}

function div(className: string): HTMLElement {
  const el = document.createElement('div');
  if (className) el.className = className;
  return el;
}

// ---------------------------------------------------------------------------
// The MEASURED claude.ai shape.
//
//   div.dframe-nav-scroll.relative.flex      SIDEBAR  range   625  overflow auto
//   div.overflow-y-auto.overflow-x-hidden    THREAD   range 20696  overflow auto
//     main.dframe-content                             range     0
//       div.dframe-pane-scroller.flex-1.min-h-0       range     0  overflow auto
//         …wrappers…
//           [data-testid="user-message"] / ["assistant-message"]
//
// The sidebar is FIRST in document order and holds no turns — exactly the
// arrangement that produced the live failure.
// ---------------------------------------------------------------------------

interface ClaudePage {
  sidebar: HTMLElement;
  threadScroller: HTMLElement;
  paneScroller: HTMLElement;
  mainEl: HTMLElement;
}

function buildClaudePage(): ClaudePage {
  document.body.innerHTML = '';

  // --- the sidebar, first in document order, no turns inside it ---
  const sidebar = div('dframe-nav-scroll relative flex overflow-y-auto');
  sidebar.style.overflowY = 'auto';
  for (let i = 0; i < 29; i += 1) {
    const a = document.createElement('a');
    a.setAttribute('href', `/chat/prior-${i}`);
    a.textContent = `Prior conversation ${i}`;
    sidebar.appendChild(a);
  }
  // The control the sweep clicked, which navigated the page to /chats.
  const viewAll = document.createElement('button');
  viewAll.textContent = 'View all conversations';
  sidebar.appendChild(viewAll);
  document.body.appendChild(sidebar);

  // --- the thread, second in document order ---
  const threadScroller = div('overflow-y-auto overflow-x-hidden');
  threadScroller.style.overflowY = 'auto';

  const mainEl = document.createElement('main');
  mainEl.className = 'dframe-content';

  const paneScroller = div('dframe-pane-scroller flex-1 min-h-0 overflow-y-auto');
  paneScroller.style.overflowY = 'auto';

  const wrapperA = div('h-full');
  const wrapperB = div('flex flex-col');

  const userTurn = div('');
  userTurn.setAttribute('data-testid', 'user-message');
  userTurn.textContent = 'What is the invariant?';

  const assistantTurn = div('font-claude-response');
  assistantTurn.setAttribute('data-testid', 'assistant-message');
  assistantTurn.textContent = 'The scroller contains the turns.';

  wrapperB.appendChild(userTurn);
  wrapperB.appendChild(assistantTurn);
  wrapperA.appendChild(wrapperB);
  paneScroller.appendChild(wrapperA);
  mainEl.appendChild(paneScroller);
  threadScroller.appendChild(mainEl);
  document.body.appendChild(threadScroller);

  geom(sidebar, 1225, 600); // range 625 — a REAL scroller, and turnless
  geom(threadScroller, 21696, 1000); // range 20696 — the correct one
  geom(mainEl, 800, 800); // range 0
  geom(paneScroller, 800, 800); // range 0
  geom(wrapperA, 800, 800);
  geom(wrapperB, 800, 800);

  return { sidebar, threadScroller, paneScroller, mainEl };
}

// ---------------------------------------------------------------------------
// The MEASURED chatgpt.com shape — the CONTROL.
//
// None of its four selectors yields a real scroller (`main` overflows by
// 20,964px with `overflow-y: visible`), so resolution already falls through to
// the ancestor walk and lands on the right element. This must not change.
// ---------------------------------------------------------------------------

interface ChatgptPage {
  scroller: HTMLElement;
  mainEl: HTMLElement;
}

function buildChatgptPage(): ChatgptPage {
  document.body.innerHTML = '';

  const scroller = div('@w-sm/main');
  scroller.style.overflowY = 'auto';

  const mainEl = document.createElement('main');
  mainEl.style.overflowY = 'visible';

  const wrapper = div('flex min-h-0 grow');
  wrapper.style.overflowY = 'visible';

  for (let i = 0; i < 3; i += 1) {
    const turn = document.createElement('article');
    turn.setAttribute('data-testid', `conversation-turn-${i}`);
    turn.textContent = `turn ${i}`;
    wrapper.appendChild(turn);
  }

  mainEl.appendChild(wrapper);
  scroller.appendChild(mainEl);
  document.body.appendChild(scroller);

  geom(wrapper, 28992, 28929); // 63px of slack — a wrapper, not a scroller
  geom(mainEl, 22230, 1266); // range 20964, but overflow-y: visible
  geom(scroller, 22282, 1318); // range 20964, overflow-y: auto ← correct

  return { scroller, mainEl };
}

// ---------------------------------------------------------------------------

describe('resolveScrollContainerDetailed — claude.ai (LIVE-01)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('resolves the THREAD scroller, not the sidebar that precedes it', () => {
    const page = buildClaudePage();

    const resolved = resolveScrollContainerDetailed(
      CLAUDE_CAPTURE_CONFIG,
      document,
    );

    expect(resolved.container).toBe(page.threadScroller);
    expect(resolved.container).not.toBe(page.sidebar);
    expect(resolved.measured).toBe(true);
  });

  it('never selects a real scroller that holds no turns', () => {
    const page = buildClaudePage();

    // The sidebar genuinely scrolls (range 625 > MIN_SCROLL_RANGE) and is the
    // FIRST match of `containerSelectors[0]`. Being a real scroller is not
    // enough — it has to be the conversation's.
    const container = resolveScrollContainer(CLAUDE_CAPTURE_CONFIG, document);
    expect(container).not.toBe(page.sidebar);
    expect(container.contains(document.querySelector('[data-testid="user-message"]'))).toBe(
      true,
    );
  });

  it('falls back to the document rather than take the sidebar (fail closed)', () => {
    // The redesign case: the sidebar still matches `containerSelectors[0]` and
    // still genuinely scrolls, but NOTHING that holds the conversation matches
    // any selector or scrolls any more. CR-02's provenance test would have
    // called the sidebar `measured` — it is neither `scrollingElement` nor
    // `documentElement` — and the guided path would have failed OPEN on it.
    //
    // The only acceptable answer here is the document fallback with
    // `measured: false`: we did not find this page's conversation scroller, and
    // saying so is what makes the guided path hold instead of finalizing.
    document.body.innerHTML = '';

    const sidebar = div('dframe-nav-scroll relative flex overflow-y-auto');
    sidebar.style.overflowY = 'auto';
    const viewAll = document.createElement('button');
    viewAll.textContent = 'View all conversations';
    sidebar.appendChild(viewAll);
    document.body.appendChild(sidebar);
    geom(sidebar, 1225, 600); // range 625 — a real scroller, and turnless

    // The thread, renamed past every selector and with no scrollable ancestor.
    const thread = div('dframe-thread-v2');
    const turn = div('font-claude-response');
    turn.textContent = 'Hello';
    thread.appendChild(turn);
    document.body.appendChild(thread);

    const resolved = resolveScrollContainerDetailed(
      CLAUDE_CAPTURE_CONFIG,
      document,
    );

    expect(resolved.container).not.toBe(sidebar);
    expect(resolved.measured).toBe(false);
  });

  it('falls back INSIDE the thread, never sideways into the sidebar', () => {
    // When nothing scrolls, the last-resort branch still returns a selector
    // match — and containment is what keeps that match inside the conversation
    // instead of landing on the sidebar. That is the property pinned here.
    //
    // HONEST LIMIT OF THIS ASSERTION, do not read more into it than it says.
    // The element returned below has range 0 and reports `measured: true`, so
    // `stepCompleteness` clause (a) (`scrollRange <= MIN_SCROLL_RANGE`) will
    // call the conversation COMPLETE on the first sample. That is correct for a
    // genuinely short thread — which is exactly the case CR-02's note says must
    // keep working — and it would be wrong if the page's real scroller existed
    // but sat more than ANCESTOR_WALK_LIMIT (24) hops above the first turn, so
    // the walk never reached it. `measured` cannot separate those two: both are
    // "a zero-range element that really does contain the conversation".
    //
    // The live claude.ai scroller is at hop 11, so there is ~2x headroom today.
    // Recorded as a residual risk in deferred-items.md rather than papered over
    // here; narrowing it means revisiting the walk limit, not this test.
    const page = buildClaudePage();
    geom(page.threadScroller, 800, 800); // the real scroller loses its range

    const resolved = resolveScrollContainerDetailed(
      CLAUDE_CAPTURE_CONFIG,
      document,
    );

    expect(resolved.container).not.toBe(page.sidebar);
    expect(page.threadScroller.contains(resolved.container)).toBe(true);
  });
});

describe('resolveScrollContainerDetailed — chatgpt.com (control, must not regress)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('still reaches the correct ancestor scroller', () => {
    const page = buildChatgptPage();

    const resolved = resolveScrollContainerDetailed(
      CHATGPT_CAPTURE_CONFIG,
      document,
    );

    expect(resolved.container).toBe(page.scroller);
    expect(resolved.container).not.toBe(page.mainEl);
    expect(resolved.measured).toBe(true);
  });
});

describe('resolveScrollContainerDetailed — pages with no turns at all', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('does not throw on an empty document and reports measured false', () => {
    const resolved = resolveScrollContainerDetailed(
      CLAUDE_CAPTURE_CONFIG,
      document,
    );
    expect(resolved.container).toBeTruthy();
    expect(resolved.measured).toBe(false);
  });

  it('keeps today’s behaviour when a scroller exists but the page has no turns', () => {
    // No turn anywhere means there is nothing to test containment against, so
    // the invariant must abstain rather than reject every candidate. `runScroll
    // Capture` already short-circuits such a page with `stopReason: 'no-turns'`.
    const lone = div('overflow-y-auto flex');
    lone.style.overflowY = 'auto';
    document.body.appendChild(lone);
    geom(lone, 5000, 1000);

    expect(() =>
      resolveScrollContainerDetailed(CLAUDE_CAPTURE_CONFIG, document),
    ).not.toThrow();
    expect(resolveScrollContainer(CLAUDE_CAPTURE_CONFIG, document)).toBe(lone);
  });
});
