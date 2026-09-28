// src/lib/site-rules/capture/__tests__/paginatingFixture.ts
//
// A synthetic PAGINATING / EVICTING conversation, for happy-dom.
//
// WHY IT SIMULATES THE DATA LAYER AND NOT THE SCROLLING (07.1-RESEARCH §Traps):
//   The whole point of phase 07.1 is that scrolling is UNSIMULATABLE on the
//   pages that matter. Measured live on chatgpt.com/c/ (2026-08-26): `scrollTop=`,
//   `scrollBy`, `scrollIntoView` and a synthetic `WheelEvent` all move the
//   offset and mount ZERO new turns — only genuinely trusted input does. A
//   fixture that "mounts turns when you scroll it" would therefore be modelling
//   a page that does not exist, and every test built on it would prove nothing.
//
//   So this fixture exposes `mountWindow(indices)` instead: the DATA layer
//   changing under the accumulator, exactly as it does when the user scrolls
//   for real. Which turns are mounted is an input to the test, not a
//   consequence of a scroll the test performed.
//
// WHAT IT MODELS, FROM THE MEASUREMENTS:
//   - chatgpt profile: server-paginated ~5-turn chunks, mounted sets that are
//     NON-CONTIGUOUS ({8,9,10,16..20} was measured) and non-monotonic, with
//     older chunks PREPENDED above the existing window;
//   - claude profile: a ~5-turn window pinned by count that EVICTS while it
//     mounts;
//   - both: every re-mount creates BRAND NEW Element objects, so nothing that
//     depends on element identity across a window change can pass by accident.
//
// NO STABLE PER-TURN ATTRIBUTE by default. Real app pages do carry
// `data-testid`, but its numbering is WINDOW-RELATIVE (the tail of a 24-turn
// thread renders as `conversation-turn-6..10`), so it is worse than useless as
// identity. `misleadingTestids: true` reproduces that hazard verbatim — ids
// numbered by position IN THE WINDOW — so a test can prove the accumulator
// ignores them rather than merely not using them.

/** Selector the capture engine uses on this fixture. Carries no identity. */
export const FIXTURE_TURN_SELECTOR = 'article.conversation-turn';

export const FIXTURE_ROLE_SELECTORS = {
  user: '[data-message-author-role="user"]',
  assistant: '[data-message-author-role="assistant"]',
} as const;

export type PaginatingProfile = 'chatgpt' | 'claude';

export interface PaginatingFixtureOptions {
  /** Conversation length. Defaults to 24 — the benchmark corpus length. */
  readonly totalTurns?: number;
  readonly profile?: PaginatingProfile;
  /**
   * Turn indices (0-based) forced to the identical text `yes`. Two identical
   * short messages in one conversation are the case a content hash CANNOT
   * separate on its own, and telling them apart is the accumulator's
   * neighbor-context job.
   *
   * OPT-IN, not on by default: the tracer proves RECOVERY (24/24, in order,
   * no testid dependence) on a conversation of distinct turns, and the identity
   * semantics are proved separately against this knob. Folding both into one
   * default would make every recovery assertion depend on the disambiguation
   * rule as well, so a regression in either would light up both.
   *
   * Pass EVEN indices for two identical USER turns, ODD for assistant ones —
   * role is part of the content key, so `[6, 7]` is not a duplicate pair.
   */
  readonly duplicateAt?: readonly number[];
  /** Emit window-relative `data-testid`s, as the real app pages do. */
  readonly misleadingTestids?: boolean;
}

export interface PaginatingFixture {
  readonly container: Element;
  readonly totalTurns: number;
  /** The capture-config slice this fixture answers to. */
  readonly config: {
    readonly turnSelector: string;
    readonly containerSelectors: readonly string[];
    readonly roleSelectors: { readonly user: string; readonly assistant: string };
  };
  /** Replace the mounted set with exactly `indices`, as fresh elements. */
  mountWindow(indices: readonly number[]): void;
  /** Convenience: `mountRange(3, 8)` mounts turns 3..7. */
  mountRange(start: number, end: number): void;
  /** Unmount everything (claude evicting to an empty window mid-navigation). */
  unmountAll(): void;
  /** Conversation-order text of every turn, mounted or not. */
  expectedTexts(): string[];
  /** Text of one turn. */
  textOf(index: number): string;
  /** Role of one turn. */
  roleOf(index: number): 'user' | 'assistant';
  /** Currently mounted indices, in DOM order. */
  mountedIndices(): number[];
  /**
   * Mutate a MOUNTED turn in place, keeping its Element identity — a streaming
   * answer growing, or a re-render that only moves whitespace around.
   */
  editMounted(index: number, text: string): void;
  /** Re-render a mounted turn with whitespace-only churn, keeping its text. */
  churnWhitespace(index: number): void;
  /**
   * Make every SUBSEQUENT render emit the same turns with different whitespace
   * and different hashed utility classes — a React re-render that changed
   * nothing a reader would notice.
   *
   * This is what separates "the accumulator normalizes" from "the accumulator
   * got lucky with identical strings": the elements are new objects, so the
   * WeakMap fast path cannot answer, and the key has to hold on its own.
   */
  setRenderChurn(enabled: boolean): void;
}

