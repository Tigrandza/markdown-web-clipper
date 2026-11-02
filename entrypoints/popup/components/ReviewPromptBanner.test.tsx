// @vitest-environment happy-dom
//
// entrypoints/popup/components/ReviewPromptBanner.test.tsx
// Phase 7 plan 07-02 — render-gate coverage for the review-prompt banner.
//
// This file exists alongside e2e/review-prompt.spec.ts, not instead of it:
// the e2e spec owns the real popup + real chrome.storage round-trip, while
// these tests pin the component's own four-state contract (UI-SPEC
// §Interaction Contracts "Review banner") deterministically and without a
// browser:
//   1. below threshold   -> renders nothing
//   2. at/after 10 clips -> renders body copy with the count, Rate + Not now
//                           (quick-260928-u9o; "Never" only from ask 2 on)
//   3. dismissed         -> renders nothing; "Never ask again" persists the flag
//   4. rate click        -> opens the prod CWS reviews URL and does not
//                           re-render on the next mount
//   5. not now           -> hides, snoozes by 20 clips, is not an opt-out
//
// Plus the CWS-policy guard: no satisfaction-gating fork (D-39 / Pitfall 3).

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';

const tabsCreate = vi.fn(async () => ({ id: 1 }));
vi.mock('wxt/browser', () => ({
  browser: { tabs: { create: tabsCreate } },
}));

const storage: Record<string, unknown> = {};
const runtime: { id: string } = { id: 'dev-unpacked-id' };

// quick-261030-f39 (P1 Edge): lets a test "assign" the Edge Add-ons id, which
// is a placeholder in src/lib/storeIds.ts until Partner Center assigns it.
const FAKE_EDGE_ID = 'abcdefghijklmnopabcdefghijklmnop';
const edge = vi.hoisted(() => ({ id: 'EDGE_EXTENSION_ID_NOT_YET_ASSIGNED' }));
vi.mock('@/lib/storeIds', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/storeIds')>();
  return {
    ...actual,
    get EDGE_EXTENSION_ID() {
      return edge.id;
    },
  };
});

vi.stubGlobal('chrome', {
  runtime,
  i18n: {
    // Mirror chrome.i18n's positional substitution so the count actually
    // surfaces in the rendered output.
    getMessage: (key: string, subs?: string[]) =>
      subs && subs.length > 0 ? `${key}:${subs.join(',')}` : key,
  },
  storage: {
    local: {
      get: async (keys: string | string[]) => {
        const list = Array.isArray(keys) ? keys : [keys];
        const out: Record<string, unknown> = {};
        for (const k of list) if (k in storage) out[k] = storage[k];
        return out;
      },
      set: async (obj: Record<string, unknown>) => {
        Object.assign(storage, obj);
      },
    },
  },
});

const { ReviewPromptBanner } = await import('./ReviewPromptBanner');
const { PROD_CWS_ID } = await import('@/lib/review/counter');
// quick-260809-skf: visibility now lives in the popup's singleton store so
// App.tsx can size the popup from the same value.
const { useClipperStore } = await import('../store');

beforeEach(() => {
  cleanup();
  for (const k of Object.keys(storage)) delete storage[k];
  tabsCreate.mockClear();
  // quick-260809-skf: the popup store is a module singleton, so its value
  // survives cleanup() between tests — a stale `true` would leak into the
  // next case and make a hidden-state assertion pass for the wrong reason.
  useClipperStore.setState({ reviewBannerVisible: false });
  // quick-260809-w9a: same singleton hazard for the measured height.
  useClipperStore.setState({ reviewBannerHeight: 0 });
  // Default to the published build so tests exercise the product path; the
  // dev-guard test flips it back.
  runtime.id = PROD_CWS_ID;
  edge.id = 'EDGE_EXTENSION_ID_NOT_YET_ASSIGNED';
});

