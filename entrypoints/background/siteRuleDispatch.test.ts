// @vitest-environment happy-dom
//
// entrypoints/background/siteRuleDispatch.test.ts
//
// quick-261102-2ew — a user site rule must change a REAL clip.
//
// Pre-fix, offscreen applied `siteRule.removeSelectors` / `contentSelector`
// from the PROCESS_HTML envelope, but no sender ever attached one. Only the
// Settings "Test on current tab" button (RUN_SITE_RULE) resolved a rule, so
// a user rule changed that preview and never a clip. Found by the Safari
// feature suite on PR #59; the bug was on every browser.
//
// This file drives the popup path end to end inside one process:
//   CLIP_REQUEST → the real SW onMessage listener (index.ts)
//               → the real offscreen handler (runOffscreenMessage)
//               → Defuddle + Turndown → markdown in the response.
// Only the transport between SW and offscreen is replaced: `sendToOffscreen`
// calls runOffscreenMessage directly, which is exactly what the Firefox
// background page does in production (entrypoints/background/offscreen.ts).
//
// The site-rule registry, its storage reader and the message schemas are
// REAL. chrome.storage.local is a plain in-memory map seeded per test.

import { describe, it, expect, beforeEach, vi } from 'vitest';

// --- SW → offscreen: in-process, through the real handler ----------------
const sentToOffscreen = vi.hoisted(() => [] as unknown[]);
vi.mock('./offscreen', async () => {
  const { runOffscreenMessage } = await import('../offscreen/handler');
  return {
    ensureOffscreenDocument: vi.fn(async () => undefined),
    registerInPageOffscreenListener: vi.fn(),
    sendToOffscreen: vi.fn(
      (msg: unknown) =>
        new Promise((resolve) => {
          sentToOffscreen.push(msg);
          void runOffscreenMessage(msg, resolve);
        }),
    ),
  };
});

// --- Heavy side-effecting SW imports, neutralized
vi.mock('./contextMenus', () => ({
  setupContextMenus: vi.fn(),
  handleContextMenuClick: vi.fn(),
  downloadMarkdown: vi.fn(),
  runClipPipeline: vi.fn(),
}));
vi.mock('./commands', () => ({ handleCommand: vi.fn() }));
vi.mock('@/lib/images/modes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/images/modes')>()),
  getImageMode: vi.fn(async () => 'reference'),
}));
vi.mock('@/lib/picker/inject', () => ({ startPicker: vi.fn() }));

(globalThis as unknown as { defineBackground: (a: unknown) => unknown }).defineBackground = (
  arg: unknown,
) => {
  if (arg == null || typeof arg === 'function') return { main: arg };
  return arg;
};

// --- Browser stub ----------------------------------------------------------
const store: Record<string, unknown> = {};
type Listener = (msg: unknown, sender: { id: string }, sendResponse: (r: unknown) => void) => unknown;
const messageListeners: Listener[] = [];

function installBrowserStub() {
  const noopEvent = { addListener: vi.fn() };
  const stub = {
    runtime: {
      id: 'test-id',
      onInstalled: noopEvent,
      onStartup: noopEvent,
      onConnect: noopEvent,
      onMessageExternal: noopEvent,
      onMessage: { addListener: (cb: Listener) => messageListeners.push(cb) },
      setUninstallURL: vi.fn(),
      getURL: vi.fn((p: string) => `chrome-extension://test-id/${p.replace(/^\//, '')}`),
      getManifest: vi.fn(() => ({ version: '9.9.9' })),
      sendMessage: vi.fn(async () => undefined),
    },
    tabs: {
      create: vi.fn(),
      update: vi.fn(),
      sendMessage: vi.fn(),
      query: vi.fn(async () => []),
      onRemoved: noopEvent,
      onUpdated: noopEvent,
      onActivated: noopEvent,
    },
    commands: { onCommand: noopEvent },
    contextMenus: { onClicked: noopEvent, create: vi.fn(), removeAll: vi.fn() },
    storage: {
      local: {
        get: vi.fn(async (k?: string | string[] | null) => {
          if (typeof k === 'string') return k in store ? { [k]: store[k] } : {};
          if (Array.isArray(k)) {
            return Object.fromEntries(k.filter((x) => x in store).map((x) => [x, store[x]]));
          }
          return { ...store };
        }),
        set: vi.fn(async (o: Record<string, unknown>) => {
          Object.assign(store, o);
        }),
        remove: vi.fn(async () => {}),
      },
      session: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => {}),
        remove: vi.fn(async () => {}),
      },
      onChanged: noopEvent,
    },
    alarms: {
      create: vi.fn(),
      clear: vi.fn(async () => true),
      get: vi.fn(async () => undefined),
      onAlarm: noopEvent,
    },
    permissions: { onRemoved: noopEvent, onAdded: noopEvent, contains: vi.fn(async () => true) },
    scripting: { executeScript: vi.fn(async () => []) },
    action: { setIcon: vi.fn(), setBadgeText: vi.fn(), setTitle: vi.fn() },
    downloads: { download: vi.fn(), onChanged: noopEvent },
  };
  (globalThis as unknown as { browser: typeof stub }).browser = stub;
  (globalThis as unknown as { chrome: typeof stub }).chrome = stub;
}

