// e2e/fixtures/mock-scripting.ts
//
// Phase 07.1 plan 04 — stubs for the three `chrome.scripting` registration
// surfaces the observe-from-load rows drive:
//
//   registerContentScripts / unregisterContentScripts / getRegisteredContentScripts
//
// WHY STUB AT ALL
//
// The real API is present on an extension page, but it is not usable here.
// `registerContentScripts([{matches:['https://chatgpt.com/*'], …}])` REJECTS
// unless the extension actually holds that host permission — and the host
// permission is itself mocked (see mock-permissions.ts), because a real
// `chrome.permissions.request` puts up Chrome's own prompt, which Playwright
// cannot answer. Stubbing one without the other would leave the spec asserting
// against a rejection.
//
// Worse, a REAL registration would persist: `persistAcrossSessions: true`
// writes into the profile, and the e2e persistent context reuses a user-data
// dir. A leaked registration would leak into later specs.
//
// WHAT IT MODELS
//
// An in-page Map keyed by script id, which is enough because every actor in
// these flows — the Privacy row's enable/disable handlers and `observeStatus`'s
// self-heal — runs in the SAME page. That is deliberately narrower than
// mock-permissions.ts's chrome.storage.local backing, which exists because
// permission state genuinely has to propagate ACROSS tabs.
//
// Real-contract details that are modelled because the production code depends
// on them:
//   - registering a duplicate id REJECTS (so `enableObserveFromLoad` must
//     unregister first — its idempotence claim is only real if this throws);
//   - unregistering an unknown id REJECTS (so the disable path's tolerance is
//     exercised rather than assumed).
//
// What it captures, per page that runs the init script:
//   window.__scriptingMock = {
//     registerCalls:   RegisteredScriptCall[][]        // one entry per call
//     unregisterCalls: Array<{ ids?: string[] }>
//     getCalls:        Array<{ ids?: string[] }>
//   }

import type { BrowserContext, Page } from '@playwright/test';

export interface RegisteredScriptCall {
  id: string;
  js?: string[];
  matches?: string[];
  runAt?: string;
  persistAcrossSessions?: boolean;
  world?: string;
}

export interface ScriptingMockState {
  registerCalls: RegisteredScriptCall[][];
  unregisterCalls: Array<{ ids?: string[] }>;
  getCalls: Array<{ ids?: string[] }>;
}

export interface InstallScriptingStubsOptions {
  /**
   * Make `registerContentScripts` reject every time (WR-01).
   *
   * The real trigger is WXT changing its emitted bundle path or adding a CSS
   * asset, which no test can produce — but the SHAPE of the resulting bug is
   * exactly this: the host permission is granted, registration then fails, and
   * pre-fix the grant stayed while the UI said "denied".
   */
  failRegister?: boolean;
}

/**
 * Install `chrome.scripting` registration stubs into every page in the
 * context. Call once per context, before navigating.
 */
export async function installScriptingStubs(
  context: BrowserContext,
  opts: InstallScriptingStubsOptions = {},
): Promise<void> {
  await context.addInitScript((injected: { failRegister: boolean }) => {
    if (typeof window === 'undefined') return;
    if (typeof chrome === 'undefined') return;
    if (!chrome.scripting) return;

    const mock: ScriptingMockState = {
      registerCalls: [],
      unregisterCalls: [],
      getCalls: [],
    };
    (window as unknown as { __scriptingMock: ScriptingMockState }).__scriptingMock =
      mock;

    const registry = new Map<string, RegisteredScriptCall>();

    const register = async (scripts: RegisteredScriptCall[]): Promise<void> => {
      mock.registerCalls.push(scripts.map((s) => ({ ...s })));
      if (injected.failRegister) {
        throw new Error('Could not load file: content-scripts/content.js');
      }
      for (const s of scripts) {
        if (registry.has(s.id)) {
          // Chrome's real message shape; the production code relies on this
          // rejecting so that re-enabling has to unregister first.
          throw new Error(`Duplicate script ID '${s.id}'`);
        }
      }
      for (const s of scripts) registry.set(s.id, { ...s });
    };

    const unregister = async (filter?: { ids?: string[] }): Promise<void> => {
      mock.unregisterCalls.push({ ids: filter?.ids ? [...filter.ids] : undefined });
      const ids = filter?.ids;
      if (!ids) {
        registry.clear();
        return;
      }
      for (const id of ids) {
        if (!registry.has(id)) {
          throw new Error(`Nonexistent script ID '${id}'`);
        }
      }
      for (const id of ids) registry.delete(id);
    };

    const getRegistered = async (
      filter?: { ids?: string[] },
    ): Promise<RegisteredScriptCall[]> => {
      mock.getCalls.push({ ids: filter?.ids ? [...filter.ids] : undefined });
      const all = [...registry.values()];
      const ids = filter?.ids;
      return ids ? all.filter((s) => ids.includes(s.id)) : all;
    };

    try {
      chrome.scripting.registerContentScripts =
        register as unknown as typeof chrome.scripting.registerContentScripts;
      chrome.scripting.unregisterContentScripts =
        unregister as unknown as typeof chrome.scripting.unregisterContentScripts;
      chrome.scripting.getRegisteredContentScripts =
        getRegistered as unknown as typeof chrome.scripting.getRegisteredContentScripts;
    } catch {
      /* noop */
    }
  }, { failRegister: opts.failRegister === true });
}

/** Read the current `__scriptingMock` snapshot from a page. */
export async function readScriptingMock(page: Page): Promise<ScriptingMockState> {
  return (await page.evaluate(() => {
    const w = window as unknown as { __scriptingMock: ScriptingMockState };
    return w.__scriptingMock;
  })) as ScriptingMockState;
}

/** Every registration this page currently believes is live, by id. */
export async function readRegisteredIds(page: Page): Promise<string[]> {
  return (await page.evaluate(async () => {
    const all = await chrome.scripting.getRegisteredContentScripts();
    return all.map((s) => s.id).sort();
  })) as string[];
}
