// __tests__/picker/inject.test.ts
//
// startPicker contract:
//   - calls chrome.scripting.executeScript with target.tabId === arg,
//     world === 'ISOLATED', func === pickerOverlay, args === [mode]
//   - resolves with the selector string when a PICKER_RESULT runtime message
//     arrives whose `mode` matches the started mode
//   - resolves with empty string when the user cancels (Esc → selector === '')
//   - removes its onMessage listener after resolving (no leak)
//
// The module imports `pickerOverlay`, which must NOT be invoked during these
// tests (it accesses `document` / `chrome.runtime.sendMessage` and assumes a
// host-tab DOM). We stub `browser.scripting.executeScript` and never call
// the func passed to it.

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { startPicker } from '../../src/lib/picker/inject';
import { pickerOverlay } from '../../src/lib/picker/overlay';

interface MessageListener {
  (msg: unknown): void;
}

let executeScript: ReturnType<typeof vi.fn>;
let listeners: MessageListener[];
let addListener: ReturnType<typeof vi.fn>;
let removeListener: ReturnType<typeof vi.fn>;

beforeEach(() => {
  executeScript = vi.fn(async () => undefined);
  listeners = [];
  addListener = vi.fn((cb: MessageListener) => {
    listeners.push(cb);
  });
  removeListener = vi.fn((cb: MessageListener) => {
    const idx = listeners.indexOf(cb);
    if (idx >= 0) listeners.splice(idx, 1);
  });

  vi.stubGlobal('browser', {
    scripting: { executeScript },
    runtime: { onMessage: { addListener, removeListener } },
  });
});

function dispatchRuntimeMessage(msg: unknown): void {
  for (const cb of [...listeners]) cb(msg);
}

describe('startPicker', () => {
  it("Test 6: calls chrome.scripting.executeScript with target.tabId, world: 'ISOLATED', args=[mode]", async () => {
    const promise = startPicker(123, 'content');
    // Don't await yet — first assert the executeScript was called as we expect.
    // Allow microtasks to flush.
    await Promise.resolve();
    expect(executeScript).toHaveBeenCalledTimes(1);
    const args = executeScript.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(args.target).toEqual({ tabId: 123, allFrames: false });
    expect(args.world).toBe('ISOLATED');
    expect(args.func).toBe(pickerOverlay);
    expect(args.args).toEqual(['content']);

    // Resolve the promise so the test cleans up.
    dispatchRuntimeMessage({ type: 'PICKER_RESULT', selector: '.x', mode: 'content' });
    await promise;
  });

  it('Test 7: resolves with the selector when a matching PICKER_RESULT arrives', async () => {
    const promise = startPicker(7, 'content');
    await Promise.resolve();
    dispatchRuntimeMessage({
      type: 'PICKER_RESULT',
      selector: '#main',
      mode: 'content',
    });
    await expect(promise).resolves.toBe('#main');
    expect(removeListener).toHaveBeenCalled();
  });

  it("Test 8: resolves with '' when user cancels (PICKER_RESULT.selector === '')", async () => {
    const promise = startPicker(7, 'remove');
    await Promise.resolve();
    dispatchRuntimeMessage({
      type: 'PICKER_RESULT',
      selector: '',
      mode: 'remove',
    });
    await expect(promise).resolves.toBe('');
  });

  it('ignores PICKER_RESULT with mismatched mode (stale listener defense)', async () => {
    const promise = startPicker(7, 'content');
    await Promise.resolve();
    // A stale listener from a previous remove-mode picker fires — must NOT
    // resolve this promise.
    dispatchRuntimeMessage({
      type: 'PICKER_RESULT',
      selector: '.stale',
      mode: 'remove',
    });
    // The promise should still be pending — race a microtask wave.
    let resolved = false;
    void promise.then(() => {
      resolved = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(resolved).toBe(false);

    // Now send the matching message and confirm it resolves.
    dispatchRuntimeMessage({
      type: 'PICKER_RESULT',
      selector: '#fresh',
      mode: 'content',
    });
    await expect(promise).resolves.toBe('#fresh');
  });

  it('ignores non-PICKER_RESULT messages on the listener', async () => {
    const promise = startPicker(7, 'content');
    await Promise.resolve();
    dispatchRuntimeMessage({ type: 'OTHER', data: 'noise' });
    let resolved = false;
    void promise.then(() => {
      resolved = true;
    });
    await Promise.resolve();
    expect(resolved).toBe(false);

    dispatchRuntimeMessage({
      type: 'PICKER_RESULT',
      selector: '#x',
      mode: 'content',
    });
    await promise;
  });

  it('throws when chrome.scripting API is unavailable', async () => {
    vi.stubGlobal('browser', {
      runtime: { onMessage: { addListener, removeListener } },
    });
    await expect(startPicker(1, 'content')).rejects.toThrow(
      'chrome.scripting API unavailable',
    );
  });
});
