// entrypoints/background/reviewPrompt.test.ts
// quick-260928-u9o — the service-worker side of the Chrome Web Store review ask.
//
// WHAT THIS PINS
//   Headless clips (keyboard shortcuts, the right-click menu, guided AI-chat
//   finalize) never reached `recordSuccessfulClip()`, so a user who never opens
//   the popup was never counted and never asked. `recordHeadlessClipSuccess` is
//   the single SW-side entry point those paths now call. It must count, and it
//   must NEVER throw: GUIDED_CLIP_FINALIZE turns any throw out of
//   runClipPipeline into a failure banner, and a finished clip must not be
//   reported as failed because a counter write went wrong.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const storage: Record<string, unknown> = {};

/** When set, `storage.local.get` rejects with it. */
const getError: { current: Error | null } = { current: null };

const getSpy = vi.fn(async (keys: string | string[]) => {
  if (getError.current) throw getError.current;
  const list = Array.isArray(keys) ? keys : [keys];
  const out: Record<string, unknown> = {};
  for (const k of list) {
    if (k in storage) out[k] = storage[k];
  }
  return out;
});
const setSpy = vi.fn(async (obj: Record<string, unknown>) => {
  Object.assign(storage, obj);
});

const runtime: { id: string } = { id: 'dpkinbemdemheacegfjbbkclcpbfedif' };

// quick-261030-f39 (P1 Edge): lets a test "assign" the Edge Add-ons id, which
// is a placeholder in src/lib/storeIds.ts until Partner Center assigns it.
const EDGE_PLACEHOLDER = 'EDGE_EXTENSION_ID_NOT_YET_ASSIGNED';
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

beforeEach(() => {
  vi.resetModules();
  for (const k of Object.keys(storage)) delete storage[k];
  getError.current = null;
  getSpy.mockClear();
  setSpy.mockClear();
  runtime.id = 'dpkinbemdemheacegfjbbkclcpbfedif';
  edge.id = EDGE_PLACEHOLDER;
  (globalThis as any).browser = {
    runtime,
    storage: { local: { get: getSpy, set: setSpy } },
    tabs: {
      sendMessage: vi.fn(async () => ({ ok: true })),
      create: vi.fn(async () => ({ id: 99 })),
    },
  };
  (globalThis as any).chrome = (globalThis as any).browser;
});

async function load() {
  return await import('./reviewPrompt');
}