interface TurnModel {
  readonly index: number;
  readonly role: 'user' | 'assistant';
  text: string;
}

export function createPaginatingFixture(
  doc: Document,
  options: PaginatingFixtureOptions = {},
): PaginatingFixture {
  const totalTurns = options.totalTurns ?? 24;
  const profile = options.profile ?? 'chatgpt';
  const duplicates = new Set(options.duplicateAt ?? []);
  const misleadingTestids = options.misleadingTestids ?? false;

  const model: TurnModel[] = [];
  for (let i = 0; i < totalTurns; i += 1) {
    const role: 'user' | 'assistant' = i % 2 === 0 ? 'user' : 'assistant';
    model.push({
      index: i,
      role,
      text: duplicates.has(i)
        ? 'yes'
        : role === 'user'
          ? `Question number ${i + 1}: what happens next?`
          : `Answer number ${i + 1}. Here is the reasoning, at some length.`,
    });
  }

  doc.body.textContent = '';
  const main = doc.createElement('main');
  const container = doc.createElement('div');
  container.className =
    profile === 'claude' ? 'thread-scroller overflow-y-auto' : 'conversation-scroller';
  main.appendChild(container);
  doc.body.appendChild(main);

  let mounted: number[] = [];
  let renderChurn = false;
  let renderGeneration = 0;

  /** Build a fresh element for a turn — never reuse one across windows. */
  function buildTurn(turn: TurnModel, positionInWindow: number): Element {
    const article = doc.createElement('article');
    article.className = renderChurn
      ? `conversation-turn css-${renderGeneration}x${positionInWindow}`
      : 'conversation-turn';
    if (misleadingTestids) {
      // Window-RELATIVE numbering, exactly the hazard measured on the app page.
      article.setAttribute('data-testid', `conversation-turn-${positionInWindow}`);
    }
    if (renderChurn) {
      article.setAttribute('data-render', String(renderGeneration));
      article.setAttribute('aria-busy', renderGeneration % 2 === 0 ? 'true' : 'false');
    }
    const body = doc.createElement('div');
    body.setAttribute('data-message-author-role', turn.role);
    const paragraph = doc.createElement('p');
    paragraph.textContent = renderChurn
      ? `\n  ${turn.text.split(' ').join('   ')}\n\t`
      : turn.text;
    body.appendChild(paragraph);
    article.appendChild(body);
    return article;
  }

  function render(): void {
    renderGeneration += 1;
    container.textContent = '';
    mounted.forEach((index, position) => {
      container.appendChild(buildTurn(model[index]!, position));
    });
  }

  function mountedElement(index: number): Element | null {
    const position = mounted.indexOf(index);
    if (position < 0) return null;
    return container.children.item(position);
  }

  return {
    container,
    totalTurns,
    config: {
      turnSelector: FIXTURE_TURN_SELECTOR,
      containerSelectors: ['.conversation-scroller', '.thread-scroller', 'main'],
      roleSelectors: FIXTURE_ROLE_SELECTORS,
    },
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
    unmountAll(): void {
      mounted = [];
      render();
    },
    expectedTexts: () => model.map((turn) => turn.text),
    textOf: (index) => model[index]!.text,
    roleOf: (index) => model[index]!.role,
    mountedIndices: () => mounted.slice(),
    editMounted(index: number, text: string): void {
      model[index]!.text = text;
      const el = mountedElement(index);
      const paragraph = el?.querySelector('p');
      if (paragraph) paragraph.textContent = text;
    },
    churnWhitespace(index: number): void {
      const el = mountedElement(index);
      const paragraph = el?.querySelector('p');
      if (paragraph) {
        paragraph.textContent = `\n   ${model[index]!.text}  \n\t`;
      }
    },
    setRenderChurn(enabled: boolean): void {
      renderChurn = enabled;
    },
  };
}
