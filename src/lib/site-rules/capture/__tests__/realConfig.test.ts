// @vitest-environment happy-dom
//
// Phase 07.1 plan 05 — the accumulator driven by the SHIPPED per-site configs.
//
// THE ONE THING THIS FILE PROVES:
//   The real `CLAUDE_CAPTURE_CONFIG` and the real `CHATGPT_CAPTURE_CONFIG`,
//   imported and used exactly as the content script uses them, reconstruct a
//   24-turn conversation as 24 turns — on the DOM SHAPES those configs actually
//   meet, including the nested one.
//
// WHY IT EXISTS (WR-08, and the reason CR-01 shipped green):
//   Every one of the 21 tests in `accumulator.test.ts` runs against
//   `FIXTURE_TURN_SELECTOR = 'article.conversation-turn'` — flat, exactly one
//   match per turn, never nested. That harness structurally CANNOT express a
//   selector whose matches contain each other, which is precisely the shape
//   `CLAUDE_CAPTURE_CONFIG` produces: `.font-claude-message` is the thread
//   WRAPPER (this repo says so at `claude.ts:16` and `turnIdentity.ts:145`), so
//   the accumulator counted the whole window as a turn, cloned it, and
//   re-inserted it. Measured before the fix: 32 entries for a 24-turn thread,
//   8 of them phantom whole-window blocks sorted FIRST, and 49 selector matches
//   in the DOM after re-insertion.
//
//   So: no selector literal is hand-copied into this file. Every probe reads the
//   SHIPPED config by import. A test that pastes its own selector re-creates the
//   exact blind spot that let CR-01 through.
//
// WHY THE FIXTURES LIVE HERE AND NOT IN `paginatingFixture.ts`:
//   That builder emits ONE flat shape and is shared by the plan-01 suite; the
//   claude-shaped builders below are a different DOM contract (a wrapper that
//   contains its turns, and the wrapper-less `claude-long.html` variant). Plan
//   05's file boundary does not include `paginatingFixture.ts`, so they are
//   local. The chatgpt control needs no new fixture at all — the existing
//   paginating fixture with `misleadingTestids: true` emits exactly the
//   `[data-testid^="conversation-turn"]` markup the shipped chatgpt config
//   selects on, which is what makes it an honest control rather than a mock.

import { describe, it, expect, beforeEach } from 'vitest';
import { createTurnAccumulator } from '../accumulator';
import { clickExpandControls } from '../scrollCapture';
import { normalizeTurnText } from '../turnIdentity';
import { CLAUDE_CAPTURE_CONFIG } from '../claude';
import { CHATGPT_CAPTURE_CONFIG } from '../chatgpt';
import { GEMINI_CAPTURE_CONFIG } from '../gemini';
import { createPaginatingFixture } from './paginatingFixture';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * The scope handed to `clickExpandControls` in this file.
 *
 * These suites probe the ROLE-based and PATTERN-based guards (LIVE-02, LIVE-18),
 * not containment, so they deliberately declare the whole body in scope: an
 * out-of-thread element would otherwise be refused for the wrong reason and the
 * guard under test would never run. Containment itself is proven separately, in
 * `capture.test.ts` (T-07.1-30) — and the two must stay separate, or a
 * regression in either guard could hide behind the other.
 */
function wholeBody(): { container: Element; measured: boolean } {
  return { container: document.body, measured: true };
}

/**
 * The windows an UPWARD scroll produces: the tail first, then progressively
 * older chunks, each overlapping the last. Same construction as
 * `accumulator.test.ts` — overlap is what gives the topological sort its
 * bridging edges, and a window that slides by 1 is claude's measured behaviour.
 */
