// src/lib/images/concurrency.ts
//
// Tiny semaphore. RESEARCH §Pattern 4 lines 712-727 + §Don't Hand-Roll line
// 415: avoid pulling in p-limit (~1KB) for what is a 10-LOC primitive.
//
// IMG-03 cap: ≤4 concurrent image fetches in plan 02-05. Returned `run`
// function wraps a thunk and resolves to its value, releasing the slot
// (and waking the next queued task) in `finally`.
//
// Invariants asserted by tests:
//   - never more than `max` tasks running simultaneously
//   - errors propagate AND release the slot (no stuck cap)
//   - FIFO ordering preserved
//   - return values pass through unchanged

export function createLimiter(max: number) {
  let active = 0;
  const queue: Array<() => void> = [];

  const next = () => {
    if (queue.length && active < max) {
      active++;
      // queue.shift() is the resolver of an awaiting Promise; calling it
      // releases the awaiting `run` to enter the try{} block below.
      queue.shift()!();
    }
  };

  return async function run<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) {
      await new Promise<void>((r) => queue.push(r));
    } else {
      active++;
    }
    try {
      return await fn();
    } finally {
      active--;
      next();
    }
  };
}
