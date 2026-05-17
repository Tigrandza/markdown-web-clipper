// e2e/options-picker-tab-resolution.spec.ts
//
// G4 (plan-14) + H2 (plan-17) regression suite — picker target tab must
// be a USER content tab AND must be focused before the overlay injects.
// Four boundary tests:
//   1. No eligible tabs → friendly toast + zero RUN_PICKER dispatch (G4)
//   2. One eligible tab → RUN_PICKER carries that tab's id (G4)
//   3. Only forbidden schemes → friendly toast (G4)
//   4. H2: eligible sibling tab → focus calls (tabs.update + tabs.get +
//      windows.update) fire BEFORE the RUN_PICKER dispatch, in that order.
//      Order is the load-bearing assertion — a future refactor that
//      dispatches RUN_PICKER first then focuses would defeat the H2 fix
//      and is regression-detected here.
//
// Stubbing strategy (CLAUDE.md §Conventions §Testing IPC stubbing):
// addInitScript intercepts FOUR APIs at document-start:
//   - chrome.runtime.sendMessage  (RUN_PICKER capture; plan-14)
//   - chrome.tabs.query           (resolveTargetTab seeding; plan-14)
//   - chrome.tabs.update          (H2 focus call capture; plan-17)
//   - chrome.tabs.get             (H2 windowId retrieval; plan-17)
//   - chrome.windows.update       (H2 window focus capture; plan-17)
//
// All calls are appended to a single __pickerCapture array as
// {api, args} entries — preserving the exact dispatch order the H2
// fix produces. Test 4 asserts the full ordered sequence.

import { test, expect } from './fixtures/extension';
import type { BrowserContext } from '@playwright/test';

interface SeededTab {
  id: number;
  url: string;
  lastAccessed?: number;
  windowId?: number;
}

interface CapturedCall {
  api:
    | 'runtime.sendMessage'
    | 'tabs.update'
    | 'tabs.get'
    | 'windows.update';
  args: Record<string, unknown>;
}

/**
 * Inject stubs for the 5 chrome APIs handlePickOnTab + resolveTargetTab
 * touch. All calls captured in __pickerCapture in dispatch order.
 *
 * tabs.get returns a synthetic tab carrying the seeded windowId for the
 * matching id (defaults to 1 if not seeded with explicit windowId).
 */
async function installPickerCapture(
  context: BrowserContext,
  options: { tabsQueryReturn: SeededTab[] },
): Promise<void> {
  await context.addInitScript((opts) => {
    interface InjCapturedCall {
      api:
        | 'runtime.sendMessage'
        | 'tabs.update'
        | 'tabs.get'
        | 'windows.update';
      args: Record<string, unknown>;
    }
    const captured: InjCapturedCall[] = [];
    (window as unknown as { __pickerCapture: InjCapturedCall[] }).__pickerCapture =
      captured;

    type ChromeShape = {
      runtime?: { sendMessage?: unknown };
      tabs?: { query?: unknown; update?: unknown; get?: unknown };
      windows?: { update?: unknown };
    };
    const c = (window as unknown as { chrome?: ChromeShape }).chrome;

    // chrome.runtime.sendMessage — captures RUN_PICKER envelope
    if (c?.runtime) {
      c.runtime.sendMessage = (async (msg: { type?: string }) => {
        captured.push({ api: 'runtime.sendMessage', args: msg as Record<string, unknown> });
        if (msg?.type === 'RUN_PICKER') return { ok: true };
        return { ok: true };
      }) as unknown as typeof chrome.runtime.sendMessage;
    }

    // chrome.tabs.query — feeds resolveTargetTab the seeded list
    if (c?.tabs) {
      c.tabs.query = (async () => opts.tabsQueryReturn) as unknown as typeof chrome.tabs.query;

      // chrome.tabs.update — H2 focus call (capture { tabId, updateInfo })
      c.tabs.update = (async (tabId: number, updateInfo: Record<string, unknown>) => {
        captured.push({ api: 'tabs.update', args: { tabId, updateInfo } });
        // Return the matching seeded tab as if the update succeeded
        const seed = opts.tabsQueryReturn.find((t) => t.id === tabId);
        return { id: tabId, windowId: seed?.windowId ?? 1, ...seed };
      }) as unknown as typeof chrome.tabs.update;

      // chrome.tabs.get — H2 windowId retrieval (capture { tabId })
      c.tabs.get = (async (tabId: number) => {
        captured.push({ api: 'tabs.get', args: { tabId } });
        const seed = opts.tabsQueryReturn.find((t) => t.id === tabId);
        return { id: tabId, windowId: seed?.windowId ?? 1, ...seed };
      }) as unknown as typeof chrome.tabs.get;
    }

    // chrome.windows.update — H2 window focus (capture { windowId, updateInfo })
    if (c?.windows) {
      c.windows.update = (async (windowId: number, updateInfo: Record<string, unknown>) => {
        captured.push({ api: 'windows.update', args: { windowId, updateInfo } });
        return { id: windowId };
      }) as unknown as typeof chrome.windows.update;
    } else if (c) {
      // chrome.windows may not exist in some test environments; create
      // the namespace with just the update method we need.
      (c as ChromeShape).windows = {
        update: (async (windowId: number, updateInfo: Record<string, unknown>) => {
          captured.push({ api: 'windows.update', args: { windowId, updateInfo } });
          return { id: windowId };
        }) as unknown as typeof chrome.windows.update,
      };
    }
  }, options);
}

