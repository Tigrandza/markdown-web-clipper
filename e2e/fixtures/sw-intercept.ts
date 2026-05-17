// e2e/fixtures/sw-intercept.ts
//
// Service-worker-side interceptors. Page-level `context.addInitScript`
// only runs in document contexts (popup, options, content scripts), NOT
// inside the SW. Some test contracts need to capture SW-driven calls —
// most importantly `browser.tabs.update({url:'obsidian://...'})` from the
// OBSIDIAN_OPEN handler at entrypoints/background/index.ts:819.
//
// Why this matters:
//   When tests use the article-tab pattern (real article + popup as
//   second tab) and unstub OBSIDIAN_OPEN, the SW receives the message
//   and calls `browser.tabs.update({url:'obsidian://...'})`. Without an
//   interceptor, Chromium would either spawn the OS handler or navigate
//   the active tab away. We wrap the SW's chrome.tabs.update so the
//   call is captured and obsidian:// URLs are stub-resolved.
//
// What it captures (on the SW global object):
//   self.__swCapture = {
//     tabsUpdates: Array<{tabId?: number, props: chrome.tabs.UpdateProperties}>
//   }
//
// API:
//   await installSwTabsUpdateInterceptor(context)
//     — installs the SW-side wrapper. Idempotent within a context.
//   await readSwTabsUpdates(context)
//     — returns the captured list from the SW global.
//   await resetSwCapture(context)
//     — clears the captured arrays without re-installing.

import type { BrowserContext, Worker } from '@playwright/test';

export interface SwTabsUpdate {
  tabId?: number;
  props: { url?: string } & Record<string, unknown>;
}

/** Lookup the SW for the loaded extension, waiting if needed. */
async function getServiceWorker(context: BrowserContext): Promise<Worker> {
  let [sw] = context.serviceWorkers();
  if (!sw) {
    sw = await context.waitForEvent('serviceworker');
  }
  return sw;
}

/**
 * Wrap the SW's chrome.tabs.update so obsidian:// URIs (and any other URL
 * we don't want navigated against) are captured without firing real
 * navigation. Non-obsidian URLs pass through to the real implementation
 * so existing flows that legitimately update tabs (focus calls, etc.) are
 * unaffected.
 */
export async function installSwTabsUpdateInterceptor(
  context: BrowserContext,
): Promise<void> {
  const sw = await getServiceWorker(context);
  await sw.evaluate(() => {
    const g = self as unknown as {
      __swCapture?: { tabsUpdates: SwTabsUpdate[] };
      chrome: typeof chrome;
    };
    if (g.__swCapture) return; // idempotent
    g.__swCapture = { tabsUpdates: [] };

    interface SwTabsUpdate {
      tabId?: number;
      props: { url?: string } & Record<string, unknown>;
    }

    const realUpdate = chrome.tabs.update.bind(chrome.tabs) as (
      ...args: unknown[]
    ) => Promise<chrome.tabs.Tab | undefined>;

    chrome.tabs.update = (async (...args: unknown[]) => {
      let tabId: number | undefined;
      let props: { url?: string } & Record<string, unknown>;
      if (typeof args[0] === 'number') {
        tabId = args[0];
        props = (args[1] ?? {}) as { url?: string } & Record<string, unknown>;
      } else {
        props = (args[0] ?? {}) as { url?: string } & Record<string, unknown>;
      }
      g.__swCapture!.tabsUpdates.push({ tabId, props });
      const url = typeof props.url === 'string' ? props.url : '';
      // Intercept obsidian:// — would otherwise spawn OS handler.
      if (url.startsWith('obsidian://')) {
        return {
          id: tabId ?? -1,
          url,
          index: 0,
          pinned: false,
          highlighted: false,
          active: true,
          incognito: false,
          windowId: 1,
          discarded: false,
          autoDiscardable: true,
          groupId: -1,
        } as unknown as chrome.tabs.Tab;
      }
      // Pass-through for everything else (extension reload, focus calls, etc.)
      return realUpdate(...args);
    }) as typeof chrome.tabs.update;
  });
}

/** Snapshot the SW's captured tabs.update calls. */
export async function readSwTabsUpdates(
  context: BrowserContext,
): Promise<SwTabsUpdate[]> {
  const sw = await getServiceWorker(context);
  return (await sw.evaluate(() => {
    const g = self as unknown as { __swCapture?: { tabsUpdates: unknown[] } };
    return (g.__swCapture?.tabsUpdates ?? []) as unknown[];
  })) as SwTabsUpdate[];
}

/** Reset the SW capture arrays without re-installing the wrapper. */
export async function resetSwCapture(context: BrowserContext): Promise<void> {
  const sw = await getServiceWorker(context);
  await sw.evaluate(() => {
    const g = self as unknown as { __swCapture?: { tabsUpdates: unknown[] } };
    if (g.__swCapture) g.__swCapture.tabsUpdates = [];
  });
}

