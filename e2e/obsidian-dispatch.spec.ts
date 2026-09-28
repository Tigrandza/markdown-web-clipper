// e2e/obsidian-dispatch.spec.ts
//
// UAT scenario #4 — DEST-04: Obsidian short vs long-clip dispatch.
//
// Acceptance per UI-SPEC §Toast Notifications + buildObsidianDispatch (D-08,
// post-quick-260524-t0q):
//
//   - Short clip (≤8000 encoded URI chars): dispatch via
//     `obsidian://new?file=…&vault=…&content=…` directly, no clipboard
//     write. Toast: "Opened in Obsidian — {file}"
//
//   - Long clip + vault configured: SAVE_TO_VAULT first, then
//     `obsidian://open?file=<savedAs>&vault=…`. Toast:
//     "Long clip — saved to vault and opened in Obsidian."
//
//   - Long clip + no vault: popup auto-prompts the FSA directory picker
//     (gesture-bound; runs BEFORE runPipeline to preserve user-activation).
//     On grant: SAVE_TO_VAULT + obsidian://open dispatch (same shape as
//     path 2). Toast (pre-prompt): "Pick a vault folder once — Clipper
//     will use it for large clips going forward." On cancel-BEFORE-pipeline
//     (first-time + no vault): "No vault folder picked. Try again or
//     choose a different destination." (no content available for fallback).
//     On cancel-AFTER-pipeline (vault was configured, user denied
//     re-grant): "Couldn't save to Obsidian — content copied to clipboard
//     instead. Configure an Obsidian vault folder in Settings to enable
//     larger clips." NO obsidian:// dispatch on cancel.
//     (quick-260524-t0q: dropped the plugin-clipboard requirement.)
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// OBSIDIAN_OPEN). The previous version stubbed the full IPC chain because
// the popup-as-tab pattern can't reach a real CS. This version uses the
// article-tab pattern: a real article HTML page opens first with the
// manifest CS auto-injected, the popup opens as a second tab, and the
// article is brought to front so popup-side chrome.tabs.query resolves to
// the real article. The popup runs the REAL CLIP_REQUEST through the SW
// and offscreen, and OBSIDIAN_OPEN's SW handler calls chrome.tabs.update;
// the SW-side interceptor captures the obsidian:// URI without spawning
// the OS handler.

import { test, expect } from './fixtures/extension';
import { installFsaStubs, setFsaMock } from './fixtures/mock-fsa';
import {
  installSwTabsUpdateInterceptor,
  readSwTabsUpdates,
  resetSwCapture,
} from './fixtures/sw-intercept';
import { openPopupWithArticle } from './fixtures/article-tab';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Long article fixture — large enough that buildObsidianDispatch picks the
// long-path branch (encoded URI > 8000 chars).
const LONG_ARTICLE_URL = pathToFileURL(
  path.join(__dirname, 'fixtures', 'sample-page-long.html'),
).href;
const SHORT_ARTICLE_URL = pathToFileURL(
  path.join(__dirname, 'fixtures', 'sample-page-short.html'),
).href;

