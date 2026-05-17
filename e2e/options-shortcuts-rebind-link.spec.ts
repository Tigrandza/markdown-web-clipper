// e2e/options-shortcuts-rebind-link.spec.ts
//
// UI-02 closes — Phase 4 plan-04. Asserts the Shortcuts polish:
//   1. Chip rendering — chrome.commands.getAll returns 4 commands; each
//      is rendered as a Card with N <kbd> chips (one per '+'-segment of
//      the shortcut string). Modifier names are mapped to Mac/system
//      glyphs (⌥⇧⌃⌘) per UI-SPEC; letter keys uppercased.
//   2. Per-row [Rebind in Chrome] button — there is one button per row
//      (4 total), and clicking the first dispatches
//      chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }).
//   3. Empty-shortcut state — a 5th unbound command renders as the
//      "No binding" muted text (no <kbd> chip for that row).
//
// Stubbing approach mirrors mock-fsa.ts:
//   - context.addInitScript installs a __shortcutsCapture side-channel
//     on every page in the context.
//   - chrome.commands.getAll is overridden to return the configured list
//     stored in window.__shortcutsCapture.commands.
//   - chrome.tabs.create is wrapped to capture call args into
//     window.__shortcutsCapture.tabsCreated (mock-fsa.ts captures
//     chrome.tabs.update, not chrome.tabs.create — the redirect uses
//     create, so we add a parallel wrapper here).
//   - The wrapper does NOT actually navigate; chrome:// URLs aren't
//     reachable from a Playwright extension page anyway and we only
//     need to verify the URL shape (T-4-SHORTCUTS-01 mitigation).

import { test, expect } from './fixtures/extension';
import type { BrowserContext } from '@playwright/test';

interface ShortcutsCapture {
  commands: chrome.commands.Command[];
  tabsCreated: Array<{ url?: string } & Record<string, unknown>>;
}

declare global {
  interface Window {
    __shortcutsCapture?: ShortcutsCapture;
  }
}

async function installShortcutsStubs(
  context: BrowserContext,
  initialCommands: chrome.commands.Command[],
): Promise<void> {
  await context.addInitScript((cmds) => {
    if (typeof window === 'undefined') return;
    const capture = {
      commands: cmds as chrome.commands.Command[],
      tabsCreated: [] as Array<{ url?: string } & Record<string, unknown>>,
    };
    (window as Window).__shortcutsCapture = capture;

    // Stub chrome.commands.getAll → returns the seeded list.
    if (typeof chrome !== 'undefined' && chrome.commands) {
      const stub = (() => Promise.resolve(capture.commands)) as typeof chrome.commands.getAll;
      try {
        chrome.commands.getAll = stub;
      } catch {
        /* noop */
      }
    }

    // Wrap chrome.tabs.create → capture URL, return a synthetic Tab so the
    // caller's promise resolves (no real navigation). Only intercepts the
    // chrome://extensions/shortcuts redirect; everything else passes through.
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.create) {
      const realCreate = chrome.tabs.create.bind(chrome.tabs) as (
        ...args: unknown[]
      ) => Promise<unknown>;
      const wrapped = (async (...args: unknown[]): Promise<unknown> => {
        const props = (args[0] ?? {}) as { url?: string };
        capture.tabsCreated.push(props as { url?: string });
        const url = props.url ?? '';
        if (url.startsWith('chrome://')) {
          // Synthesize a Tab-shape mock; the redirect URL isn't reachable.
          return { id: -1, url } as unknown as chrome.tabs.Tab;
        }
        return realCreate(...args);
      }) as typeof chrome.tabs.create;
      try {
        chrome.tabs.create = wrapped;
      } catch {
        /* noop */
      }
    }
  }, initialCommands as unknown as never);
}

const PHASE_1_COMMANDS: chrome.commands.Command[] = [
  { name: '_execute_action', description: 'Open Clipper popup', shortcut: 'Alt+Shift+S' },
  { name: 'clip_default', description: 'Clip with default destination', shortcut: 'Alt+Shift+C' },
  { name: 'copy_default', description: 'Copy Markdown to clipboard', shortcut: 'Alt+Shift+M' },
  { name: 'clip_selection', description: 'Clip selection as Markdown', shortcut: 'Alt+Shift+X' },
];

test.describe('Clipper e2e — Options Shortcuts polish (UI-02 closes, Phase 4 plan-04)', () => {
  test('renders all 4 commands as chip rows', async ({ context, extensionId }) => {
    await installShortcutsStubs(context, PHASE_1_COMMANDS);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html#shortcuts`);
    await options.waitForTimeout(400);

    // Each command's description is visible as a card title.
    await expect(options.getByText('Open Clipper popup')).toBeVisible();
    await expect(options.getByText('Clip with default destination')).toBeVisible();
    await expect(options.getByText('Copy Markdown to clipboard')).toBeVisible();
    await expect(options.getByText('Clip selection as Markdown')).toBeVisible();

    // 4 commands × 3 segments per shortcut = 12 <kbd> chips minimum.
    const kbdCount = await options.locator('kbd').count();
    expect(kbdCount).toBeGreaterThanOrEqual(12);

    // Modifier glyph mapping is observable: ⌥ (Alt) and ⇧ (Shift) appear
    // in the rendered chips. Sanity-check at least one of each.
    const altGlyphCount = await options.locator('kbd', { hasText: '⌥' }).count();
    const shiftGlyphCount = await options.locator('kbd', { hasText: '⇧' }).count();
    expect(altGlyphCount).toBeGreaterThanOrEqual(4);
    expect(shiftGlyphCount).toBeGreaterThanOrEqual(4);
  });

  test('[Rebind in Chrome] button opens chrome://extensions/shortcuts', async ({
    context,
    extensionId,
  }) => {
    await installShortcutsStubs(context, PHASE_1_COMMANDS);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html#shortcuts`);
    await options.waitForTimeout(400);

    // One [Rebind in Chrome] button per command row → 4 total.
    const buttons = options.getByRole('button', { name: 'Rebind in Chrome' });
    await expect(buttons).toHaveCount(4);

    // Click the first button.
    await buttons.first().click();
    await options.waitForTimeout(150);

    // Capture should hold one chrome.tabs.create call with the canonical URL.
    const captured = await options.evaluate(() => window.__shortcutsCapture?.tabsCreated ?? []);
    expect(captured.length).toBeGreaterThanOrEqual(1);
    expect(captured[0]?.url).toBe('chrome://extensions/shortcuts');
  });

  test("empty-shortcut command renders 'No binding'", async ({
    context,
    extensionId,
  }) => {
    const withUnbound: chrome.commands.Command[] = [
      ...PHASE_1_COMMANDS,
      { name: 'foo', description: 'Foo', shortcut: '' },
    ];
    await installShortcutsStubs(context, withUnbound);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html#shortcuts`);
    await options.waitForTimeout(400);

    // The unbound command's title is rendered alongside the empty-state copy.
    await expect(options.getByText('Foo')).toBeVisible();
    await expect(options.getByText('No binding').first()).toBeVisible();
  });
});
