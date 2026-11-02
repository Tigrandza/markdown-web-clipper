// e2e/fixtures/extension.ts
//
// Playwright test fixture that loads the WXT-built `.output/chrome-mv3/`
// extension into a persistent Chromium context and exposes:
//   - `context`: the BrowserContext with the extension loaded
//   - `extensionId`: the chrome-extension://<id>/... ID, resolved from the
//      service worker URL once it's registered
//   - `fixturesBaseUrl`: a worker-scoped http://127.0.0.1:<port> URL serving
//      the e2e/fixtures/ directory as static files. Use this instead of
//      `file://…/sample-page.html` so the manifest's <all_urls> CS auto-
//      injects (Chrome silently skips file:// CS injection unless the user
//      manually toggles "Allow access to file URLs" in chrome://extensions,
//      which we can't set from a Playwright launch flag).
//
// References:
//   - https://playwright.dev/docs/chrome-extensions (the canonical recipe)
//   - CLAUDE.md §Testing — channel:'chromium' is required for headless
//     extension support; persistent context per-spec to avoid startup races.

import { test as base, chromium, type BrowserContext } from '@playwright/test';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// WXT's default build output for the chrome-mv3 target. Resolved relative
// to the worktree root (e2e/ → ../).
export const EXTENSION_PATH = path.resolve(__dirname, '..', '..', '.output', 'chrome-mv3');

// Absolute path to e2e/fixtures/ — served as the doc root for the static
// fixtures HTTP server below.
const FIXTURES_DIR = __dirname;

// quick-261030-f39 (roadmap P1, Edge) — the msedge-smoke project runs against an
// INSTALLED Microsoft Edge (Playwright never downloads it). Checked at the
// usual install paths; when absent the context fixture skips the test.
const EDGE_PATHS: Record<string, string[]> = {
  darwin: ['/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'],
  linux: ['/opt/microsoft/msedge/msedge', '/usr/bin/microsoft-edge'],
  win32: [
    path.join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ],
};

export function isEdgeInstalled(): boolean {
  return (EDGE_PATHS[process.platform] ?? []).some((p) => fs.existsSync(p));
}

export interface ExtensionFixtures {
  context: BrowserContext;
  extensionId: string;
}

export interface WorkerFixtures {
  fixturesBaseUrl: string;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Spin up a tiny static-file server on a random OS-assigned port. Worker-
 * scoped so the boot cost amortizes across every spec in the worker, but
 * each worker gets its own port so parallel workers don't collide on a
 * shared port (and to keep each worker's blast radius small if a route
 * mutates the doc root). Closed on worker teardown.
 *
 * Doc root = e2e/fixtures/. The server serves files relative to it; path
 * traversal (`../`) is rejected.
 */
function startFixturesServer(): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
        const decoded = decodeURIComponent(reqUrl.pathname);
        const safePath = path.normalize(decoded).replace(/^([/\\])+/, '');
        const filePath = path.join(FIXTURES_DIR, safePath);
        // Reject path traversal: the resolved file must stay inside FIXTURES_DIR.
        const rel = path.relative(FIXTURES_DIR, filePath);
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        fs.readFile(filePath, (err, buf) => {
          if (err) {
            res.statusCode = 404;
            res.end('Not Found');
            return;
          }
          const ext = path.extname(filePath).toLowerCase();
          res.statusCode = 200;
          res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
          res.setHeader('Cache-Control', 'no-store');
          res.end(buf);
        });
      } catch {
        res.statusCode = 500;
        res.end('Server error');
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Static fixtures server failed to bind'));
        return;
      }
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      const close = () =>
        new Promise<void>((r) => {
          server.close(() => r());
        });
      resolve({ baseUrl, close });
    });
    server.on('error', reject);
  });
}

export const test = base.extend<ExtensionFixtures, WorkerFixtures>({
  fixturesBaseUrl: [
    async ({}, use) => {
      const { baseUrl, close } = await startFixturesServer();
      await use(baseUrl);
      await close();
    },
    { scope: 'worker' },
  ],

  context: async ({ channel }, use, testInfo) => {
    const isEdge = channel === 'msedge';
    testInfo.skip(isEdge && !isEdgeInstalled(), 'Microsoft Edge is not installed');

    if (!fs.existsSync(path.join(EXTENSION_PATH, 'manifest.json'))) {
      throw new Error(
        `Extension build missing at ${EXTENSION_PATH}. Run \`pnpm build\` first.`,
      );
    }

    // Fresh per-spec userDataDir so spec runs are hermetic; the OS will GC the
    // tmpdir on shutdown.
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clipper-e2e-'));

    const context = await chromium.launchPersistentContext(userDataDir, {
      // 'chromium' is required for headless extension support per Playwright
      // docs. The msedge-smoke project sets channel 'msedge' (installed Edge).
      channel: isEdge ? 'msedge' : 'chromium',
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

  extensionId: async ({ context, channel }, use) => {
    // Manifest V3: extension lives in a service worker. It registers shortly
    // after the context launches; wait for it if it's not there yet.
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      try {
        serviceWorker = await context.waitForEvent('serviceworker', {
          timeout: channel === 'msedge' ? 15_000 : undefined,
        });
      } catch (err) {
        // Playwright's docs say branded Chrome and Edge dropped the
        // --load-extension side-loading flag. If this Edge build ignored it,
        // say so plainly instead of a bare timeout.
        if (channel === 'msedge') {
          throw new Error(
            'Clipper did not load in Microsoft Edge: no service worker within 15s. ' +
              'This Edge build probably ignores --load-extension ' +
              '(https://playwright.dev/docs/chrome-extensions).',
            { cause: err },
          );
        }
        throw err;
      }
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
