// Tests for src/lib/review/counter.ts (Phase 7 plan 07-02 — D-37/D-40/D-42).
//
// Mirrors the __tests__/destinations/lastUsed.test.ts idiom: a plain object
// stands in for chrome.storage.local, vi.stubGlobal installs the fake
// `chrome` BEFORE the module under test is dynamically imported, so the
// module's top-level `chrome` reference resolves to the mock.
//
// The contract under test (quick-260928-u9o supersedes D-37's 5th clip and
// D-40's "every open until opt-out"):
//   1. below threshold (10)     → hidden
//   2. at/after the 10th clip   → due, ask 1: Rate + Not now only
//   3. "Not now"                → hidden until count + 20, then ask 2 onward,
//                                  which also offers "Never ask again"
//   4. rated or never           → hidden permanently
//   5. non-prod build           → hidden unless the dev-override flag is set
//
// Zero telemetry (D-37 brand constraint): the module must touch nothing but
// chrome.storage.local — asserted structurally by the plan's grep gate and
// behaviourally here (no fetch is stubbed, so any network call would throw).

import { describe, it, expect, beforeEach, vi } from 'vitest';

const storage: Record<string, unknown> = {};

const setSpy = vi.fn(async (obj: Record<string, unknown>) => {
  Object.assign(storage, obj);
});
// chrome.storage.local.get accepts a single key or an array of keys; the
// real API returns an object containing only the keys that are present.
const getSpy = vi.fn(async (keys: string | string[]) => {
  const list = Array.isArray(keys) ? keys : [keys];
  const out: Record<string, unknown> = {};
  for (const k of list) {
    if (k in storage) out[k] = storage[k];
  }
  return out;
});

// quick-261030-f39 (P1 Edge): the Edge Add-ons id is a placeholder until
// Partner Center assigns it. A getter over a mutable value lets a test
// "assign" it without editing src/lib/storeIds.ts; counter.ts reads the id at
// call time, so the change is seen immediately.
const FAKE_EDGE_ID = 'abcdefghijklmnopabcdefghijklmnop';
const edge = vi.hoisted(() => ({ id: 'EDGE_EXTENSION_ID_NOT_YET_ASSIGNED' }));
// quick-261031-3nw (P2 Firefox): same trick for the AMO listing slug.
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

/** Mutable so individual tests can simulate a dev / unpacked build. */
const runtime: { id: string } = { id: 'dpkinbemdemheacegfjbbkclcpbfedif' };

vi.stubGlobal('chrome', {
  runtime,
  storage: { local: { get: getSpy, set: setSpy } },
});

const {
  recordSuccessfulClip,
  getSuccessfulClipCount,
  shouldShowReviewBanner,
  dismissReviewForever,
  reviewUrl,
  isProdBuild,
  REVIEW_COUNT_KEY,
  REVIEW_DISMISSED_KEY,
  REVIEW_DEV_OVERRIDE_KEY,
  REVIEW_THRESHOLD,
  REVIEW_SNOOZE_STEP,
  REVIEW_NEXT_DUE_KEY,
  REVIEW_ASK_KEY,
  getReviewPromptState,
  snoozeReview,
  PROD_CWS_ID,
} = await import('../counter');

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  setSpy.mockClear();
  getSpy.mockClear();
  runtime.id = PROD_CWS_ID;
  edge.id = 'EDGE_EXTENSION_ID_NOT_YET_ASSIGNED';
  amo.slug = 'AMO_SLUG_NOT_YET_ASSIGNED';
});

describe('constants', () => {
  it('uses the literal clipper:-prefixed storage keys', () => {
    expect(REVIEW_COUNT_KEY).toBe('clipper:review:count');
    expect(REVIEW_DISMISSED_KEY).toBe('clipper:review:dismissedForever');
    expect(REVIEW_DEV_OVERRIDE_KEY).toBe('clipper:review:devOverride');
    expect(REVIEW_NEXT_DUE_KEY).toBe('clipper:review:nextDueAt');
    expect(REVIEW_ASK_KEY).toBe('clipper:review:askNumber');
  });

  it('threshold is 10 and the snooze step is 20 (quick-260928-u9o, LD-2/LD-3)', () => {
    expect(REVIEW_THRESHOLD).toBe(10);
    expect(REVIEW_SNOOZE_STEP).toBe(20);
  });

  it('PROD_CWS_ID is the published Chrome Web Store extension id', () => {
    expect(PROD_CWS_ID).toBe('dpkinbemdemheacegfjbbkclcpbfedif');
  });
});