function upwardWindows(totalTurns: number, size: number, step: number): number[][] {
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

/**
 * Matches of `selector` that do NOT contain another match — i.e. what a correct
 * accumulator considers a turn.
 *
 * Counting LEAVES rather than raw matches is deliberate: it stays honest
 * whether or not a wrapper class is present in the selector, and it still
 * catches the CR-01 damage, because a re-inserted wrapper CLONE carries the
 * recovered-turn marker only on its root — its nested turn elements are ordinary
 * matches and show up here as duplicates of turns that are already present.
 */
function leafMatches(selector: string): Element[] {
  const all = Array.from(document.querySelectorAll(selector));
  return all.filter(
    (el) => !all.some((other) => other !== el && el.contains(other)),
  );
}

function leafTexts(selector: string): string[] {
  return leafMatches(selector).map((el) => normalizeTurnText(el.textContent));
}

function conversationTexts(totalTurns: number): string[] {
  const texts: string[] = [];
  for (let i = 0; i < totalTurns; i += 1) {
    texts.push(
      i % 2 === 0
        ? `Question number ${i + 1}: what happens next?`
        : `Answer number ${i + 1}. Here is the reasoning, at some length.`,
    );
  }
  return texts;
}

/** No accumulated turn may be a container of another one. */
function expectNoNestedTexts(texts: readonly string[]): void {
  for (const outer of texts) {
    for (const inner of texts) {
      if (outer === inner) continue;
      expect(
        outer.includes(inner),
        `an accumulated turn CONTAINS another turn — that is a wrapper, not a turn:\n  outer: ${outer.slice(0, 120)}…\n  inner: ${inner.slice(0, 120)}…`,
      ).toBe(false);
    }
  }
}

// ---------------------------------------------------------------------------
// claude.ai DOM fixtures — the two variants `claude.ts` has to serve at once
// ---------------------------------------------------------------------------

/**
 * `wrapper` — the shape of `__tests__/site-rules/__fixtures__/claude.html`:
 *   a single `.font-claude-message` thread wrapper CONTAINING the per-turn
 *   elements. This is the shape that breaks a naive accumulator.
 *
 * `long` — the shape of `__tests__/site-rules/__fixtures__/claude-long.html`:
 *   per-turn `[data-testid="user-message"]` and `.font-claude-response`
 *   siblings, NO wrapper and NO assistant testid. This is the variant a
 *   wrapper-only selector returned `stopReason: 'no-turns'` on, and it is why
 *   CR-01 cannot be fixed by deleting a class and walking away.
 */
type ClaudeVariant = 'wrapper' | 'long';

interface ClaudeFixture {
  readonly totalTurns: number;
  mountWindow(indices: readonly number[]): void;
  mountRange(start: number, end: number): void;
  expectedTexts(): string[];
  mountedCount(): number;
}

function createClaudeFixture(
  doc: Document,
  variant: ClaudeVariant,
  totalTurns = 24,
): ClaudeFixture {
  const texts = conversationTexts(totalTurns);

  doc.body.textContent = '';
  const main = doc.createElement('main');
  const scroller = doc.createElement('div');
  // Matches `CLAUDE_CAPTURE_CONFIG.containerSelectors[0]`.
  scroller.className = 'overflow-y-auto flex flex-col';
  main.appendChild(scroller);
  doc.body.appendChild(main);

  let generation = 0;
  let mounted: number[] = [];

  /** Every render builds BRAND NEW elements — an evicting window does. */
  function buildTurn(index: number): Element {
    const el = doc.createElement('div');
    if (index % 2 === 0) {
      el.setAttribute('data-testid', 'user-message');
    } else if (variant === 'wrapper') {
      // The wrapper variant carries both data-testid values, as claude.html does.
      el.setAttribute('data-testid', 'assistant-message');
      el.className = 'font-claude-response';
    } else {
      el.className = 'font-claude-response';
    }
    // React churn: a hashed utility class that changes every render, so nothing
    // can pass by element identity or by attribute stability.
    el.setAttribute('data-render', String(generation));
    const paragraph = doc.createElement('p');
    paragraph.textContent = texts[index]!;
    el.appendChild(paragraph);
    return el;
  }

  function render(): void {
    generation += 1;
    scroller.textContent = '';
    if (variant === 'wrapper') {
      const wrapper = doc.createElement('div');
      wrapper.className = 'font-claude-message';
      for (const index of mounted) wrapper.appendChild(buildTurn(index));
      scroller.appendChild(wrapper);
    } else {
      for (const index of mounted) scroller.appendChild(buildTurn(index));
    }
  }

  return {
    totalTurns,
    mountWindow(indices: readonly number[]): void {
      mounted = indices
        .filter((i) => i >= 0 && i < totalTurns)
        .slice()
        .sort((a, b) => a - b);
      render();
    },
    mountRange(start: number, end: number): void {
      const indices: number[] = [];
      for (let i = Math.max(0, start); i < Math.min(end, totalTurns); i += 1) {
        indices.push(i);
      }
      mounted = indices;
      render();
    },
    expectedTexts: () => texts.slice(),
    mountedCount: () => mounted.length,
  };
}

beforeEach(() => {
  document.body.textContent = '';
});

// ---------------------------------------------------------------------------
// CR-01 — the probe that reproduces the defect, driven by the SHIPPED config
// ---------------------------------------------------------------------------

describe('accumulator × the shipped CLAUDE_CAPTURE_CONFIG', () => {
  it('reconstructs 24 turns from an evicting window on the NESTED wrapper DOM', () => {
    const fixture = createClaudeFixture(document, 'wrapper', 24);
    const accumulator = createTurnAccumulator(CLAUDE_CAPTURE_CONFIG, {
      doc: document,
    });

    // The page as the user finds it: the tail of the thread, nothing above it.
    fixture.mountRange(19, 24);
    accumulator.start();

    // claude's window is pinned at ~5 turns and evicts while it mounts.
    for (const window of upwardWindows(24, 5, 1).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
      expect(fixture.mountedCount()).toBeLessThanOrEqual(5);
    }

    // 32 before the fix: 24 real turns + 8 phantom whole-window wrapper blocks.
    expect(accumulator.size()).toBe(24);

    const accumulated = accumulator.entries().map((entry) => entry.text);
    expect(accumulated).toEqual(fixture.expectedTexts());
    expectNoNestedTexts(accumulated);
  });

  it('leaves exactly 24 turns in the DOM after re-insertion, none duplicated', () => {
    const fixture = createClaudeFixture(document, 'wrapper', 24);
    const accumulator = createTurnAccumulator(CLAUDE_CAPTURE_CONFIG, {
      doc: document,
    });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 1).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }

    accumulator.reinsert(document);

    // Measured before the fix: 49 selector matches, "turn 20" present twice.
    const inDom = leafTexts(CLAUDE_CAPTURE_CONFIG.turnSelector);
    expect(new Set(inDom).size, 'a turn was re-inserted more than once').toBe(
      inDom.length,
    );
    expect(inDom).toEqual(fixture.expectedTexts());
  });

  it('still yields turns on the wrapper-less claude-long.html variant', () => {
    // The other side of the two-sided constraint (`claude.ts:10-20`): a
    // wrapper-ONLY selector matched nothing here, `runScrollCapture` returned
    // `stopReason: 'no-turns'`, and capture silently did nothing. Deleting the
    // wrong class re-opens that, so it is pinned in the same file as the fix.
    const fixture = createClaudeFixture(document, 'long', 24);
    fixture.mountRange(19, 24);

    expect(
      document.querySelectorAll(CLAUDE_CAPTURE_CONFIG.turnSelector).length,
      "claude turnSelector matched nothing on the .font-claude-response variant — runScrollCapture would report 'no-turns'",
    ).toBeGreaterThanOrEqual(5);

    const accumulator = createTurnAccumulator(CLAUDE_CAPTURE_CONFIG, {
      doc: document,
    });
    accumulator.start();
    for (const window of upwardWindows(24, 5, 1).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }

    expect(accumulator.size()).toBe(24);
    accumulator.reinsert(document);
    expect(leafTexts(CLAUDE_CAPTURE_CONFIG.turnSelector)).toEqual(
      fixture.expectedTexts(),
    );
  });

  it('rejects a wrapper a FUTURE selector author re-introduces', () => {
    // The structural half of the fix, pinned on its own. The selector here is
    // derived from the shipped one rather than hand-written, so it stays honest
    // if the shipped selector changes again: whatever `claude.ts` says, adding a
    // thread wrapper back must not be able to inflate the turn set.
    const withWrapperBack = {
      ...CLAUDE_CAPTURE_CONFIG,
      turnSelector: `${CLAUDE_CAPTURE_CONFIG.turnSelector}, .font-claude-message`,
    };
    const fixture = createClaudeFixture(document, 'wrapper', 24);
    const accumulator = createTurnAccumulator(withWrapperBack, { doc: document });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 1).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }

    expect(accumulator.size()).toBe(24);
    expectNoNestedTexts(accumulator.entries().map((entry) => entry.text));
    // ...and the rejection is observable rather than silent.
    expect(accumulator.stats().nestedRejected).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// The control — chatgpt already works, and this plan must not change that
// ---------------------------------------------------------------------------

describe('accumulator × the shipped CHATGPT_CAPTURE_CONFIG (control)', () => {
  it('reconstructs 0..23 from paginated windows with window-relative testids', () => {
    // `misleadingTestids: true` makes the fixture emit
    // `data-testid="conversation-turn-<position IN THE WINDOW>"`, which is both
    // the selector the shipped config keys off AND the measured hazard: the
    // same five ids are re-used by every window.
    const fixture = createPaginatingFixture(document, {
      totalTurns: 24,
      profile: 'chatgpt',
      misleadingTestids: true,
    });
    const accumulator = createTurnAccumulator(CHATGPT_CAPTURE_CONFIG, {
      doc: document,
    });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 2).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }

    expect(accumulator.size()).toBe(24);
    expect(accumulator.entries().map((entry) => entry.text)).toEqual(
      fixture.expectedTexts(),
    );

    accumulator.reinsert(document);
    expect(leafTexts(CHATGPT_CAPTURE_CONFIG.turnSelector)).toEqual(
      fixture.expectedTexts(),
    );
  });

  it('never sees a nested match on the chatgpt DOM', () => {
    const fixture = createPaginatingFixture(document, {
      totalTurns: 24,
      profile: 'chatgpt',
      misleadingTestids: true,
    });
    const accumulator = createTurnAccumulator(CHATGPT_CAPTURE_CONFIG, {
      doc: document,
    });

    fixture.mountRange(19, 24);
    accumulator.start();
    for (const window of upwardWindows(24, 5, 2).slice(1)) {
      fixture.mountWindow(window);
      accumulator.scan();
    }

    // The guard is inert here — chatgpt's turns are siblings. If this ever
    // trips, the guard has started eating real turns.
    expect(accumulator.stats().nestedRejected).toBe(0);
  });
});

