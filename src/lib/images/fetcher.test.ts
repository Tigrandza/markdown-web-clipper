// src/lib/images/fetcher.test.ts
//
// Phase 4 plan-11 (gap closure Test 2 BLOCKER):
// AbortSignal-aware fetchImage tests. Documents the contract that:
//
//   1. A pre-aborted outer signal short-circuits the network call entirely.
//   2. A per-image 15s timeout aborts hung fetches (CDN-no-reply scenarios).
//   3. Successful fetches are NOT timed out / aborted.
//   4. An outer caller's mid-flight abort propagates to the in-flight fetch.
//
// Existing T-IMG-01 / T-IMG-02 / T-IMG-03 tests live at
// __tests__/images/fetcher.test.ts and continue to cover SSRF + size cap +
// cookie isolation. This colocated file holds the new AbortSignal surface
// added by plan-11 so the must-have artifact path
// `src/lib/images/fetcher.test.ts` is satisfied without churning the
// existing fixture.
//
// Chrome compatibility: this surface uses MANUAL signal composition
// (AbortController + addEventListener('abort') forwarding) instead of
// AbortSignal.any (Chrome 124+). The project's CLAUDE.md floor is Chrome
// 116+ — AbortSignal.any would TypeError on Chrome 116-123.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fetchImage } from './fetcher';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('fetchImage — AbortSignal surface (Phase 4 plan-11)', () => {
  it('rejects immediately with AbortError when outer signal is already aborted (no fetch invoked)', async () => {
    const fetchMock = vi.fn(async () => ({
      headers: new Map(),
      blob: async () => new Blob([new Uint8Array(4)], { type: 'image/png' }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const ctrl = new AbortController();
    ctrl.abort();

    let caught: unknown;
    try {
      await fetchImage('https://example.com/picture.png', { signal: ctrl.signal });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).name).toBe('AbortError');
    // Pre-aborted fast-path: zero fetch invocations.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('per-image timeout fires AbortSignal.timeout and aborts the fetch when the network hangs', async () => {
    // We use a small REAL timeoutMs (50ms) instead of vi.useFakeTimers
    // because AbortSignal.timeout is backed by Node's internal
    // setWeakAbortSignalTimeout primitive — NOT the public setTimeout
    // that vi.useFakeTimers intercepts. Fake-timer advances do not fire
    // the abort. 50ms real time is comfortably under the test runner's
    // 5s default and verifies the manual-composition contract: the
    // per-image timeout signal's abort propagates to the inner fetch
    // signal exactly as it would at the production 15_000ms cap.
    const fetchMock = vi.fn(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              const reason = init.signal?.reason;
              if (reason instanceof Error) {
                reject(reason);
              } else {
                reject(new DOMException('Aborted', 'AbortError'));
              }
            },
            { once: true },
          );
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    let caught: unknown;
    try {
      await fetchImage('https://example.com/slow.png', { timeoutMs: 50 });
    } catch (err) {
      caught = err;
    }
    // Either AbortError (forwarded from inner controller's reject) or
    // TimeoutError (DOMException from AbortSignal.timeout) is acceptable
    // — the existing per-image catch in offscreen/main.ts:594 maps any
    // thrown error to imageMap[url].error='fetch'.
    expect(caught).toBeInstanceOf(Error);
    const name = (caught as Error).name;
    expect(['AbortError', 'TimeoutError']).toContain(name);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('successful fast fetch resolves normally without firing any timer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        headers: new Map(),
        blob: async () => new Blob([new Uint8Array(4)], { type: 'image/png' }),
      })),
    );

    const out = await fetchImage('https://example.com/fast.png');
    expect(out.blob).toBeInstanceOf(Blob);
    expect(out.mime).toBe('image/png');
    expect(out.ext).toBe('.png');
  });

  it('forwards a mid-flight outer abort to the in-flight fetch (manual composition)', async () => {
    // The fetch mock holds the request open until its signal aborts.
    const fetchMock = vi.fn(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const ctrl = new AbortController();
    const promise = fetchImage('https://example.com/midflight.png', {
      signal: ctrl.signal,
    });

    // Yield so fetch is in flight, then abort the OUTER controller. The
    // manual addEventListener('abort') forwarding inside fetchImage MUST
    // propagate to the inner fetch.
    await Promise.resolve();
    ctrl.abort();

    let caught: unknown;
    try {
      await promise;
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).name).toBe('AbortError');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