describe('recordHeadlessClipSuccess (LD-1)', () => {
  it('raises the running clip count by exactly one', async () => {
    storage['clipper:review:count'] = 3;
    const mod = await load();

    await mod.recordHeadlessClipSuccess(7);

    expect(storage['clipper:review:count']).toBe(4);
  });

  it('never throws when storage fails, and leaves the count untouched', async () => {
    storage['clipper:review:count'] = 3;
    getError.current = new Error('storage is broken');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const mod = await load();

    await expect(mod.recordHeadlessClipSuccess(7)).resolves.toBeUndefined();

    expect(storage['clipper:review:count']).toBe(3);
    expect(setSpy).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

// ── Task 3: the in-page card offer (LD-4) ─────────────────────────────────

function sendMessageMock() {
  return (globalThis as any).browser.tabs.sendMessage as ReturnType<typeof vi.fn>;
}
function tabsCreateMock() {
  return (globalThis as any).browser.tabs.create as ReturnType<typeof vi.fn>;
}

describe('recordHeadlessClipSuccess offers the in-page card when due (LD-4)', () => {
  it('sends SHOW_REVIEW_CARD to the top frame when the 10th clip makes the ask due', async () => {
    storage['clipper:review:count'] = 9;
    const mod = await load();

    await mod.recordHeadlessClipSuccess(7);

    expect(sendMessageMock()).toHaveBeenCalledTimes(1);
    expect(sendMessageMock()).toHaveBeenCalledWith(
      7,
      { type: 'SHOW_REVIEW_CARD', count: 10, offerNever: false },
      { frameId: 0 },
    );
  });

  it('carries offerNever from the second ask on', async () => {
    storage['clipper:review:count'] = 29;
    storage['clipper:review:nextDueAt'] = 30;
    storage['clipper:review:askNumber'] = 2;
    const mod = await load();

    await mod.recordHeadlessClipSuccess(7);

    expect(sendMessageMock()).toHaveBeenCalledWith(
      7,
      { type: 'SHOW_REVIEW_CARD', count: 30, offerNever: true },
      { frameId: 0 },
    );
  });

  it('sends nothing when not due', async () => {
    storage['clipper:review:count'] = 3;
    const mod = await load();
    await mod.recordHeadlessClipSuccess(7);
    expect(sendMessageMock()).not.toHaveBeenCalled();
  });

  it('sends nothing when dismissed forever', async () => {
    storage['clipper:review:count'] = 50;
    storage['clipper:review:dismissedForever'] = true;
    const mod = await load();
    await mod.recordHeadlessClipSuccess(7);
    expect(sendMessageMock()).not.toHaveBeenCalled();
  });

  it('sends nothing on a non-prod runtime id without the override (D-42)', async () => {
    runtime.id = 'abcdefghijklmnopabcdefghijklmnop';
    storage['clipper:review:count'] = 50;
    const mod = await load();
    await mod.recordHeadlessClipSuccess(7);
    expect(sendMessageMock()).not.toHaveBeenCalled();
  });

  it('a rejecting sendMessage never throws out of recordHeadlessClipSuccess', async () => {
    storage['clipper:review:count'] = 9;
    sendMessageMock().mockImplementation(async () => {
      throw new Error('Could not establish connection. Receiving end does not exist.');
    });
    const mod = await load();
    await expect(mod.recordHeadlessClipSuccess(7)).resolves.toBeUndefined();
  });

  it('a synchronously throwing sendMessage never throws out either', async () => {
    storage['clipper:review:count'] = 9;
    sendMessageMock().mockImplementation(() => {
      throw new Error('sync throw');
    });
    const mod = await load();
    await expect(mod.recordHeadlessClipSuccess(7)).resolves.toBeUndefined();
  });

  it('a receiver that never answers does not stall the clip', async () => {
    storage['clipper:review:count'] = 9;
    sendMessageMock().mockImplementation(() => new Promise(() => {}));
    const mod = await load();
    const settled = await Promise.race([
      mod.recordHeadlessClipSuccess(7).then(() => 'done'),
      new Promise((r) => setTimeout(() => r('stalled'), 200)),
    ]);
    expect(settled).toBe('done');
  });
});

describe('handleReviewCardAction — the SW side of the card buttons (T-u9o-02)', () => {
  const tabSender = { id: 'ext', tab: { id: 7 } } as any;

  it("'rate' while due: dismissedForever + opens the published reviews URL", async () => {
    storage['clipper:review:count'] = 10;
    const mod = await load();
    const res = await mod.handleReviewCardAction('rate', tabSender);
    expect(res).toEqual({ ok: true });
    expect(storage['clipper:review:dismissedForever']).toBe(true);
    expect(tabsCreateMock()).toHaveBeenCalledWith({
      url: 'https://chromewebstore.google.com/detail/dpkinbemdemheacegfjbbkclcpbfedif/reviews',
    });
  });

  it("'not-now' while due: nextDueAt = count + 20 and ask + 1", async () => {
    storage['clipper:review:count'] = 12;
    const mod = await load();
    const res = await mod.handleReviewCardAction('not-now', tabSender);
    expect(res).toEqual({ ok: true });
    expect(storage['clipper:review:nextDueAt']).toBe(32);
    expect(storage['clipper:review:askNumber']).toBe(2);
    expect(storage['clipper:review:dismissedForever']).toBeUndefined();
    expect(tabsCreateMock()).not.toHaveBeenCalled();
  });

  it("'never' on the first ask is refused, with no write", async () => {
    storage['clipper:review:count'] = 10;
    const mod = await load();
    setSpy.mockClear();
    const res = await mod.handleReviewCardAction('never', tabSender);
    expect(res).toEqual({ ok: false });
    expect(setSpy).not.toHaveBeenCalled();
  });

  it("'never' from the second ask sets dismissedForever", async () => {
    storage['clipper:review:count'] = 30;
    storage['clipper:review:nextDueAt'] = 30;
    storage['clipper:review:askNumber'] = 2;
    const mod = await load();
    const res = await mod.handleReviewCardAction('never', tabSender);
    expect(res).toEqual({ ok: true });
    expect(storage['clipper:review:dismissedForever']).toBe(true);
    expect(tabsCreateMock()).not.toHaveBeenCalled();
  });

  it('with no sender.tab, any action is refused', async () => {
    storage['clipper:review:count'] = 10;
    const mod = await load();
    setSpy.mockClear();
    for (const a of ['rate', 'not-now', 'never'] as const) {
      expect(await mod.handleReviewCardAction(a, { id: 'ext' } as any)).toEqual({ ok: false });
    }
    expect(setSpy).not.toHaveBeenCalled();
    expect(tabsCreateMock()).not.toHaveBeenCalled();
  });

  it('while not due, any action is refused', async () => {
    storage['clipper:review:count'] = 3;
    const mod = await load();
    setSpy.mockClear();
    for (const a of ['rate', 'not-now', 'never'] as const) {
      expect(await mod.handleReviewCardAction(a, tabSender)).toEqual({ ok: false });
    }
    expect(setSpy).not.toHaveBeenCalled();
    expect(tabsCreateMock()).not.toHaveBeenCalled();
  });

  it("'rate' on the Edge Add-ons build opens the Edge listing (quick-261030-f39)", async () => {
    edge.id = FAKE_EDGE_ID;
    runtime.id = FAKE_EDGE_ID;
    storage['clipper:review:count'] = 10;
    const mod = await load();
    const res = await mod.handleReviewCardAction('rate', tabSender);
    expect(res).toEqual({ ok: true });
    expect(tabsCreateMock()).toHaveBeenCalledWith({
      url: `https://microsoftedge.microsoft.com/addons/detail/${FAKE_EDGE_ID}`,
    });
  });

  it('the Edge build is never asked while its id is the placeholder (quick-261030-f39)', async () => {
    runtime.id = FAKE_EDGE_ID; // installed from Edge, but the code does not know the id yet
    storage['clipper:review:count'] = 10;
    const mod = await load();
    const res = await mod.handleReviewCardAction('rate', tabSender);
    expect(res).toEqual({ ok: false });
    expect(tabsCreateMock()).not.toHaveBeenCalled();
  });
});