describe('recordSuccessfulClip / getSuccessfulClipCount', () => {
  it('starts at 0 when storage is empty', async () => {
    expect(await getSuccessfulClipCount()).toBe(0);
  });

  it('increments by exactly 1 per call and returns the new count', async () => {
    expect(await recordSuccessfulClip()).toBe(1);
    expect(await recordSuccessfulClip()).toBe(2);
    expect(await recordSuccessfulClip()).toBe(3);
    expect(await getSuccessfulClipCount()).toBe(3);
  });

  it('persists under the literal clipper:review:count key', async () => {
    await recordSuccessfulClip();
    expect(setSpy).toHaveBeenCalledWith({ 'clipper:review:count': 1 });
  });

  it('accumulates on top of a pre-existing stored count', async () => {
    storage['clipper:review:count'] = 11;
    expect(await recordSuccessfulClip()).toBe(12);
  });

  it('treats a corrupt stored count as 0 rather than producing NaN', async () => {
    storage['clipper:review:count'] = 'not-a-number';
    expect(await getSuccessfulClipCount()).toBe(0);
    expect(await recordSuccessfulClip()).toBe(1);
  });
});

describe('shouldShowReviewBanner — threshold gate (no time gate)', () => {
  it('is false below the threshold (9 clips)', async () => {
    for (let i = 0; i < 9; i++) await recordSuccessfulClip();
    expect(await getSuccessfulClipCount()).toBe(9);
    expect(await shouldShowReviewBanner()).toBe(false);
  });

  it('is true at exactly the threshold (10th clip)', async () => {
    for (let i = 0; i < 10; i++) await recordSuccessfulClip();
    expect(await shouldShowReviewBanner()).toBe(true);
  });

  it('stays true after the threshold — shows on EVERY popup open until a button', async () => {
    storage['clipper:review:count'] = 42;
    expect(await shouldShowReviewBanner()).toBe(true);
    expect(await shouldShowReviewBanner()).toBe(true);
    expect(await shouldShowReviewBanner()).toBe(true);
  });

  it('does not consult any time/date key — only the count and the flags', async () => {
    storage['clipper:review:count'] = 10;
    await shouldShowReviewBanner();
    const requested = getSpy.mock.calls.flatMap(([k]) =>
      Array.isArray(k) ? k : [k],
    );
    expect(requested).not.toContain('clipper:review:firstSeenAt');
    expect(requested.every((k) => String(k).startsWith('clipper:review:'))).toBe(
      true,
    );
  });
});

describe('dismissReviewForever (D-39/D-40 — permanent opt-out)', () => {
  it('writes the dismiss flag under the literal key', async () => {
    await dismissReviewForever();
    expect(setSpy).toHaveBeenCalledWith({
      'clipper:review:dismissedForever': true,
    });
  });

  it('forces shouldShowReviewBanner false forever, even far past threshold', async () => {
    storage['clipper:review:count'] = 500;
    expect(await shouldShowReviewBanner()).toBe(true);
    await dismissReviewForever();
    expect(await shouldShowReviewBanner()).toBe(false);
    // further clips must NOT resurrect the banner
    await recordSuccessfulClip();
    await recordSuccessfulClip();
    expect(await shouldShowReviewBanner()).toBe(false);
  });
});

describe('isProdBuild / dev guard (D-42 — never solicit off a non-prod build)', () => {
  it('is true when chrome.runtime.id matches the published CWS id', () => {
    expect(isProdBuild()).toBe(true);
  });

  it('is false for an unpacked / dev extension id', () => {
    runtime.id = 'abcdefghijklmnopabcdefghijklmnop';
    expect(isProdBuild()).toBe(false);
  });

  it('hides the banner on a non-prod build even past the threshold', async () => {
    runtime.id = 'abcdefghijklmnopabcdefghijklmnop';
    storage['clipper:review:count'] = 99;
    expect(await shouldShowReviewBanner()).toBe(false);
  });

  it('shows the banner on a non-prod build when the e2e override flag is set', async () => {
    runtime.id = 'abcdefghijklmnopabcdefghijklmnop';
    storage['clipper:review:count'] = 10;
    storage['clipper:review:devOverride'] = true;
    expect(await shouldShowReviewBanner()).toBe(true);
  });

  it('the dev override does NOT bypass the threshold', async () => {
    runtime.id = 'abcdefghijklmnopabcdefghijklmnop';
    storage['clipper:review:count'] = 9;
    storage['clipper:review:devOverride'] = true;
    expect(await shouldShowReviewBanner()).toBe(false);
  });

  it('the dev override does NOT bypass dismiss-forever', async () => {
    runtime.id = 'abcdefghijklmnopabcdefghijklmnop';
    storage['clipper:review:count'] = 50;
    storage['clipper:review:devOverride'] = true;
    storage['clipper:review:dismissedForever'] = true;
    expect(await shouldShowReviewBanner()).toBe(false);
  });

  it('a non-boolean override value does not enable the banner', async () => {
    runtime.id = 'abcdefghijklmnopabcdefghijklmnop';
    storage['clipper:review:count'] = 50;
    storage['clipper:review:devOverride'] = 'true';
    expect(await shouldShowReviewBanner()).toBe(false);
  });
});

