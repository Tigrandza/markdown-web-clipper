// e2e/fixtures/extension.ts
//
// Playwright test fixture that loads the WXT-built `.output/chrome-mv3/`
// extension into a persistent Chromium context and exposes:
//   - `context`: the BrowserContext with the extension loaded
//   - `extensionId`: the chrome-extension://<id>/... ID, resolved from the
//      service worker URL once it's registered
//
// References:
//   - https://playwright.dev/docs/chrome-extensions (the canonical recipe)
//   - CLAUDE.md §Testing — channel:'chromium' is required for headless
//     extension support; persistent context per-spec to avoid startup races.

import { test as base, chromium, type BrowserContext } from '@playwright/test';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// WXT's default build output for the chrome-mv3 target. Resolved relative
// to the worktree root (e2e/ → ../).
export const EXTENSION_PATH = path.resolve(__dirname, '..', '..', '.output', 'chrome-mv3');

export interface ExtensionFixtures {
  context: BrowserContext;
  extensionId: string;
}

export const test = base.extend<ExtensionFixtures>({
  context: async ({}, use) => {
    if (!fs.existsSync(path.join(EXTENSION_PATH, 'manifest.json'))) {
      throw new Error(
        `Extension build missing at ${EXTENSION_PATH}. Run \`pnpm build\` first.`,
      );
    }

    // Fresh per-spec userDataDir so spec runs are hermetic; the OS will GC the
    // tmpdir on shutdown.
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-e2e-'));

    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium', // required for headless extension support per Playwright docs
      // Headless 'new' mode supports extensions in modern Chromium; the test
      // runner's PWTEST_DEBUG env can be set to flip this for local debugging.
      headless: !process.env.PWTEST_HEADED,
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
      ],
      // GLOBALSETUP-INVESTIGATION (2026-05-10): Per-spec Chromium boot
      // accounts for ~64% of suite runtime. Tried adding boot-trim flags
      // (--disable-features=Translate, --disable-gpu, --no-first-run,
      // --metrics-recording-only, --disable-sync, etc.) — net change was
      // FLAT or slightly negative (3.7min vs 2.5min baseline at workers=4
      // on macOS). Hypothesis: process-spawn cost dominates over feature-
      // disable savings, and CPU contention at workers=4 swallows any
      // per-process win. A real speedup likely requires a globalSetup
      // that prewarms a userDataDir TEMPLATE and per-spec rsyncs it
      // (saving the SW registration cost), but the engineering cost
      // exceeds the runtime payback at current scale (~2.5min full
      // suite). Re-evaluate when the suite grows past 400 specs.
    });

    await use(context);
    await context.close();
    // Best-effort cleanup of the userDataDir; ignore errors on Windows file locks etc.
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      /* noop */
    }
  },

  extensionId: async ({ context }, use) => {
    // Manifest V3: extension lives in a service worker. It registers shortly
    // after the context launches; wait for it if it's not there yet.
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker');
    }
    // URL shape: chrome-extension://<id>/background.js → split[2] is <id>
    const extensionId = serviceWorker.url().split('/')[2];
    if (!extensionId) {
      throw new Error(`Could not parse extensionId from SW URL: ${serviceWorker.url()}`);
    }
    await use(extensionId);
  },
});

export const expect = test.expect;