const USER_RULES_KEY = 'clipper:site-rules:user';
const PAGE_URL = 'https://example.com/posts/site-rule-test';

// Long enough (>200 words) that Defuddle keeps the article and the
// low-word-count fallback does not kick in.
const PARAGRAPH = Array.from(
  { length: 60 },
  (_, i) => `Sentence ${i} of the main article body keeps this page well above the threshold.`,
).join(' ');

const HTML = `<!doctype html><html><head><title>Site rule test</title></head><body>
<article>
  <h1>Site rule test</h1>
  <p>${PARAGRAPH}</p>
  <div class="field-note"><p>RULE-TARGET-MARKER this paragraph is ordinary article text that only the rule removes.</p></div>
  <p>${PARAGRAPH}</p>
</article>
</body></html>`;

function userRule(urlPattern: string) {
  return {
    id: 'user:strip-field-note',
    urlPattern,
    priority: 'user' as const,
    extractor: 'defuddle' as const,
    removeSelectors: ['.field-note'],
    lastEditedAt: 1,
  };
}

async function bootSw(): Promise<void> {
  const mod = await import('./index');
  (mod as { default: { main: () => void } }).default.main();
}

/** Send one popup CLIP_REQUEST through every registered listener. */
function clipRequest(): Promise<{ ok: boolean; markdown?: string }> {
  return new Promise((resolve) => {
    const msg = { type: 'CLIP_REQUEST', html: HTML, url: PAGE_URL, mode: 'auto' };
    for (const l of messageListeners) l(msg, { id: 'test-id' }, resolve as (r: unknown) => void);
  });
}

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
  messageListeners.length = 0;
  sentToOffscreen.length = 0;
  installBrowserStub();
  vi.resetModules();
});

describe('CLIP_REQUEST applies the matching user site rule (quick-261102-2ew)', () => {
  it('control: with no user rule the marked block is in the markdown', async () => {
    await bootSw();
    const res = await clipRequest();
    expect(res.ok).toBe(true);
    expect(res.markdown).toContain('RULE-TARGET-MARKER');
    expect((sentToOffscreen[0] as { siteRule?: unknown }).siteRule).toBeUndefined();
  });

  it("a MATCHING user rule's removeSelectors removes the block from the clip", async () => {
    const rule = userRule('https://example.com/posts/*');
    store[USER_RULES_KEY] = { [rule.id]: rule };
    await bootSw();
    const res = await clipRequest();
    expect(res.ok).toBe(true);
    expect(res.markdown).toContain('Sentence 0 of the main article body');
    expect(res.markdown).not.toContain('RULE-TARGET-MARKER');
    // The rule rode on the PROCESS_HTML envelope — the contract this fix adds.
    expect((sentToOffscreen[0] as { siteRule?: { id: string } }).siteRule?.id).toBe(rule.id);
  });

  it('a NON-matching user rule leaves the clip unchanged', async () => {
    const rule = userRule('https://other.example.org/*');
    store[USER_RULES_KEY] = { [rule.id]: rule };
    await bootSw();
    const res = await clipRequest();
    expect(res.ok).toBe(true);
    expect(res.markdown).toContain('RULE-TARGET-MARKER');
    expect((sentToOffscreen[0] as { siteRule?: unknown }).siteRule).toBeUndefined();
  });
});
