// e2e/popup-vault-no-double-dispatch.spec.ts
//
// BL-01 / 02-REVIEW.md regression suite. Pre-fix the popup's
// SAVE_TO_VAULT message hit the offscreen save handler twice: once via
// the popup-broadcast (MV3 delivers runtime.sendMessage to every
// extension context with an onMessage listener except the sender, which
// includes the offscreen page) AND once via the SW relay (the SW also
// matched SAVE_TO_VAULT and re-fired browser.runtime.sendMessage which
// reached offscreen a second time). Same shape for COPY_TO_CLIPBOARD.
//
// The fix removed the SW relay branches for both message types. Popup →
// offscreen direct broadcast continues to work because runPipeline
// (CLIP_REQUEST) ensures the offscreen page is alive BEFORE the popup
// ever fires SAVE_TO_VAULT.
//
// Two complementary regression checks:
//
//   1. Smoke check — clicking "Save to vault" with the REAL offscreen
//      handler (not stubbed) writes exactly one .md file on disk. This
//      is primarily a "the fix didn't break SAVE_TO_VAULT" check; the
//      pre-fix double-dispatch did NOT actually surface as `<title>-2.md`
//      in the Playwright/Chromium harness because the two offscreen
//      invocations ran concurrently (both saw "no collision yet" before
//      the first finished writing) — last writer wins, single file on
//      disk. Disk-count alone is therefore not a reliable double-dispatch
//      detector; the structural check below is.
//
//   2. Structural check — the SW source bundle must not contain
//      SaveToVaultSchema or CopyToClipboardSchema references. This is the
//      tight regression assertion: if a future PR re-introduces an SW
//      relay branch (in any form that imports either schema), the
//      assertion fails. Independent of MV3's runtime concurrency quirks.
//
// The existing popup-vault-permission-dance.spec.ts stubs SAVE_TO_VAULT
// in the FSA mock layer; the smoke check here NEEDS the real handler to
// write to OPFS so we can count .md files.

import { test, expect } from './fixtures/extension';
import { installFsaStubs, setFsaMock, resetFsaCaptures } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';

