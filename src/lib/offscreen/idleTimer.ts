// src/lib/offscreen/idleTimer.ts
//
// D-22 (CONTEXT.md): the offscreen document closes after 60s of idle, then
// reopens cleanly via the race-safe `ensureOffscreenDocument` from plan-01
// on the next clip. This module owns ONLY the timer; the SW dispatcher
// (entrypoints/background/index.ts) wires `onExpire` to
// `chrome.offscreen.closeDocument()` and calls `resetIdleTimer()` on every
// PROCESS_HTML / SAVE_TO_VAULT branch entry.
//
// Why module-level state (vs. caller-managed): the SW dispatcher is itself
// a singleton; making the dispatcher track its own `let timerId = ...` adds
// noise. A module wraps the singleton + provides a clean test surface
// (start / reset / stop). RESEARCH §D-22 line 359 explicitly recommends
// the single call site at the top of every offscreen-touching branch.
//
// 45-90s tunability per CONTEXT.md `<specifics>` line 245 — default 60s
// per the PRD; callers can override `thresholdMs` if profiling shows
// benefit. v1 ships at 60s.

let timerId: ReturnType<typeof setTimeout> | null = null;
let onExpire: (() => void) | null = null;
let currentThresholdMs = 60_000;

const DEFAULT_THRESHOLD_MS = 60_000;

/**
 * Arm the idle timer. Idempotent — repeated calls re-arm with the same
 * threshold and replace the registered callback. Pass `onExpireCb` once
 * at SW boot; subsequent `resetIdleTimer()` calls reuse the registered
 * callback.
 */
export function startIdleTimer(
  onExpireCb: () => void,
  thresholdMs: number = DEFAULT_THRESHOLD_MS,
): void {
  onExpire = onExpireCb;
  currentThresholdMs = thresholdMs;
  if (timerId !== null) {
    clearTimeout(timerId);
  }
  timerId = setTimeout(() => {
    timerId = null;
    onExpire?.();
  }, thresholdMs);
}

/**
 * Reset the idle countdown, pushing expiry out by another `thresholdMs`.
 * No-op if no timer is currently armed (caller should have invoked
 * `startIdleTimer` first; defensive no-op keeps the dispatcher single-
 * branch instead of conditional).
 */
export function resetIdleTimer(): void {
  if (timerId === null || onExpire === null) return;
  clearTimeout(timerId);
  const cb = onExpire; // capture in case onExpire is reassigned mid-flight
  timerId = setTimeout(() => {
    timerId = null;
    cb();
  }, currentThresholdMs);
}

/**
 * Cancel any pending expiry without firing the callback. Used at SW
 * shutdown / batch-tab disconnect so a closing offscreen doesn't get
 * a stale closeDocument call mid-tear-down.
 */
export function stopIdleTimer(): void {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
  onExpire = null;
}