describe('getReviewPromptState — first ask (LD-2, LD-3)', () => {
  it('9 clips is not due', async () => {
    storage['clipper:review:count'] = 9;
    expect(await getReviewPromptState()).toMatchObject({ due: false, count: 9 });
  });

  it('10 clips is due at ask 1, without the "Never" option', async () => {
    storage['clipper:review:count'] = 10;
    expect(await getReviewPromptState()).toEqual({
      due: true,
      count: 10,
      ask: 1,
      offerNever: false,
    });
  });

  it('reads every key in ONE storage get', async () => {
    storage['clipper:review:count'] = 10;
    await getReviewPromptState();
    expect(getSpy).toHaveBeenCalledTimes(1);
    const [keys] = getSpy.mock.calls[0]!;
    expect(new Set(keys as string[])).toEqual(
      new Set([
        'clipper:review:count',
        'clipper:review:dismissedForever',
        'clipper:review:devOverride',
        'clipper:review:nextDueAt',
        'clipper:review:askNumber',
      ]),
    );
  });
});

describe('snoozeReview — "Not now" moves the ask by 20 clips (LD-3)', () => {
  it('at count 10 writes nextDueAt 30 and ask 2, in one set', async () => {
    storage['clipper:review:count'] = 10;
    setSpy.mockClear();
    await snoozeReview();
    expect(setSpy).toHaveBeenCalledTimes(1);
    expect(setSpy).toHaveBeenCalledWith({
      'clipper:review:nextDueAt': 30,
      'clipper:review:askNumber': 2,
    });
    // Not a permanent opt-out.
    expect(storage['clipper:review:dismissedForever']).toBeUndefined();
  });

  it('count 29 after a snooze at 10 is not due; count 30 is due and offers "Never"', async () => {
    storage['clipper:review:count'] = 10;
    await snoozeReview();
    storage['clipper:review:count'] = 29;
    expect((await getReviewPromptState()).due).toBe(false);
    storage['clipper:review:count'] = 30;
    expect(await getReviewPromptState()).toEqual({
      due: true,
      count: 30,
      ask: 2,
      offerNever: true,
    });
  });

  it('a second snooze at count 37 writes nextDueAt 57 and ask 3', async () => {
    storage['clipper:review:count'] = 10;
    await snoozeReview();
    storage['clipper:review:count'] = 37;
    await snoozeReview();
    expect(storage['clipper:review:nextDueAt']).toBe(57);
    expect(storage['clipper:review:askNumber']).toBe(3);
  });
});

describe('getReviewPromptState — terminal and legacy states (LD-3)', () => {
  it('dismissReviewForever is terminal even far past nextDueAt', async () => {
    storage['clipper:review:count'] = 10;
    await snoozeReview();
    await dismissReviewForever();
    storage['clipper:review:count'] = 500;
    expect((await getReviewPromptState()).due).toBe(false);
  });

  it('a legacy install that dismissed forever (no snooze keys) stays dismissed', async () => {
    storage['clipper:review:count'] = 80;
    storage['clipper:review:dismissedForever'] = true;
    expect((await getReviewPromptState()).due).toBe(false);
  });

  it('a legacy install with count 50 and no snooze keys is due at ask 1', async () => {
    storage['clipper:review:count'] = 50;
    expect(await getReviewPromptState()).toEqual({
      due: true,
      count: 50,
      ask: 1,
      offerNever: false,
    });
  });
});

describe('getReviewPromptState — corrupt storage is sanitized (T-u9o-08)', () => {
  it('a non-number nextDueAt falls back to the threshold', async () => {
    storage['clipper:review:count'] = 10;
    storage['clipper:review:nextDueAt'] = '9999';
    expect((await getReviewPromptState()).due).toBe(true);
  });

  it('a non-finite nextDueAt falls back to the threshold', async () => {
    storage['clipper:review:count'] = 10;
    storage['clipper:review:nextDueAt'] = Number.POSITIVE_INFINITY;
    expect((await getReviewPromptState()).due).toBe(true);
  });

  it('a numeric nextDueAt below the threshold is raised to it', async () => {
    storage['clipper:review:count'] = 3;
    storage['clipper:review:nextDueAt'] = 2;
    expect((await getReviewPromptState()).due).toBe(false);
    storage['clipper:review:count'] = 10;
    expect((await getReviewPromptState()).due).toBe(true);
  });

  it('a non-integer askNumber falls back to 1', async () => {
    storage['clipper:review:count'] = 10;
    storage['clipper:review:askNumber'] = 2.5;
    expect(await getReviewPromptState()).toMatchObject({ ask: 1, offerNever: false });
  });

  it('an askNumber below 1 falls back to 1', async () => {
    storage['clipper:review:count'] = 10;
    storage['clipper:review:askNumber'] = 0;
    expect(await getReviewPromptState()).toMatchObject({ ask: 1, offerNever: false });
  });
});

