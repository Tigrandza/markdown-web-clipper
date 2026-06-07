// e2e/fixtures/mock-fsa.ts
//
// Reusable test mocks for the FSA permission dance and chrome.* IPC
// boundaries. Designed to be installed PER-CONTEXT via
// `context.addInitScript` so the stubs land in BOTH the popup tab AND the
// offscreen document — the offscreen page is created by WXT after the test
// starts, so per-page hooks are too late.
//
// Why OPFS, not plain JS-object stubs:
//   The popup persists `vault.handle` to IndexedDB via `idb`.put(...). IDB
//   uses structured-clone, which strips method properties from plain objects
//   ("DataCloneError: function could not be cloned"). Real
//   FileSystemDirectoryHandle instances structured-clone with their methods
//   intact (they have internal slots that the algorithm preserves), and OPFS
//   handles ARE real FileSystemDirectoryHandle. So the mock returns a real
//   OPFS sub-directory handle from showDirectoryPicker, monkey-patches the
//   prototype's permission-query/request methods for controllable outcomes,
//   and exposes a side-channel `(window as any).__fsaMock` for the spec to
//   inspect captured state.
//
// What it captures, per page that runs the init script:
//   window.__fsaMock = {
//     // Directory picker
//     pickerCallCount        — number of showDirectoryPicker invocations
//     pickerCancelled        — set true to make next picker call AbortError
//     pickerHandleName       — name to use for the picked OPFS handle (default 'TestVault')
//
//     // Permission outcomes (all FileSystemHandle prototype methods)
//     permissionQueryNext    — 'granted' | 'prompt' | 'denied' (default 'granted')
//     permissionRequestNext  — 'granted' | 'prompt' | 'denied' (default 'granted')
//     queryPermissionCallCount   — int
//     requestPermissionCallCount — int
//
//     // Boundary captures (chrome.runtime.sendMessage + chrome.tabs.update)
//     capturedMessages       — Array<unknown> — every chrome.runtime.sendMessage
//     capturedTabUpdates     — Array<{tabId?: number, props: chrome.tabs.UpdateProperties}>
//     // and a configurable response per message-type (see installFsaStubs)
//     stubResponses          — Record<string, unknown> — keyed by msg.type;
//                              when set, sendMessage resolves with the stubbed
//                              response instead of forwarding to the SW.
//   }
//
// The init script writes ONLY to the page's window — it does not need
// Playwright bindings or expose-function plumbing. The spec reads state back
// via `popup.evaluate(() => window.__fsaMock)`.
//
// Limitations:
//  - You CANNOT make `requestPermission` throw "no transient activation" in
//    Playwright; we don't try to. The popup-proactive flow is what we test.
//  - `showDirectoryPicker` in real Chrome requires a user gesture; the stub
//    doesn't enforce that gate, so a spec can synthesize a click through
//    locator.click() and the wrapped picker will resolve normally.

import type { BrowserContext, Page } from '@playwright/test';

/**
 * Install the FSA mock + boundary captures into every page that the context
 * creates from this point forward. Idempotent within a context (calling twice
 * registers the script twice; just call it once per context).
 */
