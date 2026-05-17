// Tests for src/lib/images/concurrency.ts (Pattern 4 in RESEARCH lines 712-727).
//
// Tiny semaphore — IMG-03 cap (≤4 concurrent fetches). The tests assert the
// observable invariants:
//   1. Cap is respected even when more than `max` tasks are submitted.
//   2. All tasks eventually complete (no deadlock).
//   3. FIFO ordering preserved for completion under cap=1.
//   4. Errors propagate AND release the slot (no stuck cap).
//   5. Return values pass through unchanged.

import { describe, it, expect } from 'vitest';
import { createLimiter } from '../../src/lib/images/concurrency';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('createLimiter', () => {
  it('caps simultaneously-active tasks at `max` even under load', async () => {
    const max = 2;
    const run = createLimiter(max);
    let active = 0;
    let peak = 0;
    const task = async () => {
      active++;
      peak = Math.max(peak, active);
      await sleep(20);
      active--;
    };
    await Promise.all(Array.from({ length: 5 }, () => run(task)));
    expect(peak).toBeLessThanOrEqual(max);
    expect(peak).toBeGreaterThan(0);
  });

  it('completes all tasks when many are submitted (no deadlock)', async () => {
    const run = createLimiter(4);
    let done = 0;
    await Promise.all(
      Array.from({ length: 100 }, () =>
        run(async () => {
          await sleep(1);
          done++;
        }),
      ),
    );
    expect(done).toBe(100);
  });

  it('preserves FIFO completion order with cap=1', async () => {
    const run = createLimiter(1);
    const completed: number[] = [];
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        run(async () => {
          await sleep(2);
          completed.push(i);
        }),
      ),
    );
    expect(completed).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('propagates errors AND releases the slot (cap not stuck)', async () => {
    const run = createLimiter(1);
    await expect(
      run(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    // Subsequent task must still run (slot was released by finally{}).
    const result = await run(async () => 42);
    expect(result).toBe(42);
  });

  it('returns the resolved value of the wrapped function', async () => {
    const run = createLimiter(2);
    await expect(run(async () => 42)).resolves.toBe(42);
  });
});
