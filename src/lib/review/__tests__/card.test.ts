// @vitest-environment happy-dom
//
// src/lib/review/__tests__/card.test.ts
// quick-260928-u9o — the in-page review card shown after a headless clip
// (LD-4).
//
// The card lives in an untrusted page, so it follows banner.ts's three hard
// rules (data-clipper-ui set before attach, no markup strings, idempotent),
// plus two of its own: page script cannot "click" it (T-u9o-01), and fading
// away on its own is NOT a "Not now" (LD-4).

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  REVIEW_CARD_VALUE,
  REVIEW_CARD_SELECTOR,
  REVIEW_ACTION_ATTR,
  showReviewCard,
  removeReviewCards,
  type ReviewCardOptions,
} from '../card';
import { serializeDom } from '@/lib/dom/serializeDom';

const STRINGS = {
  body: "You've clipped 10 pages with Clipper. A review helps others find it.",
  rate: 'Rate on Chrome Web Store',
  notNow: 'Not now',
  never: 'Never ask again',
};

function options(overrides: Partial<ReviewCardOptions> = {}): ReviewCardOptions {
  return {
    count: 10,
    offerNever: false,
    strings: STRINGS,
    onAction: vi.fn(),
    // happy-dom events are never trusted; the trusted-click rule has its own
    // test below with the check on.
    requireTrusted: false,
    ...overrides,
  };
}

function hosts(): Element[] {
  return Array.from(document.querySelectorAll(REVIEW_CARD_SELECTOR));
}

function button(action: string): HTMLButtonElement | null {
  const host = hosts()[0];
  return (host?.shadowRoot?.querySelector(`[${REVIEW_ACTION_ATTR}="${action}"]`) ??
    null) as HTMLButtonElement | null;
}

beforeEach(() => {
  document.body.innerHTML = '<article><h1>A page</h1><p>Body text.</p></article>';
});

afterEach(() => {
  removeReviewCards(document);
  vi.useRealTimers();
});

describe('showReviewCard — attach', () => {
  it('attaches exactly one host carrying data-clipper-ui="review-card"', () => {
    showReviewCard(document, options());
    expect(hosts()).toHaveLength(1);
    expect(hosts()[0]!.getAttribute('data-clipper-ui')).toBe(REVIEW_CARD_VALUE);
    expect(REVIEW_CARD_VALUE).toBe('review-card');
  });

  it('sets the strip attribute BEFORE the host is inserted', async () => {
    const seen: (string | null)[] = [];
    // An attribute record would mean the strip attribute was written while
    // the host was ALREADY in the document — the window rule 1 forbids.
    let attributeWritesWhileAttached = 0;
    const mo = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'attributes') attributeWritesWhileAttached += 1;
        r.addedNodes.forEach((n) => {
          if (n instanceof Element) seen.push(n.getAttribute('data-clipper-ui'));
        });
      }
    });
    mo.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-clipper-ui'],
    });
    showReviewCard(document, options());
    // happy-dom delivers mutation records on a later task, not a microtask.
    await new Promise((r) => setTimeout(r, 0));
    mo.disconnect();
    expect(seen).toContain('review-card');
    expect(seen.every((v) => v === 'review-card')).toBe(true);
    expect(attributeWritesWhileAttached).toBe(0);
  });

  it('puts the content in an OPEN shadow root', () => {
    showReviewCard(document, options());
    const host = hosts()[0]!;
    expect(host.shadowRoot).not.toBeNull();
    expect(host.shadowRoot!.mode).toBe('open');
  });

  it('is a polite status region', () => {
    showReviewCard(document, options());
    const host = hosts()[0]!;
    expect(host.getAttribute('role')).toBe('status');
    expect(host.getAttribute('aria-live')).toBe('polite');
  });
});

describe('showReviewCard — buttons and copy', () => {
  it('first ask: Rate + Not now only', () => {
    showReviewCard(document, options({ offerNever: false }));
    expect(button('rate')?.textContent).toBe(STRINGS.rate);
    expect(button('not-now')?.textContent).toBe(STRINGS.notNow);
    expect(button('never')).toBeNull();
  });

  it('from the second ask: Rate + Not now + Never', () => {
    showReviewCard(document, options({ offerNever: true }));
    expect(button('rate')).not.toBeNull();
    expect(button('not-now')).not.toBeNull();
    expect(button('never')?.textContent).toBe(STRINGS.never);
  });

  it('every action is a real type="button"', () => {
    showReviewCard(document, options({ offerNever: true }));
    for (const a of ['rate', 'not-now', 'never']) {
      expect(button(a)?.tagName).toBe('BUTTON');
      expect(button(a)?.getAttribute('type')).toBe('button');
    }
  });

  it('the body text is the resolved string', () => {
    showReviewCard(document, options());
    expect(hosts()[0]!.shadowRoot!.textContent).toContain(STRINGS.body);
  });

  it('never parses a string as markup', () => {
    const hostile = '<img src=x onerror="window.__pwned=1">';
    showReviewCard(
      document,
      options({ strings: { ...STRINGS, body: hostile, rate: hostile } }),
    );
    const root = hosts()[0]!.shadowRoot!;
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toContain(hostile);
  });
});

describe('showReviewCard — behaviour', () => {
  it('is idempotent: two calls leave exactly one host', () => {
    showReviewCard(document, options());
    showReviewCard(document, options({ offerNever: true }));
    expect(hosts()).toHaveLength(1);
    expect(button('never')).not.toBeNull();
  });

  it('a click calls onAction once with the action, then removes the card', () => {
    const onAction = vi.fn();
    showReviewCard(document, options({ onAction, offerNever: true }));
    button('not-now')!.click();
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith('not-now');
    expect(hosts()).toHaveLength(0);
  });

  it('with the trusted-event check on, a synthetic click does nothing', () => {
    const onAction = vi.fn();
    showReviewCard(document, options({ onAction, requireTrusted: true }));
    button('rate')!.click();
    expect(onAction).not.toHaveBeenCalled();
    expect(hosts()).toHaveLength(1);
  });

  it('the trusted-event check is on by default', () => {
    const onAction = vi.fn();
    const { requireTrusted: _drop, ...rest } = options({ onAction });
    void _drop;
    showReviewCard(document, rest);
    button('rate')!.click();
    expect(onAction).not.toHaveBeenCalled();
  });

  it('fades away after the delay WITHOUT calling onAction (fading is not "Not now")', () => {
    vi.useFakeTimers();
    const onAction = vi.fn();
    showReviewCard(document, options({ onAction, fadeMs: 1000 }));
    expect(hosts()).toHaveLength(1);
    vi.advanceTimersByTime(1500);
    expect(hosts()).toHaveLength(0);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('removeReviewCards removes every card', () => {
    showReviewCard(document, options());
    removeReviewCards(document);
    expect(hosts()).toHaveLength(0);
  });
});

describe('showReviewCard — never enters a capture (T-u9o-03)', () => {
  it('serializeDom auto and full-page contain neither the host nor the body text', () => {
    showReviewCard(document, options());
    for (const mode of ['auto', 'full-page'] as const) {
      const html = serializeDom(mode);
      expect(html).toContain('Body text.');
      expect(html).not.toContain('review-card');
      expect(html).not.toContain(STRINGS.body);
    }
  });
});