export async function installFsaStubs(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    // Skip in pages where the FSA APIs aren't even defined (chrome:// internal
    // pages, etc) — we only care about extension pages.
    if (typeof window === 'undefined') return;

    // Preserve any pre-existing __fsaMock (defensive; shouldn't happen).
    interface FsaMockState {
      pickerCallCount: number;
      pickerCancelled: boolean;
      pickerHandleName: string;
      pickerCreatesObsidianMarker: boolean;
      permissionQueryNext: 'granted' | 'prompt' | 'denied';
      permissionRequestNext: 'granted' | 'prompt' | 'denied';
      queryPermissionCallCount: number;
      requestPermissionCallCount: number;
      capturedMessages: unknown[];
      capturedTabUpdates: Array<{ tabId?: number; props: unknown }>;
      stubResponses: Record<string, unknown>;
      // Tab-channel-only stub map, consulted by the chrome.tabs.sendMessage
      // wrapper BEFORE the shared `stubResponses`. quick-260604-hyh: the
      // content script is no longer statically <all_urls>-registered, so the
      // harness can't grant activeTab to drive real on-demand injection.
      // `openPopupWithArticle` seeds CLIP_TAB / GET_LAST_MODE here (from the
      // live article's own serialized DOM) so the popup's CLIP_TAB step is
      // stubbed while the DOWNSTREAM pipeline (CLIP_REQUEST → offscreen
      // PROCESS_HTML → Defuddle/Turndown → per-destination dispatch) still
      // runs for real. This lives in a SEPARATE map (not `stubResponses`) so:
      //   (a) a spec's later setFsaMock({stubResponses:{SAVE_TO_VAULT:…}})
      //       — which top-level Object.assign-REPLACES the whole map — does
      //       not wipe the injection seed, and
      //   (b) it is re-applied on every document load via a page-level
      //       addInitScript, surviving popup.reload().
      tabStubResponses: Record<string, unknown>;
      capturedSavedFiles: Array<{ path: string; size: number; preview: string }>;
    }

    const mock: FsaMockState = {
      pickerCallCount: 0,
      pickerCancelled: false,
      pickerHandleName: 'TestVault',
      // When true, the picker also creates `.obsidian/` inside the OPFS
      // sub-handle so `isObsidianVault()` returns true. Tests that
      // exercise the success-path toast / FrontmatterSection cascade
      // (rather than the ObsidianBridgeAlert path) must opt in.
      pickerCreatesObsidianMarker: false,
      permissionQueryNext: 'granted',
      permissionRequestNext: 'granted',
      queryPermissionCallCount: 0,
      requestPermissionCallCount: 0,
      capturedMessages: [],
      capturedTabUpdates: [],
      stubResponses: {},
      tabStubResponses: {},
      capturedSavedFiles: [],
    };
    (window as unknown as { __fsaMock: FsaMockState }).__fsaMock = mock;

    // -----------------------------------------------------------------
    // showDirectoryPicker → returns a real OPFS handle wrapped to look
    // like a top-level vault folder with the configurable name.
    // -----------------------------------------------------------------
    if (typeof navigator !== 'undefined' && 'storage' in navigator) {
      // Type-assert: showDirectoryPicker is on Window prototype in modern
      // Chromium (FSA spec); we override via assignment.
      type Picker = (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
      const stubPicker: Picker = async () => {
        mock.pickerCallCount++;
        if (mock.pickerCancelled) {
          // Reset the flag so it doesn't latch beyond a single call (callers
          // re-set it for each test step that needs cancellation).
          mock.pickerCancelled = false;
          throw new DOMException('User cancelled', 'AbortError');
        }
        const opfs = await navigator.storage.getDirectory();
        // OPFS preserves directory names verbatim (spaces, hyphens, mixed
        // case all allowed) — verified experimentally on Chromium. Use the
        // configured name DIRECTLY so the handle's `name` getter returns
        // exactly what cloudSync.detectCloudSync needs to match
        // ("iCloud Drive", "OneDrive - Acme Corp", etc).
        //
        // We deliberately do NOT wrap the handle in a Proxy: Proxies break
        // structured-clone of FileSystemDirectoryHandle (the IDB.put step in
        // upsertVault throws "FileSystemDirectoryHandle could not be cloned"
        // because the cloning algorithm follows the [[Target]] internal slot
        // through the proxy, not the proxy itself). Using the OPFS dir name
        // directly avoids the wrapper entirely.
        const dirName = mock.pickerHandleName || 'TestVault';
        const sub = await opfs.getDirectoryHandle(dirName, { create: true });
        // Optionally pre-create `.obsidian/` so isObsidianVault() returns
        // true. Production users pick a real vault that already has this
        // marker; the OPFS-mocked picker doesn't, so D-24 success paths
        // (toast_vault_re_selected, FrontmatterSection cascade after
        // CloudSyncAlert dismissal) need the opt-in.
        if (mock.pickerCreatesObsidianMarker) {
          try {
            await sub.getDirectoryHandle('.obsidian', { create: true });
          } catch {
            /* OPFS reserves names beginning with '.' on some browsers;
               swallow so the picker still resolves with the parent. */
          }
        }
        return sub;
      };
      // showDirectoryPicker is window-scoped. Define it so the assign succeeds
      // even if the property was previously read-only / undefined.
      try {
        Object.defineProperty(window, 'showDirectoryPicker', {
          configurable: true,
          writable: true,
          value: stubPicker,
        });
      } catch {
        (window as unknown as { showDirectoryPicker: Picker }).showDirectoryPicker = stubPicker;
      }
    }

    // -----------------------------------------------------------------
    // Permission API stubs on FileSystemHandle.prototype.
    //
    // Real FSA handles have queryPermission/requestPermission on the
    // prototype; we override BOTH to read mock.permission*Next. Every call
    // also bumps a counter so specs can assert "exactly one prompt".
    // -----------------------------------------------------------------
    if (typeof FileSystemHandle !== 'undefined') {
      const proto = FileSystemHandle.prototype as unknown as {
        queryPermission?: (opts?: { mode?: string }) => Promise<PermissionState>;
        requestPermission?: (opts?: { mode?: string }) => Promise<PermissionState>;
      };
      proto.queryPermission = async function () {
        mock.queryPermissionCallCount++;
        return mock.permissionQueryNext as PermissionState;
      };
      proto.requestPermission = async function () {
        mock.requestPermissionCallCount++;
        return mock.permissionRequestNext as PermissionState;
      };
    }

    // -----------------------------------------------------------------
    // chrome.runtime.sendMessage capture + optional stub-response.
    //
    // Wraps the real chrome.runtime.sendMessage so every outbound message
    // is appended to mock.capturedMessages. If mock.stubResponses[msg.type]
    // is set, the wrapper resolves with that stub; otherwise it forwards
    // to the real SW. browser.runtime.sendMessage is the same channel,
    // wired through this same wrapper.
    // -----------------------------------------------------------------
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      const real = chrome.runtime.sendMessage.bind(chrome.runtime) as (
        msg: unknown,
      ) => Promise<unknown>;
      // Intercept by hijacking chrome.runtime.sendMessage via assign-replace.
      // We can't use Object.defineProperty on chrome.runtime in MV3 popup
      // (it's a host-defined object) — but reassigning the bound method works.
      const wrapped = async (msg: unknown): Promise<unknown> => {
        mock.capturedMessages.push(msg);
        const t =
          msg && typeof msg === 'object' && 'type' in msg
            ? String((msg as { type: unknown }).type)
            : '';
        if (t in mock.stubResponses) {
          return mock.stubResponses[t];
        }
        return real(msg);
      };
      try {
        chrome.runtime.sendMessage = wrapped as typeof chrome.runtime.sendMessage;
      } catch {
        /* noop on platforms that freeze chrome.runtime */
      }
    }

    // -----------------------------------------------------------------
    // chrome.tabs.sendMessage capture + optional stub-response.
    //
    // The popup's runPipeline uses sendToTabWithInjection, which calls
    // browser.tabs.sendMessage(tabId, {type:'CLIP_TAB',...}) on the active
    // tab. When the popup is rendered as a tab itself, the "active tab"
    // IS the popup tab — chrome-extension:// pages have no content script
    // attached, so tabs.sendMessage rejects, and the recovery
    // executeScript also fails (no host permission for chrome-extension://),
    // so the whole runPipeline returns ok:false → SAVE_TO_VAULT never fires.
    //
    // Stub it the same way: capture the call into the same array (with a
    // {channel:'tabs', tabId, msg} envelope so spec-side filters can tell
    // them apart from runtime messages), and serve mock.stubResponses[type]
    // when defined. CLIP_TAB and GET_LAST_MODE are the only realistic uses.
    // -----------------------------------------------------------------
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.sendMessage) {
      const realTabs = chrome.tabs.sendMessage.bind(chrome.tabs) as (
        ...args: unknown[]
      ) => Promise<unknown>;
      const wrappedTabs = async (...args: unknown[]): Promise<unknown> => {
        const tabId = args[0] as number | undefined;
        const msg = args[1];
        mock.capturedMessages.push({ channel: 'tabs', tabId, msg });
        const t =
          msg && typeof msg === 'object' && 'type' in msg
            ? String((msg as { type: unknown }).type)
            : '';
        // Tab-channel-only seed (injection short-circuit) takes precedence
        // over the shared map, then the shared map, then the real CS.
        if (t in mock.tabStubResponses) {
          return mock.tabStubResponses[t];
        }
        if (t in mock.stubResponses) {
          return mock.stubResponses[t];
        }
        return realTabs(...args);
      };
      try {
        chrome.tabs.sendMessage = wrappedTabs as typeof chrome.tabs.sendMessage;
      } catch {
        /* noop */
      }
    }

    // -----------------------------------------------------------------
    // chrome.tabs.update capture (Obsidian URI navigation surface).
    //
    // We DO NOT actually navigate — every `chrome.tabs.update({url:'obsidian://...'})`
    // call would otherwise land on the OS handler. Capture the call payload
    // and resolve immediately so the spec can assert URL shape.
    // -----------------------------------------------------------------
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.update) {
      const realUpdate = chrome.tabs.update.bind(chrome.tabs) as (
        ...args: unknown[]
      ) => Promise<unknown>;
      const wrapped = async (...args: unknown[]): Promise<unknown> => {
        // chrome.tabs.update has two signatures: (tabId, props) and (props).
        let tabId: number | undefined;
        let props: unknown;
        if (typeof args[0] === 'number') {
          tabId = args[0];
          props = args[1];
        } else {
          props = args[0];
        }
        mock.capturedTabUpdates.push({ tabId, props });
        // For obsidian:// URLs, just stub a chrome.tabs.Tab-like response so
        // callers don't see a navigation error. For everything else, defer
        // to real chrome.
        const url =
          props && typeof props === 'object' && 'url' in props
            ? String((props as { url: unknown }).url)
            : '';
        if (url.startsWith('obsidian://')) {
          // Return a minimal Tab-shape mock so callers' .then resolves.
          return { id: tabId ?? -1, url } as unknown as chrome.tabs.Tab;
        }
        return realUpdate(...args);
      };
      try {
        chrome.tabs.update = wrapped as typeof chrome.tabs.update;
      } catch {
        /* noop */
      }
    }
  });
}

