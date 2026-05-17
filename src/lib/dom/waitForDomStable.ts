// src/lib/dom/waitForDomStable.ts
// RESEARCH.md §Pattern 5 (lines 420-462) — SPA-01 implementation.
//
// Waits for the page DOM to stabilize before extraction kicks off:
//   - quietMs: minimum quiet period (no mutations) before resolving — default 600ms
//   - timeoutMs: hard ceiling regardless of mutation activity — default 4000ms
//
// Strategy:
//   1. Observe document.body via MutationObserver. Every mutation resets a
//      `quietMs` debounce timer.
//   2. Trigger the lazy-image scroll-trick once at the start (scroll to bottom,
//      then back to top on the next frame) so IntersectionObserver-based
//      lazy loaders fire their loads.
//   3. Two safety nets resolve regardless: a hard timeout at timeoutMs, and a
//      kickstart timer in case no mutations fire at all.
//   4. A `settled` flag prevents double-resolution and cleans up timers/observer
//      whichever path wins the race.

export function waitForDomStable({
  quietMs = 600,
  timeoutMs = 4000,
}: { quietMs?: number; timeoutMs?: number } = {}): Promise<void> {
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let hardTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const settle = () => {
      if (settled) return;
      settled = true;
      observer.disconnect();
      if (timer) clearTimeout(timer);
      if (hardTimer) clearTimeout(hardTimer);
      resolve();
    };

    const observer = new MutationObserver(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(settle, quietMs);
    });

    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });

    // Lazy-image scroll trick: scroll to bottom then back to top on the next
    // frame so IntersectionObserver-based loaders fire.
    if (typeof window !== 'undefined' && document.documentElement) {
      const scrollHeight = document.documentElement.scrollHeight;
      window.scrollTo(0, scrollHeight);
      requestAnimationFrame(() => window.scrollTo(0, 0));
    }

    // Hard timeout fallback: always wins if reached.
    hardTimer = setTimeout(settle, timeoutMs);

    // Kickstart: if no mutations fire at all, we still need to resolve at quietMs.
    timer = setTimeout(settle, quietMs);
  });
}
