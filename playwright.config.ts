// Playwright configuration for the Clipper extension's e2e harness.
//
// We do NOT use a `webServer` block — the "server" is the loaded extension
// itself, and individual specs serve their fixture HTML via the `file://`
// scheme or by pointing at the bundled `chrome-extension://...` URL.
//
// Parallelism: fullyParallel + workers >1 IS safe because every spec
// allocates its own userDataDir via `mkdtempSync` (see
// `e2e/fixtures/extension.ts`). Each persistent context's chrome.storage,
// IDB, and OPFS live in their per-spec userDataDir, so parallel specs
// don't collide. Cap at PWTEST_WORKERS env var or default to 4 (a balance
// between speedup and macOS file-descriptor pressure).
//
// Smoke vs. full: tag specs with `@smoke` for the fast PR-time subset.
// Run via `pnpm e2e --grep @smoke` (one per major surface, ~30s total).
// CI nightly runs the full suite untagged.

import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PARALLEL = process.env.PWTEST_SERIAL !== '1';
const WORKERS = process.env.PWTEST_WORKERS
  ? Number(process.env.PWTEST_WORKERS)
  : PARALLEL
    ? 4
    : 1;

// quick-261030-f39 (roadmap P1, Edge) — the `msedge-smoke` project re-runs the
// @smoke subset in an installed Microsoft Edge (`channel: 'msedge'`; Playwright
// does not download Edge). Where Edge is not installed every msedge test is
// skipped by the extension fixture (isEdgeInstalled), so `pnpm e2e` stays green on any machine.
// Run only Edge: `pnpm e2e --project=msedge-smoke`.
export default defineConfig({
  testDir: path.join(__dirname, 'e2e'),
  testMatch: /.*\.spec\.ts/,
  fullyParallel: PARALLEL,
  workers: WORKERS,
  // CI gets 2 retries to absorb infrastructure flakes (network blips,
  // headless Chromium startup races); local stays at 0 so flake-bug
  // discovery isn't masked by silent retries. Pair with PWTEST_SERIAL=1
  // and re-run the suite N× via `scripts/detect-flaky-e2e.sh` to find
  // genuine flakes.
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI
    ? [
        ['github'],
        ['html', { open: 'never', outputFolder: 'playwright-report' }],
      ]
    : 'list',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    actionTimeout: 10_000,
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    // The full suite, in Playwright's bundled Chromium (see e2e/fixtures/extension.ts).
    { name: 'chromium' },
    {
      name: 'msedge-smoke',
      grep: /@smoke/,
      use: { channel: 'msedge' },
    },
  ],
});