/**
 * Read the current `__fsaMock` snapshot from a page. Convenience wrapper
 * over `page.evaluate(() => window.__fsaMock)` with structured typing.
 */
export interface FsaMockSnapshot {
  pickerCallCount: number;
  pickerCancelled: boolean;
  pickerHandleName: string;
  pickerCreatesObsidianMarker: boolean;
  permissionQueryNext: 'granted' | 'prompt' | 'denied';
  permissionRequestNext: 'granted' | 'prompt' | 'denied';
  queryPermissionCallCount: number;
  requestPermissionCallCount: number;
  capturedMessages: Array<{ type?: string } & Record<string, unknown>>;
  capturedTabUpdates: Array<{ tabId?: number; props: { url?: string } & Record<string, unknown> }>;
  stubResponses: Record<string, unknown>;
  tabStubResponses: Record<string, unknown>;
}

export async function readFsaMock(page: Page): Promise<FsaMockSnapshot> {
  return (await page.evaluate(() => {
    const w = window as unknown as { __fsaMock: FsaMockSnapshot };
    return w.__fsaMock;
  })) as FsaMockSnapshot;
}

/**
 * Mutate fields on the mock state. Useful for setting picker outcomes /
 * stubbing message responses between actions in the same test.
 */
export async function setFsaMock(
  page: Page,
  patch: Partial<FsaMockSnapshot>,
): Promise<void> {
  await page.evaluate((p) => {
    const w = window as unknown as { __fsaMock: Record<string, unknown> };
    Object.assign(w.__fsaMock, p);
  }, patch);
}

