// entrypoints/background/commands.test.ts
// quick-260915-d2v — the Alt+Shift+M ("Copy Markdown to clipboard") shortcut
// silently did nothing on a cold service worker.
//
// WHAT THIS PINS
//   `PROCESS_HTML` is answered ONLY by the offscreen document. The
//   `copy_default` case sent it without first calling
//   `ensureOffscreenDocument()`, so whenever no offscreen document was alive
//   — a fresh service worker, or any time after Chrome's 60s idle close —
//   `runtime.sendMessage` rejected with "Could not establish connection.
//   Receiving end does not exist." `entrypoints/background/index.ts:970`
//   dispatches with `void handleCommand(command)`, so the rejection was
//   swallowed and the user saw nothing at all.
//
// HOW THE FIXTURE REPRODUCES IT
//   The `runtime.sendMessage` stub THROWS that exact error on the
//   `PROCESS_HTML` branch while `offscreenAlive.current` is false, and the
//   `ensureOffscreenDocument` mock is what flips the flag true. So the test
//   fails pre-fix for the same reason the shortcut failed in Chrome, not
//   merely because a call-order assertion was violated.
//
// The `calls` trace array is the idiom the neighbouring
// contextMenus.test.ts already uses for `downloadCalls` / `saveToVaultCalls`.

import { describe, it, expect, beforeEach, vi } from 'vitest';

/** Ordered trace of the two events whose relative order is the whole bug. */
const calls: string[] = [];

/** Whether an offscreen document is currently alive in this fixture. */
const offscreenAlive = { current: false };

/** When set, `ensureOffscreenDocument` rejects with it. */
const offscreenError: { current: Error | null } = { current: null };

/** Page-derived values the debug log must never carry (T-d2v-01). */
const CAPTURE_HTML = '<article>secret page body</article>';
const CAPTURE_URL = 'https://private.example.com/notes/abc123';

/** Every entry handed to the debug ring buffer this run. */
const logEntries: any[] = [];

vi.mock('./offscreen', () => ({
  ensureOffscreenDocument: vi.fn(async () => {
    if (offscreenError.current) throw offscreenError.current;
    calls.push('ensureOffscreenDocument');
    offscreenAlive.current = true;
  }),
  sendToOffscreen: vi.fn((msg: unknown) => (globalThis as any).browser.runtime.sendMessage(msg)),
  registerInPageOffscreenListener: vi.fn(),
}));

/** Every `runClipPipeline` invocation — the clip_default / clip_selection control. */
const runClipPipelineCalls: unknown[][] = [];

/**
 * What `copyToClipboardViaOffscreen` resolves to this run: true when the
 * offscreen document confirmed the write. quick-260928-u9o.
 */
const copyResult = { current: true };

vi.mock('./contextMenus', () => ({
  runClipPipeline: vi.fn(async (...args: unknown[]) => {
    runClipPipelineCalls.push(args);
    return { ok: true, destination: 'download' };
  }),
  copyToClipboardViaOffscreen: vi.fn(async () => copyResult.current),
}));

/**
 * quick-260928-u9o — every review-ask count commands.ts itself made. The
 * runClipPipeline mock above makes no count, so for clip_default /
 * clip_selection any entry here would be a DOUBLE count in production.
 */
const reviewCountCalls: number[] = [];
vi.mock('./reviewPrompt', () => ({
  recordHeadlessClipSuccess: vi.fn(async (tabId: number) => {
    reviewCountCalls.push(tabId);
  }),
}));

/** The content script's CLIP_TAB reply this run. */
const captureOk = { current: true };

vi.mock('@/lib/debug/ringBuffer', () => ({
  appendLog: vi.fn(async (entry: any) => {
    logEntries.push(entry);
  }),
}));

vi.mock('@/lib/dom/captureMode', () => ({
  loadLastMode: vi.fn(async () => 'auto'),
}));
vi.mock('@/lib/images/modes', () => ({
  getImageMode: vi.fn(async () => 'reference'),
}));
vi.mock('@/lib/templates/dispatch', () => ({
  resolveTemplateForDispatch: vi.fn(async () => ({
    templateId: 'builtin:article',
  })),
}));
// quick-261102-2ew — every PROCESS_HTML sender attaches the resolved site rule.
const SITE_RULE = vi.hoisted(() => ({
  id: 'user:strip-nav',
  urlPattern: 'https://*/*',
  priority: 'user',
  extractor: 'defuddle',
  removeSelectors: ['nav'],
  lastEditedAt: 1,
}));
vi.mock('@/lib/site-rules/dispatch', () => ({
  resolveSiteRuleForDispatch: vi.fn(async () => ({ siteRule: SITE_RULE })),
}));
vi.mock('@/lib/messages/sendToTabWithInjection', () => ({
  sendToTabWithInjection: vi.fn(async () =>
    captureOk.current
      ? { ok: true, html: CAPTURE_HTML, url: CAPTURE_URL, title: 'A page' }
      : { ok: false, error: { message: 'no receiver' } },
  ),
}));