describe('getReviewPromptState — D-42 build guard still holds', () => {
  it('a non-prod runtime id without the override is never due', async () => {
    runtime.id = 'abcdefghijklmnopabcdefghijklmnop';
    storage['clipper:review:count'] = 99;
    expect((await getReviewPromptState()).due).toBe(false);
  });

  it('the override must be strictly true', async () => {
    runtime.id = 'abcdefghijklmnopabcdefghijklmnop';
    storage['clipper:review:count'] = 99;
    storage['clipper:review:devOverride'] = 1;
    expect((await getReviewPromptState()).due).toBe(false);
    storage['clipper:review:devOverride'] = true;
    expect((await getReviewPromptState()).due).toBe(true);
  });
});

describe('reviewUrl (D-42 — hardcoded prod CWS review page)', () => {
  it('points at the published extension review page', () => {
    expect(reviewUrl()).toBe(
      `https://chromewebstore.google.com/detail/${PROD_CWS_ID}/reviews`,
    );
  });

  it('contains the prod id and the /reviews path segment', () => {
    expect(reviewUrl()).toContain('dpkinbemdemheacegfjbbkclcpbfedif');
    expect(reviewUrl()).toContain('/reviews');
  });

  it('does not vary with the running runtime id (never links a dev build)', () => {
    runtime.id = 'abcdefghijklmnopabcdefghijklmnop';
    expect(reviewUrl()).toContain(PROD_CWS_ID);
  });
});

describe('Edge Add-ons build (quick-261030-f39, P1)', () => {
  it('while the Edge id is the placeholder, nothing but the CWS id is prod', async () => {
    runtime.id = 'EDGE_EXTENSION_ID_NOT_YET_ASSIGNED';
    expect(isProdBuild()).toBe(false);
    storage['clipper:review:count'] = 99;
    expect((await getReviewPromptState()).due).toBe(false);
    expect(reviewUrl()).toBe(`https://chromewebstore.google.com/detail/${PROD_CWS_ID}/reviews`);
  });

  it('once assigned, the Edge build is prod and is asked for a review', async () => {
    edge.id = FAKE_EDGE_ID;
    runtime.id = FAKE_EDGE_ID;
    expect(isProdBuild()).toBe(true);
    storage['clipper:review:count'] = REVIEW_THRESHOLD;
    expect((await getReviewPromptState()).due).toBe(true);
  });

  it('the Edge build links its Edge Add-ons listing', () => {
    edge.id = FAKE_EDGE_ID;
    runtime.id = FAKE_EDGE_ID;
    expect(reviewUrl()).toBe(`https://microsoftedge.microsoft.com/addons/detail/${FAKE_EDGE_ID}`);
  });

  it('a Chrome Web Store install (even inside Edge) keeps the CWS listing', () => {
    edge.id = FAKE_EDGE_ID;
    runtime.id = PROD_CWS_ID;
    expect(reviewUrl()).toBe(`https://chromewebstore.google.com/detail/${PROD_CWS_ID}/reviews`);
  });

  it('a dev build never links the Edge listing', () => {
    edge.id = FAKE_EDGE_ID;
    runtime.id = 'ponmlkjihgfedcbaponmlkjihgfedcba';
    expect(isProdBuild()).toBe(false);
    expect(reviewUrl()).toContain(PROD_CWS_ID);
  });
});

describe('Firefox Add-ons build (quick-261031-3nw, P2)', () => {
  const GECKO_ID = 'markdown-web-clipper@users.noreply.github.com';

  it('before the AMO listing exists, the Firefox build is not prod', () => {
    runtime.id = GECKO_ID;
    expect(isProdBuild()).toBe(false);
  });

  it('once the slug is assigned, the Firefox build is prod and links its AMO listing', () => {
    amo.slug = 'markdown-web-clipper';
    runtime.id = GECKO_ID;
    expect(isProdBuild()).toBe(true);
    expect(reviewUrl()).toBe('https://addons.mozilla.org/firefox/addon/markdown-web-clipper/');
  });

  it('a Chrome install keeps the CWS listing after the slug is assigned', () => {
    amo.slug = 'markdown-web-clipper';
    expect(reviewUrl()).toContain(PROD_CWS_ID);
  });
});