// LIVE-02 — the sweep must never click a control that NAVIGATES.
//
// On 2026-08-27 a live clip of a signed-in claude.ai thread navigated the page
// to /chats mid-clip, destroying the conversation. The sweep was running
// against a wrongly-resolved container (the sidebar — LIVE-01) which holds a
// button reading "View all conversations", and claude's `expandTextPattern`
// matched it on the "view all" alternative.
//
// The sweep is confined to the conversation container as of quick-260907-sec
// (T-07.1-30), so a sidebar button is out of reach on that ground too. It was
// NOT out of reach when this comment first claimed it was — plan 08 confined
// scrolling, not clicking — which is exactly why this suite has to exist
// independently. It is the second lock, and it is deliberately given
// `wholeBody()` scope so containment cannot mask a pattern regression: a
// navigation verb has no business in an expansion pattern whatever container we
// are scoped to. As with the rest of this file, every probe reads the SHIPPED
// config by import — a pasted regex literal would prove nothing about what
// ships.
describe('expand patterns never match a navigation control (LIVE-02)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  function clickedLabels(config: typeof CLAUDE_CAPTURE_CONFIG, labels: string[]) {
    document.body.innerHTML = labels
      .map((l) => `<button type="button">${l}</button>`)
      .join('');
    const clicked: string[] = [];
    for (const b of Array.from(document.querySelectorAll('button'))) {
      (b as HTMLButtonElement).addEventListener('click', () => {
        clicked.push((b.textContent ?? '').trim());
      });
    }
    clickExpandControls(config, wholeBody(), new WeakSet<Element>(), 40);
    return clicked;
  }

  it('claude does not click "View all conversations"', () => {
    const clicked = clickedLabels(CLAUDE_CAPTURE_CONFIG, [
      'View all conversations',
      'View all',
    ]);
    expect(clicked).toEqual([]);
  });

  it('claude still clicks genuine expansion controls', () => {
    // The fix must not have blunted the pattern into uselessness — these are
    // what the sweep exists to press.
    const clicked = clickedLabels(CLAUDE_CAPTURE_CONFIG, [
      'Show more',
      'Expand',
      'See more',
      'Continue',
    ]);
    expect(clicked).toEqual(['Show more', 'Expand', 'See more', 'Continue']);
  });

  it('no shipped config matches a bare "view all"', () => {
    // chatgpt and gemini never carried the alternative; this pins that none of
    // the three regains it later.
    for (const config of [
      CLAUDE_CAPTURE_CONFIG,
      CHATGPT_CAPTURE_CONFIG,
      GEMINI_CAPTURE_CONFIG,
    ]) {
      expect(config.expandTextPattern?.test('View all conversations') ?? false).toBe(
        false,
      );
      expect(config.expandTextPattern?.test('View all') ?? false).toBe(false);
    }
  });
});