/** When false, the offscreen PROCESS_HTML reply is a failure. */
const processOk = { current: true };
vi.mock('@/lib/destinations/lastUsed', () => ({
  loadLastDest: vi.fn(async () => 'download'),
  saveLastDest: vi.fn(async () => undefined),
}));

beforeEach(() => {
  vi.resetModules();
  calls.length = 0;
  runClipPipelineCalls.length = 0;
  logEntries.length = 0;
  offscreenAlive.current = false;
  offscreenError.current = null;
  copyResult.current = true;
  captureOk.current = true;
  processOk.current = true;
  reviewCountCalls.length = 0;
  (globalThis as any).browser = {
    tabs: {
      query: vi.fn(async () => [{ id: 1, url: 'https://example.com/a' }]),
    },
    runtime: {
      sendMessage: vi.fn(async (msg: any) => {
        if (msg?.type === 'PROCESS_HTML') {
          calls.push('PROCESS_HTML');
          if (!offscreenAlive.current) {
            // The literal MV3 rejection when nothing is listening.
            throw new Error(
              'Could not establish connection. Receiving end does not exist.',
            );
          }
          if (!processOk.current) {
            return { ok: false, error: { message: 'extraction failed' } };
          }
          return { ok: true, markdown: '# hi', title: 'A page' };
        }
        return { ok: true };
      }),
    },
  };
  (globalThis as any).chrome = (globalThis as any).browser;
});

async function loadCommands() {
  return await import('./commands');
}

describe('handleCommand copy_default (Alt+Shift+M)', () => {
  it('creates the offscreen document before it sends PROCESS_HTML', async () => {
    const mod = await loadCommands();

    await mod.handleCommand('copy_default');

    expect(calls).toEqual(['ensureOffscreenDocument', 'PROCESS_HTML']);
  });
});

describe('handleCommand copy_default attaches the site rule (quick-261102-2ew)', () => {
  it('PROCESS_HTML carries the rule resolved for the capture url', async () => {
    offscreenAlive.current = true;
    const mod = await loadCommands();

    await mod.handleCommand('copy_default');

    const sent = (globalThis as any).browser.runtime.sendMessage.mock.calls
      .map((c: unknown[]) => c[0])
      .find((m: any) => m?.type === 'PROCESS_HTML');
    expect(sent.siteRule).toEqual(SITE_RULE);
  });
});

describe('handleCommand clip_default / clip_selection (control)', () => {
  it('delegates to runClipPipeline and sends no PROCESS_HTML of its own', async () => {
    const mod = await loadCommands();

    await mod.handleCommand('clip_default');
    await mod.handleCommand('clip_selection');

    // runClipPipeline owns the offscreen guard for these two paths
    // (contextMenus.ts:335, ahead of its own PROCESS_HTML send at :344),
    // so the commands router must not duplicate it.
    expect(runClipPipelineCalls).toHaveLength(2);
    expect(calls).not.toContain('PROCESS_HTML');
  });
});

describe('handleCommand failure reporting', () => {
  it('resolves and logs one structural error entry when the offscreen setup fails', async () => {
    offscreenError.current = new Error('offscreen createDocument failed');
    const mod = await loadCommands();

    // index.ts:970 dispatches with `void handleCommand(command)`. An
    // unhandled rejection there is exactly as invisible as the silent no-op
    // this task exists to remove, so the handler must absorb it.
    await expect(mod.handleCommand('copy_default')).resolves.toBeUndefined();

    expect(logEntries).toHaveLength(1);
    expect(logEntries[0].level).toBe('error');
    expect(logEntries[0].context.command).toBe('copy_default');
    // T-d2v-01: the ring buffer is user-readable and user-copyable, so no
    // page-derived value may reach it.
    const serialized = JSON.stringify(logEntries[0]);
    expect(serialized).not.toContain(CAPTURE_HTML);
    expect(serialized).not.toContain(CAPTURE_URL);
  });
});

describe('review-ask counting (quick-260928-u9o, LD-1)', () => {
  it('copy_default counts once, with the tab id, when the copy was confirmed', async () => {
    const mod = await loadCommands();
    await mod.handleCommand('copy_default');
    expect(reviewCountCalls).toEqual([1]);
  });

  it('copy_default does not count when the offscreen copy failed', async () => {
    copyResult.current = false;
    const mod = await loadCommands();
    await mod.handleCommand('copy_default');
    expect(reviewCountCalls).toEqual([]);
  });

  it('copy_default does not count when capture failed', async () => {
    captureOk.current = false;
    const mod = await loadCommands();
    await mod.handleCommand('copy_default');
    expect(reviewCountCalls).toEqual([]);
  });

  it('copy_default does not count when PROCESS_HTML failed', async () => {
    processOk.current = false;
    const mod = await loadCommands();
    await mod.handleCommand('copy_default');
    expect(reviewCountCalls).toEqual([]);
  });

  it('clip_default and clip_selection add no count of their own (runClipPipeline counts)', async () => {
    const mod = await loadCommands();
    await mod.handleCommand('clip_default');
    await mod.handleCommand('clip_selection');
    expect(runClipPipelineCalls).toHaveLength(2);
    expect(reviewCountCalls).toEqual([]);
  });
});