describe('ReviewPromptBanner — visibility gate', () => {
  it('renders nothing below the threshold (9 clips)', async () => {
    storage['clipper:review:count'] = 9;
    const { container } = render(<ReviewPromptBanner />);
    // Give the mount effect a turn to resolve before asserting emptiness.
    await waitFor(() => expect(container.textContent).toBe(''));
    expect(screen.queryByTestId('review-prompt-banner')).toBeNull();
  });

  it('renders at the 10th clip with the count, Rate and Not now — and no Never (ask 1)', async () => {
    storage['clipper:review:count'] = 10;
    render(<ReviewPromptBanner />);
    const banner = await screen.findByTestId('review-prompt-banner');
    expect(banner).toBeTruthy();
    // i18n stub renders `<key>:<substitution>` — proves the local count is
    // threaded into review_banner_body (D-41 "You've clipped {N} pages").
    expect(banner.textContent).toContain('review_banner_body:10');
    expect(screen.getByTestId('review-prompt-rate')).toBeTruthy();
    expect(screen.getByTestId('review-prompt-not-now')).toBeTruthy();
    expect(screen.queryByTestId('review-prompt-dismiss')).toBeNull();
  });

  it('renders all three actions from the second ask on', async () => {
    storage['clipper:review:count'] = 30;
    storage['clipper:review:nextDueAt'] = 30;
    storage['clipper:review:askNumber'] = 2;
    render(<ReviewPromptBanner />);
    await screen.findByTestId('review-prompt-banner');
    expect(screen.getByTestId('review-prompt-rate')).toBeTruthy();
    expect(screen.getByTestId('review-prompt-not-now')).toBeTruthy();
    expect(screen.getByTestId('review-prompt-dismiss')).toBeTruthy();
  });

  it('renders nothing once dismissed forever, however high the count', async () => {
    storage['clipper:review:count'] = 500;
    storage['clipper:review:dismissedForever'] = true;
    const { container } = render(<ReviewPromptBanner />);
    await waitFor(() => expect(container.textContent).toBe(''));
  });

  it('renders nothing on a non-prod build without the override (D-42)', async () => {
    runtime.id = 'dev-unpacked-id';
    storage['clipper:review:count'] = 99;
    const { container } = render(<ReviewPromptBanner />);
    await waitFor(() => expect(container.textContent).toBe(''));
  });

  it('renders on a non-prod build when the e2e override flag is set (D-42)', async () => {
    runtime.id = 'dev-unpacked-id';
    storage['clipper:review:count'] = 10;
    storage['clipper:review:devOverride'] = true;
    render(<ReviewPromptBanner />);
    expect(await screen.findByTestId('review-prompt-banner')).toBeTruthy();
  });
});

describe('ReviewPromptBanner — actions', () => {
  it('"Not now" hides the banner and snoozes by 20 clips — not an opt-out', async () => {
    storage['clipper:review:count'] = 12;
    render(<ReviewPromptBanner />);
    const notNow = await screen.findByTestId('review-prompt-not-now');
    fireEvent.click(notNow);

    await waitFor(() =>
      expect(screen.queryByTestId('review-prompt-banner')).toBeNull(),
    );
    await waitFor(() => expect(storage['clipper:review:nextDueAt']).toBe(32));
    expect(storage['clipper:review:askNumber']).toBe(2);
    expect(storage['clipper:review:dismissedForever']).toBeUndefined();
    expect(tabsCreate).not.toHaveBeenCalled();
  });

  it('"Never ask again" hides the banner and persists the opt-out', async () => {
    storage['clipper:review:count'] = 32;
    storage['clipper:review:nextDueAt'] = 32;
    storage['clipper:review:askNumber'] = 2;
    render(<ReviewPromptBanner />);
    const dismiss = await screen.findByTestId('review-prompt-dismiss');
    fireEvent.click(dismiss);

    await waitFor(() =>
      expect(screen.queryByTestId('review-prompt-banner')).toBeNull(),
    );
    await waitFor(() =>
      expect(storage['clipper:review:dismissedForever']).toBe(true),
    );
    // Dismissing is not a reset — the running total survives.
    expect(storage['clipper:review:count']).toBe(32);
  });

  it('"Rate" opens the published listing reviews URL and is terminal', async () => {
    storage['clipper:review:count'] = 10;
    render(<ReviewPromptBanner />);
    const rate = await screen.findByTestId('review-prompt-rate');
    // The CWS install names the Chrome Web Store (stub getMessage echoes keys).
    expect(rate.textContent).toBe('review_banner_rate');
    fireEvent.click(rate);

    await waitFor(() => expect(tabsCreate).toHaveBeenCalledTimes(1));
    expect(tabsCreate).toHaveBeenCalledWith({
      url: `https://chromewebstore.google.com/detail/${PROD_CWS_ID}/reviews`,
    });
    // Rating is a terminal state (D-39): the flag is set so the banner does
    // not return on the next popup open.
    await waitFor(() =>
      expect(storage['clipper:review:dismissedForever']).toBe(true),
    );
    await waitFor(() =>
      expect(screen.queryByTestId('review-prompt-banner')).toBeNull(),
    );
  });
});

