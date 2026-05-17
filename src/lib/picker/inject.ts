// src/lib/picker/inject.ts
//
// D-16: chrome.scripting.executeScript injects the picker overlay function
// into the active tab. ActiveTab + scripting only — NO `<all_urls>` permission
// (PRIV-01 invariant preserved). Function-mode injection (`func: pickerOverlay`)
// per RESEARCH §Pattern 5 (lines 645-674).
//
// Caller (background SW) is responsible for re-fetching the active tab via
// `browser.tabs.query({active:true, currentWindow:true})` and verifying the
// snapshot's tabId matches the runP.data.tabId BEFORE invoking startPicker
// (T-PICK-02 — RESEARCH §Security Action Item 5). This module assumes the
// tabId arg has already been validated.
//
// Closure-loss caveat (RESEARCH lines 720-722): `pickerOverlay` is serialized
// via Function.prototype.toString and re-parsed in the host tab — it CANNOT
// reference any value-import from this module. Only `args` survive
// serialization, which is why `mode` is passed via the args array, not via
// closure.
//
// On success the picker overlay sends a PICKER_RESULT runtime message back;
// the returned Promise resolves with the selector string (`''` = cancel).

import { pickerOverlay } from './overlay';

interface ScriptingExecuteScript {
  executeScript: (args: {
    target: { tabId: number; allFrames?: boolean };
    world?: 'ISOLATED' | 'MAIN';
    func: (mode: 'content' | 'remove') => void;
    args: ['content' | 'remove'];
  }) => Promise<unknown>;
}

interface RuntimeOnMessage {
  onMessage: {
    addListener: (cb: (msg: unknown) => void) => void;
    removeListener: (cb: (msg: unknown) => void) => void;
  };
}

export async function startPicker(
  tabId: number,
  mode: 'content' | 'remove',
): Promise<string> {
  const scripting = (browser as unknown as { scripting?: ScriptingExecuteScript })
    .scripting;
  if (!scripting?.executeScript) {
    throw new Error('chrome.scripting API unavailable');
  }

  await scripting.executeScript({
    target: { tabId, allFrames: false },
    world: 'ISOLATED',                  // default; isolated from host-page JS
    func: pickerOverlay,                // self-contained — closure loss safe
    args: [mode],                       // closures don't survive serialization
  });

  // Wait for the overlay to send PICKER_RESULT. Match on `mode` so a stale
  // listener from a previous invocation doesn't capture the wrong message.
  const runtime = (browser as unknown as { runtime: RuntimeOnMessage }).runtime;
  return new Promise<string>((resolve) => {
    const onMsg = (msg: unknown): void => {
      const m = msg as { type?: string; selector?: string; mode?: string };
      if (m?.type === 'PICKER_RESULT' && m.mode === mode) {
        runtime.onMessage.removeListener(onMsg);
        resolve(typeof m.selector === 'string' ? m.selector : '');
      }
    };
    runtime.onMessage.addListener(onMsg);
  });
}