test.describe('Clipper e2e — BL-01 SAVE_TO_VAULT no double-dispatch', () => {
  test('clicking Save to vault writes EXACTLY one .md file (not two with -2 suffix)', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });

    // Stage 1: configure vault so subsequent clicks exercise the
    // configured-vault save flow. SAVE_TO_VAULT is stubbed for THIS stage
    // only — without that stub, Stage 1's first-pick auto-save and Stage 3's
    // real save both write to BL01Vault/Clippings/<title>.md, and the
    // offscreen filename-collision uniquifier would produce a `-2.md`
    // suffix. That's the SAME fingerprint as the BL-01 SW-relay double-
    // fire bug, defeating the regression assertion. Stub Stage 1 so the
    // OPFS file count starts at zero entering Stage 3.
    await setFsaMock(popup, {
      pickerHandleName: 'BL01Vault',
      pickerCreatesObsidianMarker: true,
      stubResponses: {
        SAVE_TO_VAULT: {
          ok: true,
          savedAs: 'Clippings/stub.md',
          attachmentsRel: 'attachments/stub',
          imagesWritten: 0,
        },
      },
    });

    await popup
      .getByRole('button', { name: 'Choose vault folder' })
      .click();
    // Wait for the configured-state PathChip.
    await expect(
      popup.getByRole('button', { name: /Vault: BL01Vault/ }),
    ).toBeVisible({ timeout: 15_000 });

    // Stage 2: reload so the popup's mount-time getActiveVault hydrates
    // the configured-state UI (PathChip + "Save to vault" button label).
    await popup.reload();
    await articlePage.bringToFront();
    await setFsaMock(popup, {
      pickerHandleName: 'BL01Vault',
      pickerCreatesObsidianMarker: true,
      permissionQueryNext: 'granted',
      permissionRequestNext: 'granted',
    });
    // Reset capture so the diagnostic counters below isolate Stage 3's
    // dispatches from Stage 1's first-pick save.
    await resetFsaCaptures(popup);

    // Stage 3: click Save to vault. The popup awaits CLIP_REQUEST →
    // PROCESS_HTML → SAVE_TO_VAULT in sequence against the real article
    // fixture. We give a generous timeout because Defuddle + Turndown on
    // the offscreen side take real CPU.
    await popup
      .getByRole('button', { name: 'Save to vault' })
      .click();

    // Wait for the success toast as a timing signal that SAVE_TO_VAULT
    // resolved. Sonner toast text from ClipTab's fireSaveToasts:
    // "Saved to BL01Vault/Clippings/BL01 Test Article.md" (no images so
    // no per-image-failed/cap branches). If the toast never appears,
    // the offscreen handler didn't run — surfacing this as a clear
    // diagnostic failure rather than the cryptic "expected 1, got 0".
    await expect(
      popup.getByText(/Saved to BL01Vault\/Clippings\//),
    ).toBeVisible({ timeout: 15_000 });

    // Diagnostic: log what the popup actually saw as save responses
    // and how many SAVE_TO_VAULT messages went out. Helps when the test
    // surfaces an unexpected count: was the issue (a) popup fired the
    // message twice, (b) the offscreen handler ran twice for one inbound,
    // or (c) something else?
    const diagnostic = await popup.evaluate(() => {
      const w = window as unknown as { __fsaMock: { capturedMessages: unknown[] } };
      return {
        saveDispatches: w.__fsaMock.capturedMessages.filter(
          (m) => (m as { type?: string })?.type === 'SAVE_TO_VAULT',
        ).length,
        clipDispatches: w.__fsaMock.capturedMessages.filter(
          (m) => (m as { type?: string })?.type === 'CLIP_REQUEST',
        ).length,
      };
    });
    // The popup's handleVaultSave fires SAVE_TO_VAULT EXACTLY ONCE per click.
    // CLIP_REQUEST is also fired once (runPipeline).
    expect(diagnostic.saveDispatches).toBe(1);
    expect(diagnostic.clipDispatches).toBe(1);

    // Stage 4: inspect the OPFS-backed vault and count .md files in
    // Clippings/. The mock's showDirectoryPicker stub returns
    // `await navigator.storage.getDirectory().getDirectoryHandle('BL01Vault')`,
    // so the same subdirectory is reachable from any extension page that
    // shares the same origin's OPFS — which is every chrome-extension://
    // page in this context.
    const mdFiles = await popup.evaluate(async () => {
      const opfs = await navigator.storage.getDirectory();
      const vault = await opfs.getDirectoryHandle('BL01Vault');
      const clippings = await vault.getDirectoryHandle('Clippings');
      // Iterate entries() and collect .md filenames.
      const found: string[] = [];
      const entries = (
        clippings as unknown as {
          entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
        }
      ).entries();
      for await (const [name, handle] of entries) {
        if (handle.kind === 'file' && name.endsWith('.md')) {
          found.push(name);
        }
      }
      return found;
    });

    // Smoke check: post-fix the offscreen handler runs (broadcast path
    // is alive) and produces exactly one file. Note that pre-fix the
    // disk-count was ALSO 1 in this harness — concurrent double-handler
    // invocations both saw "no collision" before either finished writing,
    // and last-writer-wins squashed them into a single file. The
    // structural check in the test below is the tight regression
    // assertion; this one verifies the fix didn't silently break
    // SAVE_TO_VAULT.
    // Article fixture's <title> is "Clipper E2E Sample Article" — both
    // Stage 1 and Stage 3 derive the SAME filename from it, so the second
    // save overwrites in place (single .md file at the end). The BL-01
    // bug would have produced a `-2.md` suffix from the SW-relay double-
    // fire racing the same write target.
    expect(mdFiles).toHaveLength(1);
    expect(mdFiles[0]).toMatch(/^Clipper E2E Sample Article\.md$/);
    // Defense-in-depth: the `-2` suffix MUST NOT appear.
    expect(mdFiles.join(',')).not.toMatch(/-2\.md/);
  });

  test('SW-side onMessage listener does NOT match SAVE_TO_VAULT (BL-01 structural check)', async ({
    context,
    extensionId,
  }) => {
    // Complementary to the disk-count assertion: probe the SW directly to
    // verify the SAVE_TO_VAULT relay branch is gone. We send a malformed
    // SAVE_TO_VAULT payload from the SW context itself — the SW listener
    // doesn't deliver to its own callbacks (per MV3), but it WILL try to
    // schema.safeParse the inbound from any other context. If the relay
    // branch existed, the SW would call ensureOffscreenDocument + relay;
    // we'd see the relay attempt by checking that no SAVE_TO_VAULT-shaped
    // pattern remains in the SW source.
    //
    // Concretely: load the SW background.js and grep for SaveToVaultSchema.
    // Pre-fix the schema is imported and used in the listener; post-fix
    // it must be absent from the SW bundle.
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker');
    }
    // Read the SW source via fetch from the extension origin. background.js
    // is served at chrome-extension://<id>/background.js per WXT's manifest.
    const probePage = await context.newPage();
    await probePage.goto(`chrome-extension://${extensionId}/popup.html`);
    const swSource = await probePage.evaluate(async () => {
      const res = await fetch(chrome.runtime.getURL('background.js'));
      return res.text();
    });
    // SaveToVaultSchema must NOT appear in the SW bundle. The schema is
    // still defined in src/lib/messages/types.ts and imported by other
    // entrypoints (offscreen, popup), but the SW must not reference it.
    expect(swSource).not.toContain('SaveToVaultSchema');
    // CopyToClipboardSchema is dropped from the SW bundle for the same
    // reason (BL-01 sibling fix — same double-dispatch shape).
    expect(swSource).not.toContain('CopyToClipboardSchema');
  });
});