describe('ReviewPromptBanner — Edge Add-ons build (quick-261030-f39)', () => {
  it('"Rate" on the Edge build opens the Edge Add-ons listing', async () => {
    edge.id = FAKE_EDGE_ID;
    runtime.id = FAKE_EDGE_ID;
    storage['clipper:review:count'] = 10;
    render(<ReviewPromptBanner />);
    const rate = await screen.findByTestId('review-prompt-rate');
    // The label names the store the button opens, never the Chrome Web Store.
    expect(rate.textContent).toBe('review_banner_rate_edge');
    fireEvent.click(rate);

    await waitFor(() => expect(tabsCreate).toHaveBeenCalledTimes(1));
    expect(tabsCreate).toHaveBeenCalledWith({
      url: `https://microsoftedge.microsoft.com/addons/detail/${FAKE_EDGE_ID}`,
    });
  });

  it('a Chrome Web Store install running in Edge keeps the CWS label and link', async () => {
    edge.id = FAKE_EDGE_ID;
    runtime.id = PROD_CWS_ID;
    storage['clipper:review:count'] = 10;
    render(<ReviewPromptBanner />);
    const rate = await screen.findByTestId('review-prompt-rate');
    expect(rate.textContent).toBe('review_banner_rate');
    fireEvent.click(rate);
    await waitFor(() => expect(tabsCreate).toHaveBeenCalledTimes(1));
    expect(tabsCreate).toHaveBeenCalledWith({
      url: `https://chromewebstore.google.com/detail/${PROD_CWS_ID}/reviews`,
    });
  });

  it('renders nothing on the Edge build while its id is the placeholder', async () => {
    runtime.id = FAKE_EDGE_ID;
    storage['clipper:review:count'] = 99;
    const { container } = render(<ReviewPromptBanner />);
    await waitFor(() => expect(container.textContent).toBe(''));
  });
});

// quick-260809-skf — the store coupling is the load-bearing part of the popup
// resize: App.tsx reads this exact slice to write --popup-height. If the
// banner ever went back to a private useState, the popup would stay 460px
// with the banner up (the UAT bug) or 516px after a dismiss.
describe('ReviewPromptBanner — shared visibility slice (quick-260809-skf)', () => {
  it('publishes visibility to the popup store when the banner appears', async () => {
    runtime.id = 'dev-unpacked-id';
    storage['clipper:review:count'] = 10;
    storage['clipper:review:devOverride'] = true;
    render(<ReviewPromptBanner />);
    await screen.findByTestId('review-prompt-banner');
    expect(useClipperStore.getState().reviewBannerVisible).toBe(true);
  });

  it('clears the shared slice when the user opts out', async () => {
    storage['clipper:review:count'] = 10;
    render(<ReviewPromptBanner />);
    const dismiss = await screen.findByTestId('review-prompt-not-now');
    expect(useClipperStore.getState().reviewBannerVisible).toBe(true);

    fireEvent.click(dismiss);
    await waitFor(() =>
      expect(useClipperStore.getState().reviewBannerVisible).toBe(false),
    );
  });
});