/**
 * Seed the tab-channel injection stub (`__fsaMock.tabStubResponses`) on a
 * page via `addInitScript`, so it is re-applied on EVERY document load of
 * that page — surviving `popup.reload()`. The seed lands AFTER
 * `installFsaStubs`' context init script creates `__fsaMock`, because
 * page-level init scripts run after context-level ones on each load.
 *
 * quick-260604-hyh: this is how `openPopupWithArticle` stubs the popup's
 * CLIP_TAB (and GET_LAST_MODE) step from the live article's serialized DOM
 * without depending on real on-demand CS injection — which the harness
 * cannot drive (no activeTab gesture, no host_permissions in the build).
 * The downstream CLIP_REQUEST → offscreen pipeline still runs for real.
 *
 * Idempotent re-application: the init script Object.assigns into the
 * existing `tabStubResponses` map rather than replacing it, so a context
 * that already ran `installFsaStubs` keeps its other fields intact.
 */
export async function seedTabStubResponses(
  page: Page,
  responses: Record<string, unknown>,
): Promise<void> {
  await page.addInitScript((seed: Record<string, unknown>) => {
    const apply = () => {
      const w = window as unknown as {
        __fsaMock?: { tabStubResponses?: Record<string, unknown> };
      };
      if (!w.__fsaMock) return false;
      w.__fsaMock.tabStubResponses = {
        ...(w.__fsaMock.tabStubResponses ?? {}),
        ...seed,
      };
      return true;
    };
    // The context-level installFsaStubs init script creates __fsaMock; on a
    // given load, init-script execution order is context-then-page, so by
    // the time this page-level script runs __fsaMock already exists. Guard
    // anyway: if a spec ever seeds without installFsaStubs, no-op safely.
    apply();
  }, responses);
}

/**
 * Reset the captured-state arrays + counters without touching configured
 * outcomes. Call between phases of a longer test so `capturedMessages` only
 * shows the messages from the next action.
 */
export async function resetFsaCaptures(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __fsaMock: Record<string, unknown> };
    w.__fsaMock.capturedMessages = [];
    w.__fsaMock.capturedTabUpdates = [];
    w.__fsaMock.queryPermissionCallCount = 0;
    w.__fsaMock.requestPermissionCallCount = 0;
    w.__fsaMock.pickerCallCount = 0;
  });
}
