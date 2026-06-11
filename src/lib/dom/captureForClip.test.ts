// src/lib/dom/captureForClip.test.ts
//
// quick-260610-097 unit tests for src/lib/dom/captureForClip.ts — the capture
// orchestrator behind the CS CLIP_TAB/RECAPTURE branch.
//
// Contract locked in here:
//   'selection'  — serializeDom runs IMMEDIATELY (waitForDomStable is NEVER
//                  called); an empty serialization produces an explicit
//                  { ok:false, error:{ code:'NO_SELECTION' } } result instead
//                  of an ok:true / html:'' envelope.
//   'auto'       — waitForDomStable runs BEFORE serializeDom (legacy order);
//                  empty html still resolves ok:true (no NO_SELECTION guard).
//   'full-page'  — identical ordering + no-guard semantics to 'auto'.
//
// Deps are injected via the second parameter (vi.fn() spies) — no module
// mocking needed; mirrors serializeDom.test.ts colocated-test conventions.

import { describe, it, expect, vi } from 'vitest';
import { captureForClip } from './captureForClip';

function makeDeps(html: string) {
  const order: string[] = [];
  const waitForDomStable = vi.fn(async () => {
    order.push('waitForDomStable');
  });
  const serializeDom = vi.fn(() => {
    order.push('serializeDom');
    return html;
  });
  return { deps: { waitForDomStable, serializeDom }, order };
}

describe("captureForClip('selection')", () => {
  it('calls serializeDom and NEVER calls waitForDomStable', async () => {
    const { deps } = makeDeps('<p>hi</p>');
    await captureForClip('selection', deps);
    expect(deps.serializeDom).toHaveBeenCalledTimes(1);
    expect(deps.serializeDom).toHaveBeenCalledWith('selection');
    expect(deps.waitForDomStable).not.toHaveBeenCalled();
  });

  it("resolves ok:false with code NO_SELECTION when serializeDom returns ''", async () => {
    const { deps } = makeDeps('');
    const result = await captureForClip('selection', deps);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected failure result');
    expect(result.error.code).toBe('NO_SELECTION');
    expect(result.error.message).toBeTruthy();
    expect(typeof result.error.message).toBe('string');
  });

  it('resolves ok:true with the html when the selection is non-empty', async () => {
    const { deps } = makeDeps('<p>hi</p>');
    const result = await captureForClip('selection', deps);
    expect(result).toEqual({ ok: true, html: '<p>hi</p>' });
  });
});

describe("captureForClip('auto')", () => {
  it('calls waitForDomStable BEFORE serializeDom and resolves ok:true', async () => {
    const { deps, order } = makeDeps('<html>doc</html>');
    const result = await captureForClip('auto', deps);
    expect(order).toEqual(['waitForDomStable', 'serializeDom']);
    expect(deps.waitForDomStable).toHaveBeenCalledWith({
      quietMs: 600,
      timeoutMs: 4000,
    });
    expect(deps.serializeDom).toHaveBeenCalledWith('auto');
    expect(result).toEqual({ ok: true, html: '<html>doc</html>' });
  });

  it('does NOT trigger NO_SELECTION on empty html (legacy behavior preserved)', async () => {
    const { deps } = makeDeps('');
    const result = await captureForClip('auto', deps);
    expect(result).toEqual({ ok: true, html: '' });
  });
});

describe("captureForClip('full-page')", () => {
  it('calls waitForDomStable BEFORE serializeDom (same ordering as auto)', async () => {
    const { deps, order } = makeDeps('<html>full</html>');
    const result = await captureForClip('full-page', deps);
    expect(order).toEqual(['waitForDomStable', 'serializeDom']);
    expect(deps.serializeDom).toHaveBeenCalledWith('full-page');
    expect(result).toEqual({ ok: true, html: '<html>full</html>' });
  });

  it('does NOT trigger NO_SELECTION on empty html (legacy behavior preserved)', async () => {
    const { deps } = makeDeps('');
    const result = await captureForClip('full-page', deps);
    expect(result).toEqual({ ok: true, html: '' });
  });
});