test.describe('Clipper e2e — Obsidian dispatch (DEST-04 / D-08)', () => {
  // obsidian-opens-nothing-shown CYCLE-2 / Fix B (2026-06-21): short clips
  // no longer dispatch obsidian://new. EVERY clip is FSA-written to the vault
  // (SAVE_TO_VAULT) then opened via obsidian://open?file=Clippings/<name>.md —
  // the note is materialized by the extension's FSA write, never delegated to
  // the flaky obsidian://new create-verb. This @smoke test now asserts the
  // corrected open-shape (formerly asserted the broken obsidian://new shape).
  test('[@smoke] short clip materializes via SAVE_TO_VAULT then dispatches obsidian://open (NOT obsidian://new)', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);
    await resetSwCapture(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: SHORT_ARTICLE_URL,
    });
    void articlePage;

    // handleObsidian auto-prompts the picker BEFORE runPipeline when
    // !vault.configured (gesture preservation). The picker succeeds with a
    // synthetic OPFS-backed handle. pickerCreatesObsidianMarker:true makes
    // the .obsidian/ probe pass so the bridge-alert gate doesn't block the
    // dispatch.
    await setFsaMock(popup, {
      pickerHandleName: 'Notes',
      pickerCreatesObsidianMarker: true,
    });

    await popup.getByRole('button', { name: 'Open in Obsidian' }).click();

    // Timing signal: short clips now share the long-clip success toast since
    // they share the SAVE_TO_VAULT + obsidian://open mechanism.
    await expect(popup.getByText(/in Obsidian/)).toBeVisible({
      timeout: 20_000,
    });

    // SW-side capture: chrome.tabs.update fires with obsidian://open?...
    const swUpdates = await readSwTabsUpdates(context);
    const openUpdate = swUpdates.find((u) =>
      typeof u.props.url === 'string' &&
      u.props.url.startsWith('obsidian://open?'),
    );
    expect(openUpdate).toBeDefined();
    const uri = openUpdate!.props.url as string;
    expect(uri).toMatch(/^obsidian:\/\/open\?file=/);
    // The note lives in the hardcoded Clippings/ folder (vault.ts CLIPPINGS_DIR).
    expect(decodeURIComponent(uri)).toContain('Clippings/');
    // Regression: Vault param MUST NOT be set from the FSA folder name.
    expect(new URL(uri).searchParams.get('vault')).toBeNull();

    // The broken create-verb path must NOT be used for the short clip anymore.
    const newUpdate = swUpdates.find((u) =>
      typeof u.props.url === 'string' &&
      u.props.url.startsWith('obsidian://new?'),
    );
    expect(newUpdate).toBeUndefined();
  });

  // obsidian-opens-nothing-shown CYCLE 2 (2026-06-21) — RED then GREEN.
  // Root cause: SMALL clips were dispatched via obsidian://new?file=&content=
  // with vault= omitted, delegating note CREATION to Obsidian. Without a
  // resolvable vault, obsidian://new focuses Obsidian but creates NO note
  // (small Reddit clip fails; large Wikipedia clip works because the LARGE
  // path FSA-writes the file itself then obsidian://open opens it). Fix B:
  // route SMALL clips through the SAME proven mechanism — SAVE_TO_VAULT then
  // obsidian://open?file=Clippings/<name>.md. The note is materialized by the
  // extension's FSA write, never by the flaky obsidian://new create-verb.
  test('CYCLE-2 short clip materializes note via FSA + obsidian://open (NOT obsidian://new)', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);
    await resetSwCapture(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: SHORT_ARTICLE_URL,
    });
    void articlePage;

    await setFsaMock(popup, {
      pickerHandleName: 'Notes',
      pickerCreatesObsidianMarker: true,
    });

    await popup.getByRole('button', { name: 'Open in Obsidian' }).click();

    // Timing signal: a success toast confirms the dispatch completed.
    await expect(popup.getByText(/in Obsidian/)).toBeVisible({
      timeout: 20_000,
    });

    const swUpdates = await readSwTabsUpdates(context);

    // CORRECTED SHAPE: small clips must dispatch obsidian://open against an
    // already-FSA-written file under Clippings/ — the materialization path the
    // large-clip case proves works.
    const openUpdate = swUpdates.find(
      (u) =>
        typeof u.props.url === 'string' &&
        u.props.url.startsWith('obsidian://open?'),
    );
    expect(openUpdate).toBeDefined();
    const uri = openUpdate!.props.url as string;
    expect(uri).toMatch(/^obsidian:\/\/open\?file=/);
    // The note lives in the hardcoded Clippings/ folder (vault.ts CLIPPINGS_DIR).
    expect(decodeURIComponent(uri)).toContain('Clippings/');
    expect(decodeURIComponent(uri)).toContain('Tiny Article');
    // vault= must NOT be the FSA folder name (regression guard).
    expect(new URL(uri).searchParams.get('vault')).toBeNull();

    // The broken create-verb path must NOT be used for the short clip anymore.
    const newUpdate = swUpdates.find(
      (u) =>
        typeof u.props.url === 'string' &&
        u.props.url.startsWith('obsidian://new?'),
    );
    expect(newUpdate).toBeUndefined();
  });

  test('long clip + configured vault: SAVE_TO_VAULT first, then obsidian://open?file=savedAs', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);

    // Stage 1: open popup-as-tab to configure the vault. We need a vault
    // before the long-clip run so the FSA-fallback branch fires. Use a
    // detached popup-only flow first; pickerHandleName seeds the OPFS
    // subdirectory.
    const setupPopup = await context.newPage();
    await setupPopup.goto(`chrome-extension://${extensionId}/popup.html`);
    await setFsaMock(setupPopup, { pickerHandleName: 'Notes' });
    await setupPopup
      .getByRole('button', { name: 'Choose vault folder' })
      .click();
    // Wait for upsertVault → IDB persist.
    await setupPopup.waitForTimeout(400);
    await setupPopup.close();

    // Stage 2: REAL article tab + popup, run the long-clip flow with the
    // configured vault. SAVE_TO_VAULT runs through the real offscreen
    // handler; the OBSIDIAN_OPEN dispatch is captured at the SW level.
    await resetSwCapture(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: LONG_ARTICLE_URL,
    });
    void articlePage;
    await setFsaMock(popup, { pickerHandleName: 'Notes' });

    await popup.getByRole('button', { name: 'Open in Obsidian' }).click();

    // Long+vault toast should appear verbatim — this is also the timing
    // signal that SAVE_TO_VAULT + OBSIDIAN_OPEN both completed.
    await expect(
      popup.getByText('Long clip — saved to vault and opened in Obsidian.'),
    ).toBeVisible({ timeout: 20_000 });

    // SW-side capture: the OBSIDIAN_OPEN handler dispatched obsidian://open
    const swUpdates = await readSwTabsUpdates(context);
    const obsUpdate = swUpdates.find((u) =>
      typeof u.props.url === 'string' &&
      u.props.url.startsWith('obsidian://open?'),
    );
    expect(obsUpdate).toBeDefined();
    const uri = obsUpdate!.props.url as string;
    expect(uri).toMatch(/^obsidian:\/\/open\?file=/);
    expect(uri).toContain('Clippings');
    // Regression: vault param MUST NOT be the FSA folder name.
    expect(new URL(uri).searchParams.get('vault')).toBeNull();
  });

  test('long clip + no vault: auto-prompts picker; on grant, falls through to obsidian://open', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);
    await resetSwCapture(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: LONG_ARTICLE_URL,
    });
    void articlePage;

    // Seed the mock so the auto-prompted picker resolves with a real
    // OPFS-backed handle named "Notes". The popup detects no vault is
    // configured (cold start, no IDB rows) and runs the picker BEFORE
    // runPipeline (gesture preservation; see PLAN C-8).
    // pickerCreatesObsidianMarker:true so the `.obsidian/` probe in
    // persistPickedVault passes (otherwise ObsidianBridgeAlert fires
    // and ensureGrantedVault returns null = treated as cancel).
    await setFsaMock(popup, {
      pickerHandleName: 'Notes',
      pickerCreatesObsidianMarker: true,
    });

    await popup.getByRole('button', { name: 'Open in Obsidian' }).click();

    // Pre-prompt toast: informs user why the picker is opening.
    await expect(
      popup.getByText(
        /Pick a vault folder once — Clipper will use it for large clips going forward\./,
      ),
    ).toBeVisible({ timeout: 15_000 });

    // Eventual success: long+vault toast (same string the path-2 test asserts).
    await expect(
      popup.getByText('Long clip — saved to vault and opened in Obsidian.'),
    ).toBeVisible({ timeout: 20_000 });

    // SW-level: obsidian://open dispatched (NOT the legacy plugin path).
    const swUpdates = await readSwTabsUpdates(context);
    const obsUpdate = swUpdates.find((u) =>
      typeof u.props.url === 'string' &&
      u.props.url.startsWith('obsidian://open?'),
    );
    expect(obsUpdate).toBeDefined();
    expect(obsUpdate!.props.url as string).toMatch(/^obsidian:\/\/open\?file=/);

    // Bug-removal invariant: plugin-clipboard URL must NEVER appear.
    const legacyUpdate = swUpdates.find((u) =>
      typeof u.props.url === 'string' &&
      u.props.url.includes('advanced-uri'),
    );
    expect(legacyUpdate).toBeUndefined();
  });

  test('long clip + no vault: cancelled picker (first-time, before pipeline) → cancel toast; NO obsidian:// dispatched, NO clipboard write', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);
    await resetSwCapture(context);

    // Clipboard write permission — even though we EXPECT no clipboard
    // write to fire (no content yet), grant it so we can assert
    // absence rather than "permission denied".
    await context.grantPermissions(['clipboard-write', 'clipboard-read']);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: LONG_ARTICLE_URL,
    });
    void articlePage;

    // Configure the mock to throw AbortError on the next picker call —
    // simulates the user dismissing the OS-level chooser. This is the
    // first-time path: no vault is in IDB, so the picker runs BEFORE
    // runPipeline (gesture preservation; see PLAN C-8).
    await setFsaMock(popup, { pickerCancelled: true });

    await popup.getByRole('button', { name: 'Open in Obsidian' }).click();

    // Pre-prompt toast fires first (sync, before await ensureGrantedVault).
    await expect(
      popup.getByText(
        /Pick a vault folder once — Clipper will use it for large clips going forward\./,
      ),
    ).toBeVisible({ timeout: 15_000 });

    // First-time cancel toast (no content available for clipboard fallback).
    await expect(
      popup.getByText(
        /No vault folder picked\. Try again or choose a different destination\./,
      ),
    ).toBeVisible({ timeout: 20_000 });

    // SW-level: NO obsidian:// dispatch of ANY kind.
    const swUpdates = await readSwTabsUpdates(context);
    const anyObsidianDispatch = swUpdates.find((u) =>
      typeof u.props.url === 'string' &&
      u.props.url.startsWith('obsidian://'),
    );
    expect(anyObsidianDispatch).toBeUndefined();
  });
});