// quick-260809-w9a — the banner measures its OWN box and publishes it; the
// popup grows by exactly that number. A fixed expanded height cannot serve 16
// locales whose copy wraps to a different number of lines, so this publish is
// the load-bearing half of the resize.
describe('ReviewPromptBanner — measured height (quick-260809-w9a)', () => {
  it('publishes its own laid-out box height, ceil-rounded, into the popup store', async () => {
    // happy-dom has no layout engine, so a real number has to be stubbed to
    // prove the publish path carries the measurement through unchanged.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ height: 118.2 } as DOMRect);
    try {
      storage['clipper:review:count'] = 10;
      render(<ReviewPromptBanner />);
      await screen.findByTestId('review-prompt-banner');
      await waitFor(() =>
        expect(useClipperStore.getState().reviewBannerHeight).toBe(119),
      );
    } finally {
      rect.mockRestore();
    }
  });

  it('publishes 0 without throwing under a zero-layout environment', async () => {
    // The un-stubbed happy-dom case: every rect is 0. The applier turns 0 into
    // a REMOVAL, so the popup lands on its at-rest height rather than anything
    // shorter — the measurement can only ever add.
    storage['clipper:review:count'] = 10;
    render(<ReviewPromptBanner />);
    await screen.findByTestId('review-prompt-banner');
    expect(useClipperStore.getState().reviewBannerHeight).toBe(0);
  });

  it('reports nothing to add while the banner is hidden', async () => {
    storage['clipper:review:count'] = 9;
    const { container } = render(<ReviewPromptBanner />);
    await waitFor(() => expect(container.textContent).toBe(''));
    expect(useClipperStore.getState().reviewBannerHeight).toBe(0);
  });
});

// quick-260809-w9a — the actions must stay STACKED. Side by side they clipped
// the opt-out 39px off the popup's right edge in manual UAT, and no locale can
// fit two nowrap labels in the Alert's 248px content column. happy-dom has no
// layout engine, so the geometry proof lives in e2e Test 8; what this pins is
// the structure that produces it.
describe('ReviewPromptBanner — stacked actions (quick-260809-w9a)', () => {
  it('puts every action in one shared column parent', async () => {
    storage['clipper:review:count'] = 30;
    storage['clipper:review:nextDueAt'] = 30;
    storage['clipper:review:askNumber'] = 2;
    render(<ReviewPromptBanner />);
    await screen.findByTestId('review-prompt-banner');

    const rate = screen.getByTestId('review-prompt-rate');
    const notNow = screen.getByTestId('review-prompt-not-now');
    const dismiss = screen.getByTestId('review-prompt-dismiss');
    expect(rate.parentElement).toBe(dismiss.parentElement);
    expect(rate.parentElement).toBe(notNow.parentElement);
    expect(rate.parentElement?.className).toContain('flex-col');
  });
});

describe('ReviewPromptBanner — CWS policy guard (D-39 / Pitfall 3)', () => {
  it('shows a single honest ask with no satisfaction fork', async () => {
    storage['clipper:review:count'] = 10;
    render(<ReviewPromptBanner />);
    const banner = await screen.findByTestId('review-prompt-banner');
    // First ask: exactly two actions, the store link and "Not now" (the
    // permanent opt-out joins from the second ask, quick-260928-u9o). None of
    // them is a "not really / send feedback instead" branch — that would be
    // review gating, which CWS policy forbids.
    expect(banner.querySelectorAll('button')).toHaveLength(2);
    expect(banner.textContent).not.toMatch(/enjoying|satisfied|how.*like/i);
  });
});