// LIVE-18 (gemini-stray-overflow-menus) — the sweep must never click a control
// that OPENS A MENU, and must never click anything INSIDE one.
//
// On 2026-09-05 a live clip of a gemini.google.com thread finished with TWO of
// Gemini's per-message "..." overflow menus left open on the page (Branch in new
// chat / Listen / Export to Docs / Draft in Gmail / Export to Colab / Export to
// Replit / Report legal issue / See response details). `clickExpandControls` is
// the only `.click()` site in the entire capture path, so it opened them.
//
// The stakes are not cosmetic. Those menu entries are outbound and destructive
// actions on the user's Google account. And because the candidate scan is
// DOCUMENT-scoped while Angular CDK renders open menus into an overlay appended
// to <body>, every sweep iteration after the first menu opens is scanning that
// menu's ITEMS as click candidates. "Two menus left open" and "the clip filed a
// legal report" are the same defect at two different budgets.
//
// THE MARKUP BELOW IS NOT INVENTED. It is transcribed from
// `__tests__/site-rules/__fixtures__/gemini-share.html`, a real captured Gemini
// DOM already in this repo. The one detail that matters most is the one a
// hand-written mock would have got wrong: the popup semantics
// (`aria-haspopup`, `aria-expanded`, `aria-controls`) sit on the WRAPPER
// <gem-icon-button>, while the thing our selectors actually match — the inner
// real <button> — carries only a mirrored `aria-label`. A guard that reads the
// candidate's own attributes passes this element straight through.
describe('the sweep never operates a menu (LIVE-18)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  const ALL_CONFIGS = [
    CLAUDE_CAPTURE_CONFIG,
    CHATGPT_CAPTURE_CONFIG,
    GEMINI_CAPTURE_CONFIG,
  ];

  /** Run the sweep and report which elements actually received a click. */
  function sweep(config: typeof GEMINI_CAPTURE_CONFIG): string[] {
    const fired: string[] = [];
    for (const el of Array.from(document.querySelectorAll('*'))) {
      const id = el.getAttribute('data-probe');
      if (!id) continue;
      el.addEventListener('click', () => fired.push(id));
    }
    clickExpandControls(config, wholeBody(), new WeakSet<Element>(), 40);
    return fired;
  }

  /**
   * Gemini's overflow trigger, verbatim in shape from the captured fixture.
   * `label` is swept across every wording our matchers could plausibly meet,
   * because the live app's exact aria-label is not in the fixture — the guard
   * has to hold for all of them, not for one lucky string.
   */
  function menuTrigger(label: string): string {
    return (
      '<gem-icon-button tabindex="0" gemmenutrigger="" cdkoverlayorigin=""' +
      ` arialabel="${label}" gemtooltip="${label}"` +
      ' class="overflow-menu-button gem-button" aria-disabled="false"' +
      ' aria-haspopup="true" aria-expanded="false" aria-controls="ng-menu-1">' +
      `<button data-probe="trigger" maticonbutton="" aria-label="${label}">` +
      '<mat-icon fonticon="more_horiz"></mat-icon></button></gem-icon-button>'
    );
  }

  it.each([
    'More options',
    'Show more options',
    'Show more',
    'Expand',
    'See more',
    'More',
  ])('gemini does not open a menu whose trigger reads "%s"', (label) => {
    document.body.innerHTML = menuTrigger(label);
    expect(sweep(GEMINI_CAPTURE_CONFIG)).toEqual([]);
  });

  it('no shipped config opens a menu trigger', () => {
    // The guard belongs in the shared engine, not in one site's selector list.
    // chatgpt and claude meet the same class of control (model pickers, "..."
    // rows); they are one aria-label rename away from Gemini's bug.
    for (const config of ALL_CONFIGS) {
      document.body.innerHTML = menuTrigger('Show more options');
      expect(sweep(config)).toEqual([]);
    }
  });

  it('does not click INSIDE an already-open menu', () => {
    // The overlay CDK appends to <body> when the first menu opens. These are
    // the real entries from the live report. "Continue" and "Show more" are
    // added because they are live alternatives in the shipped patterns — the
    // point is that being a menu item disqualifies an element no matter how
    // perfectly its label matches.
    document.body.innerHTML =
      '<div class="cdk-overlay-container"><div role="menu">' +
      '<button role="menuitem" data-probe="branch">Branch in new chat</button>' +
      '<button role="menuitem" data-probe="docs">Export to Docs</button>' +
      '<button role="menuitem" data-probe="gmail">Draft in Gmail</button>' +
      '<button role="menuitem" data-probe="legal">Report legal issue</button>' +
      '<button role="menuitem" data-probe="details">See response details</button>' +
      '<button role="menuitem" data-probe="cont">Continue</button>' +
      '<button role="menuitem" data-probe="showmore">Show more</button>' +
      '</div></div>';

    for (const config of ALL_CONFIGS) {
      expect(sweep(config)).toEqual([]);
    }
  });

  it('does not click a listbox option or a dialog control either', () => {
    // Same failure class, different ARIA role: a model picker and a modal.
    document.body.innerHTML =
      '<div role="listbox"><div role="option" data-probe="opt">Show more</div></div>' +
      '<div role="dialog"><button data-probe="dlg">Continue</button></div>';

    for (const config of ALL_CONFIGS) {
      expect(sweep(config)).toEqual([]);
    }
  });

  it('STILL clicks the genuine expander that sits next to the menu', () => {
    // The anti-regression half. This <button> is transcribed from the same
    // fixture as the trigger above — it is Gemini's real "Expand" control and
    // it carries no `aria-haspopup`. If a guard blunts the sweep into never
    // pressing anything, this fails and the fix is wrong.
    document.body.innerHTML =
      menuTrigger('More options') +
      '<button data-probe="expander" mat-icon-button="" aria-label="Expand"' +
      ' gemtooltip="Expand text" data-test-id="luminous-expand-button"' +
      ' class="luminous-toggle-button"></button>' +
      '<button data-probe="showmore" class="show-more-button">Show more</button>' +
      '<button data-probe="drafts" aria-label="Show drafts"></button>';

    expect(sweep(GEMINI_CAPTURE_CONFIG).sort()).toEqual([
      'drafts',
      'expander',
      'showmore',
    ]);
  });

  it('chatgpt\'s real composer menu button is skipped, whatever it is labelled', () => {
    // Verbatim from `__tests__/site-rules/__fixtures__/chatgpt-share.html` — the
    // reason the guard is in the shared engine and not in gemini's selector
    // list. ChatGPT ships the same class of control, on the composer, opening
    // the attach-files menu. Two details this pins that the Gemini case cannot:
    //   1. ChatGPT spells the attribute `aria-haspopup="menu"`, not `"true"`.
    //      Both are popups; a guard that string-matched "true" would miss this.
    //   2. Its live label ("Add files and more") happens not to match today's
    //      chatgpt pattern — so the swap below to a label that DOES match is the
    //      one-rename-away future this guard exists to survive.
    for (const label of ['Add files and more', 'Show more', 'Expand']) {
      document.body.innerHTML =
        `<button data-probe="plus" type="button" class="composer-btn"` +
        ` data-testid="composer-plus-btn" aria-label="${label}"` +
        ' aria-expanded="false" aria-haspopup="menu" id="composer-plus-btn"></button>';
      expect(sweep(CHATGPT_CAPTURE_CONFIG)).toEqual([]);
    }
  });

  it('aria-haspopup="false" is not a popup and must not be skipped', () => {
    // The ARIA spec makes "false" the explicit no-popup value. Treating the
    // mere PRESENCE of the attribute as disqualifying would silently drop real
    // expanders on any site that spells the default out.
    document.body.innerHTML =
      '<button data-probe="plain" aria-haspopup="false">Show more</button>';
    expect(sweep(GEMINI_CAPTURE_CONFIG)).toEqual(['plain']);
  });

  it('gemini carries no selector that can resolve a tooltip reading "More"', () => {
    // `message-content button[mattooltip*="more" i]` was dead code — the
    // captured fixture has zero `mattooltip` attributes and puts its tooltip on
    // a <gem-icon-button>, not a <button>. Dead insurance with a live blast
    // radius: a bare "more" substring resolves "More options" the moment Gemini
    // renames the attribute. This pins that no config regains that shape.
    for (const config of ALL_CONFIGS) {
      for (const selector of config.expandSelectors) {
        expect(selector.toLowerCase()).not.toContain('tooltip');
      }
    }
  });
});