export interface SwFetchCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
}

/**
 * Wrap the SW's `fetch` so SW-side network calls are captured and
 * answered with synthetic responses. Page-side `globalThis.fetch`
 * monkey-patches don't catch SW-context fetches (the SW has its own
 * globalThis), so this wrapper covers the SW side. Without it the SW
 * would try real network calls and either flake or leak.
 *
 * Captured calls land on `self.__swFetchCapture.calls`. The wrapper
 * reads `self.__swFetchStubs` for per-URL response shapes; specs override
 * via `setSwFetchStub(context, regex, {status, body})`.
 */
export async function installSwFetchInterceptor(
  context: BrowserContext,
): Promise<void> {
  const sw = await getServiceWorker(context);
  await sw.evaluate(() => {
    interface FetchCapture {
      calls: SwFetchCall[];
    }
    interface FetchStubEntry {
      pattern: string;
      status: number;
      body: string;
      headers: Record<string, string>;
    }
    interface SwFetchCall {
      url: string;
      method: string;
      headers: Record<string, string>;
      body: string | null;
    }
    const g = self as unknown as {
      __swFetchCapture?: FetchCapture;
      __swFetchStubs?: FetchStubEntry[];
    };
    if (g.__swFetchCapture) return; // idempotent
    g.__swFetchCapture = { calls: [] };
    g.__swFetchStubs ??= [
      // Default gist creation success.
      {
        pattern: '^https://api\\.github\\.com/gists',
        status: 201,
        body: JSON.stringify({
          html_url: 'https://gist.github.com/u/abc123',
          files: { 'tab-1.md': { truncated: false } },
        }),
        headers: { 'content-type': 'application/json' },
      },
      // Default GitHub PAT scope check (validatePat hits /user).
      {
        pattern: '^https://api\\.github\\.com/user',
        status: 200,
        body: JSON.stringify({
          login: 'mock-user',
          'x-oauth-scopes': 'gist',
        }),
        headers: {
          'content-type': 'application/json',
          'x-oauth-scopes': 'gist',
        },
      },
    ];

    const realFetch = self.fetch.bind(self);
    self.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      const stub = g.__swFetchStubs!.find((s) => new RegExp(s.pattern).test(url));
      if (stub) {
        const headersOut: Record<string, string> = {};
        if (init?.headers) {
          if (init.headers instanceof Headers) {
            init.headers.forEach((v, k) => {
              headersOut[k] = v;
            });
          } else if (Array.isArray(init.headers)) {
            for (const [k, v] of init.headers) headersOut[k] = v;
          } else {
            Object.assign(headersOut, init.headers as Record<string, string>);
          }
        }
        const body =
          init?.body == null
            ? null
            : typeof init.body === 'string'
              ? init.body
              : (() => {
                  try {
                    return String(init.body);
                  } catch {
                    return null;
                  }
                })();
        g.__swFetchCapture!.calls.push({
          url,
          method: (init?.method ?? 'GET').toUpperCase(),
          headers: headersOut,
          body,
        });
        return new Response(stub.body, {
          status: stub.status,
          headers: stub.headers,
        });
      }
      return realFetch(input as RequestInfo, init);
    }) as typeof fetch;
  });
}

/**
 * Override or append a SW-side fetch stub. Patterns are anchored regexes
 * matched in registration order; the FIRST match wins, so override-by-
 * specificity is the caller's responsibility.
 */
export async function setSwFetchStub(
  context: BrowserContext,
  pattern: string,
  response: { status: number; body: string; headers?: Record<string, string> },
): Promise<void> {
  const sw = await getServiceWorker(context);
  await sw.evaluate(
    ({ pattern, status, body, headers }) => {
      const g = self as unknown as {
        __swFetchStubs?: Array<{
          pattern: string;
          status: number;
          body: string;
          headers: Record<string, string>;
        }>;
      };
      g.__swFetchStubs ??= [];
      // Prepend so this entry wins against earlier entries with broader patterns.
      g.__swFetchStubs.unshift({
        pattern,
        status,
        body,
        headers: headers ?? { 'content-type': 'application/json' },
      });
    },
    { pattern, status: response.status, body: response.body, headers: response.headers },
  );
}

/** Read the SW-side fetch capture log. */
export async function readSwFetchCalls(
  context: BrowserContext,
): Promise<SwFetchCall[]> {
  const sw = await getServiceWorker(context);
  return (await sw.evaluate(() => {
    const g = self as unknown as { __swFetchCapture?: { calls: unknown[] } };
    return (g.__swFetchCapture?.calls ?? []) as unknown[];
  })) as SwFetchCall[];
}
