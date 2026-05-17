// Tests for src/lib/offscreen/idleTimer.ts (D-22 offscreen idle-close).
//
// Single behavior asserted: start + reset + 60s elapse fires the registered
// close callback; reset pushes expiry out by another 60s. Module state is
// global so we explicitly stopIdleTimer() between tests to keep cases
// isolated.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  startIdleTimer,
  resetIdleTimer,
  stopIdleTimer,
} from '../../src/lib/offscreen/idleTimer';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  stopIdleTimer();
  vi.useRealTimers();
});

describe('idleTimer (D-22)', () => {
  it('fires the registered close callback after the configured threshold', () => {
    const onExpire = vi.fn();
    startIdleTimer(onExpire, 60_000);

    vi.advanceTimersByTime(59_999);
    expect(onExpire).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('resetIdleTimer pushes expiry out by another threshold', () => {
    const onExpire = vi.fn();
    startIdleTimer(onExpire, 60_000);

    // 30s elapses, then reset.
    vi.advanceTimersByTime(30_000);
    expect(onExpire).not.toHaveBeenCalled();
    resetIdleTimer();

    // Another 30s — original timer would have fired, but reset pushed it
    // out — should NOT have fired.
    vi.advanceTimersByTime(30_000);
    expect(onExpire).not.toHaveBeenCalled();

    // 30s more (total 60s since reset) — fires.
    vi.advanceTimersByTime(30_000);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('stopIdleTimer cancels pending expiry without firing', () => {
    const onExpire = vi.fn();
    startIdleTimer(onExpire, 60_000);

    vi.advanceTimersByTime(30_000);
    stopIdleTimer();

    // Far past the threshold — should not fire.
    vi.advanceTimersByTime(120_000);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('startIdleTimer replaces a pending timer (re-arm semantics)', () => {
    const firstCb = vi.fn();
    const secondCb = vi.fn();

    startIdleTimer(firstCb, 60_000);
    vi.advanceTimersByTime(30_000);

    // Re-arm with a different callback. The first timer must be discarded.
    startIdleTimer(secondCb, 60_000);
    vi.advanceTimersByTime(60_000);

    expect(firstCb).not.toHaveBeenCalled();
    expect(secondCb).toHaveBeenCalledTimes(1);
  });

  it('resetIdleTimer is a no-op when no timer is armed', () => {
    // No throw, no callback fire (defensive — the SW dispatcher calls
    // resetIdleTimer on every offscreen-touching branch, and that branch
    // could theoretically fire before the SW main() boot has armed the
    // timer; guard with a no-op).
    expect(() => resetIdleTimer()).not.toThrow();
    vi.advanceTimersByTime(120_000);
    // No assertion to make — just verifying no callback was registered.
  });
});
