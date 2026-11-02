// quick-261030-f39 (P1 Edge) — the review listing is chosen by the running
// published id, and the button label key follows it.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CHROME_EXTENSION_ID, FIREFOX_ADDON_ID } from '@/lib/storeIds';

const FAKE_EDGE_ID = 'abcdefghijklmnopabcdefghijklmnop';
const edge = vi.hoisted(() => ({ id: 'EDGE_EXTENSION_ID_NOT_YET_ASSIGNED' }));
const amo = vi.hoisted(() => ({ slug: 'AMO_SLUG_NOT_YET_ASSIGNED' }));
vi.mock('@/lib/storeIds', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/storeIds')>();
  return {
    ...actual,
    get EDGE_EXTENSION_ID() {
      return edge.id;
    },
    get AMO_SLUG() {
      return amo.slug;
    },
  };
});

const runtime: { id: string } = { id: CHROME_EXTENSION_ID };
vi.stubGlobal('chrome', { runtime });

const { reviewListing, reviewRateMessageKey } = await import('../listing');

beforeEach(() => {
  edge.id = FAKE_EDGE_ID;
  amo.slug = 'AMO_SLUG_NOT_YET_ASSIGNED';
  runtime.id = CHROME_EXTENSION_ID;
});

describe('reviewListing / reviewRateMessageKey', () => {
  it('the Edge Add-ons id → Edge listing and Edge label', () => {
    runtime.id = FAKE_EDGE_ID;
    expect(reviewListing()).toBe('edge');
    expect(reviewRateMessageKey()).toBe('review_banner_rate_edge');
  });

  it('the CWS id → CWS listing, even when the browser is Edge', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 Chrome/130.0 Safari/537.36 Edg/130.0' });
    expect(reviewListing()).toBe('chrome');
    expect(reviewRateMessageKey()).toBe('review_banner_rate');
    vi.unstubAllGlobals();
    vi.stubGlobal('chrome', { runtime });
  });

  it('a dev build → CWS label', () => {
    runtime.id = 'ponmlkjihgfedcbaponmlkjihgfedcba';
    expect(reviewRateMessageKey()).toBe('review_banner_rate');
  });

  it('an unassigned Edge id never selects the Edge label', () => {
    edge.id = 'EDGE_EXTENSION_ID_NOT_YET_ASSIGNED';
    runtime.id = 'EDGE_EXTENSION_ID_NOT_YET_ASSIGNED';
    expect(reviewRateMessageKey()).toBe('review_banner_rate');
  });

  it('no runtime (tooling) → CWS label', () => {
    vi.stubGlobal('chrome', undefined);
    expect(reviewRateMessageKey()).toBe('review_banner_rate');
    vi.stubGlobal('chrome', { runtime });
  });

  // quick-261031-3nw (P2 Firefox)
  it('the Firefox add-on id with an assigned AMO slug → Firefox listing and label', () => {
    amo.slug = 'markdown-web-clipper';
    runtime.id = FIREFOX_ADDON_ID;
    expect(reviewListing()).toBe('firefox');
    expect(reviewRateMessageKey()).toBe('review_banner_rate_firefox');
  });

  it('the Firefox add-on id before the AMO listing exists → CWS label', () => {
    runtime.id = FIREFOX_ADDON_ID;
    expect(reviewListing()).toBe('chrome');
    expect(reviewRateMessageKey()).toBe('review_banner_rate');
  });
});