/** Helper for existing tests that want only RUN_PICKER envelopes (G4 path). */
function runPickerCalls(captured: CapturedCall[]): Array<Record<string, unknown>> {
  return captured
    .filter((c) => c.api === 'runtime.sendMessage' && (c.args as { type?: string })?.type === 'RUN_PICKER')
    .map((c) => c.args);
}

test.describe('Clipper e2e — picker target-tab resolution + focus (G4 + H2)', () => {
  test('no eligible tabs → friendly toast, no RUN_PICKER dispatched (G4)', async ({
    context,
    extensionId,
  }) => {
    await installPickerCapture(context, {
      tabsQueryReturn: [
        { id: 99, url: `chrome-extension://${extensionId}/options.html`, lastAccessed: 1000, windowId: 1 },
      ],
    });
    const options = await context.newPage();
    await options.goto(
      `chrome-extension://${extensionId}/options.html#site-rules/draft-test`,
    );
    await options.waitForLoadState('domcontentloaded');
    await options.waitForTimeout(300);

    const pickBtn = options.getByRole('button', { name: /Pick on tab/i }).first();
    await pickBtn.click();

    await expect(
      options.getByText(/Open a webpage in another tab first/i),
    ).toBeVisible({ timeout: 2000 });

    const captured = (await options.evaluate(
      () => (window as unknown as { __pickerCapture: CapturedCall[] }).__pickerCapture,
    )) as CapturedCall[];
    const runPicker = runPickerCalls(captured ?? []);
    expect(runPicker.length).toBe(0);
    // H2 invariant: empty-state path does NOT focus anything either
    const focusCalls = (captured ?? []).filter(
      (c) => c.api === 'tabs.update' || c.api === 'windows.update' || c.api === 'tabs.get',
    );
    expect(focusCalls.length).toBe(0);
  });

  test('eligible sibling tab → RUN_PICKER carries the sibling tab id (G4)', async ({
    context,
    extensionId,
  }) => {
    await installPickerCapture(context, {
      tabsQueryReturn: [
        { id: 99, url: `chrome-extension://${extensionId}/options.html`, lastAccessed: 1000, windowId: 1 },
        { id: 42, url: 'https://example.com', lastAccessed: 900, windowId: 7 },
      ],
    });
    const options = await context.newPage();
    await options.goto(
      `chrome-extension://${extensionId}/options.html#site-rules/draft-test`,
    );
    await options.waitForLoadState('domcontentloaded');
    await options.waitForTimeout(300);

    const pickBtn = options.getByRole('button', { name: /Pick on tab/i }).first();
    await pickBtn.click();
    await options.waitForTimeout(400);

    const captured = (await options.evaluate(
      () => (window as unknown as { __pickerCapture: CapturedCall[] }).__pickerCapture,
    )) as CapturedCall[];
    const runPicker = runPickerCalls(captured ?? []);
    expect(runPicker.length).toBe(1);
    expect(runPicker[0]!.tabId).toBe(42); // sibling tab, NOT 99 (Options)
    expect(runPicker[0]!.mode).toBe('content');
  });

  test('only forbidden schemes → friendly toast (G4 helper scheme filter regression)', async ({
    context,
    extensionId,
  }) => {
    await installPickerCapture(context, {
      tabsQueryReturn: [
        { id: 99, url: `chrome-extension://${extensionId}/options.html`, lastAccessed: 1000, windowId: 1 },
        { id: 50, url: 'chrome://extensions/', lastAccessed: 999, windowId: 1 },
        { id: 51, url: 'file:///Users/me/page.html', lastAccessed: 998, windowId: 1 },
      ],
    });
    const options = await context.newPage();
    await options.goto(
      `chrome-extension://${extensionId}/options.html#site-rules/draft-test`,
    );
    await options.waitForLoadState('domcontentloaded');
    await options.waitForTimeout(300);

    const pickBtn = options.getByRole('button', { name: /Pick on tab/i }).first();
    await pickBtn.click();

    await expect(
      options.getByText(/Open a webpage in another tab first/i),
    ).toBeVisible({ timeout: 2000 });
    const captured = (await options.evaluate(
      () => (window as unknown as { __pickerCapture: CapturedCall[] }).__pickerCapture,
    )) as CapturedCall[];
    const runPicker = runPickerCalls(captured ?? []);
    expect(runPicker.length).toBe(0);
  });

  // ── H2 (plan-17): focus-before-dispatch ORDER assertion ─────────────
  test('H2: eligible tab → tabs.update + tabs.get + windows.update fire BEFORE runtime.sendMessage (load-bearing call ORDER)', async ({
    context,
    extensionId,
  }) => {
    await installPickerCapture(context, {
      tabsQueryReturn: [
        { id: 99, url: `chrome-extension://${extensionId}/options.html`, lastAccessed: 1000, windowId: 1 },
        { id: 42, url: 'https://example.com', lastAccessed: 900, windowId: 7 },
      ],
    });
    const options = await context.newPage();
    await options.goto(
      `chrome-extension://${extensionId}/options.html#site-rules/draft-test`,
    );
    await options.waitForLoadState('domcontentloaded');
    await options.waitForTimeout(300);

    const pickBtn = options.getByRole('button', { name: /Pick on tab/i }).first();
    await pickBtn.click();
    await options.waitForTimeout(400);

    const captured = (await options.evaluate(
      () => (window as unknown as { __pickerCapture: CapturedCall[] }).__pickerCapture,
    )) as CapturedCall[];

    // Filter out non-handler captures (RUN_PICKER is the only sendMessage
    // we expect from this flow; if other internal IPC also fires, it would
    // appear in the captured array — but handlePickOnTab dispatches only
    // RUN_PICKER among sendMessage calls).
    const handlerCalls = (captured ?? []).filter((c) =>
      c.api === 'tabs.update' ||
      c.api === 'tabs.get' ||
      c.api === 'windows.update' ||
      (c.api === 'runtime.sendMessage' && (c.args as { type?: string })?.type === 'RUN_PICKER'),
    );

    // Load-bearing assertion: the 4 calls MUST appear in this exact order.
    // A future refactor that dispatches RUN_PICKER first (defeating H2) or
    // skips the focus calls entirely fails this assertion.
    expect(handlerCalls.map((c) => c.api)).toEqual([
      'tabs.update',
      'tabs.get',
      'windows.update',
      'runtime.sendMessage',
    ]);

    // tabs.update payload — focus the resolved target tab
    expect(handlerCalls[0]!.args).toMatchObject({
      tabId: 42,
      updateInfo: { active: true },
    });

    // tabs.get payload — windowId retrieval
    expect(handlerCalls[1]!.args).toMatchObject({ tabId: 42 });

    // windows.update payload — focus the target tab's window (windowId=7
    // per the seed; windowId comes through from the tabs.get stub)
    expect(handlerCalls[2]!.args).toMatchObject({
      windowId: 7,
      updateInfo: { focused: true },
    });

    // runtime.sendMessage payload — RUN_PICKER envelope (existing G4
    // assertion preserved; verifies the envelope still carries id=42)
    expect(handlerCalls[3]!.args).toMatchObject({
      type: 'RUN_PICKER',
      tabId: 42,
      mode: 'content',
    });
  });
});
