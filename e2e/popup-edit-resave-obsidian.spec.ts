// e2e/popup-edit-resave-obsidian.spec.ts
//
// UI-01 + D-03: Edit-tab Re-save → Obsidian URI flow.
//
// V3: ClipTab destination handlers call setLastDestination('obsidian')
// alongside saveLastDest. EditTab reads lastDestination and renders the
// "Re-open in Obsidian" label/icon (D-03).
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// GET_TEMPLATE_LIST / APPLY_TEMPLATE / OBSIDIAN_OPEN). The popup's
// runtime.sendMessage capture in mock-fsa records the OBSIDIAN_OPEN
// envelope before the SW relays it to chrome.tabs.update; the SW-side
// interceptor then captures the obsidian:// URI without OS-handler
// navigation.

import { test, expect } from './fixtures/extension';
import { installFsaStubs, readFsaMock, setFsaMock } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';
import { installSwTabsUpdateInterceptor } from './fixtures/sw-intercept';

test.describe('Clipper e2e — Edit-tab Re-save Obsidian flow (UI-01 + D-03)', () => {
  test('Clip-tab Obsidian dispatch fires OBSIDIAN_OPEN with obsidian:// URI; Edit tab activates', async ({
    context,
    extensionId,
    fixturesBaseUrl,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      // file:// CS injection requires the user to manually toggle "Allow
      // access to file URLs" per-extension in chrome://extensions — there's
      // no Playwright launch flag for it. Serve the same fixture HTML over
      // http://127.0.0.1 instead so the manifest's <all_urls> CS auto-injects.
      articleUrl: `${fixturesBaseUrl}/sample-page.html`,
    });
    // quick-260524-t0q changed handleObsidian to demand a vault upfront when
    // none is configured (`obsidianNeedsVaultUpfront = ... || !vault.configured`).
    // The mock picker must therefore return a handle that passes
    // isObsidianVault() so the ObsidianBridgeAlert does not block the flow.
    await setFsaMock(popup, { pickerCreatesObsidianMarker: true });

    // Re-focus the article tab right before the CLIP_TAB-triggering click —
    // popup.click() can shift focus to the popup tab, which would make the
    // popup's chrome.tabs.query({active:true}) resolve to itself (no CS).
    await articlePage.bringToFront();
    await popup.getByRole('button', { name: /Open in Obsidian/i }).click();
    await expect(popup.getByText(/Opened in Obsidian/i)).toBeVisible({
      timeout: 15_000,
    });

    // OBSIDIAN_OPEN dispatched with a valid URI (popup-side capture).
    const obsidianCalls = (await readFsaMock(popup)).capturedMessages.filter(
      (m) => (m as { type?: string })?.type === 'OBSIDIAN_OPEN',
    );
    expect(obsidianCalls.length).toBeGreaterThanOrEqual(1);
    const lastCall = obsidianCalls[obsidianCalls.length - 1] as {
      type: string;
      uri: string;
    };
    expect(lastCall.uri).toMatch(/^obsidian:\/\//);

    // Edit tab activated.
    await expect(popup.getByRole('tab', { name: 'Edit' })).toBeEnabled();
  });

  test('V3: Re-save button reads "Re-open in Obsidian" when lastDestination=obsidian', async ({
    context,
    extensionId,
    fixturesBaseUrl,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: `${fixturesBaseUrl}/sample-page.html`,
    });
    // See test above: vault is now required upfront for short Obsidian clips.
    await setFsaMock(popup, { pickerCreatesObsidianMarker: true });

    await articlePage.bringToFront();

    await popup.getByRole('button', { name: /Open in Obsidian/i }).click();
    await expect(popup.getByText(/Opened in Obsidian/i)).toBeVisible({
      timeout: 15_000,
    });

    await popup.getByRole('tab', { name: 'Edit' }).click();
    await expect(
      popup.getByRole('button', { name: /Re-save & open in Obsidian/i }),
    ).toBeVisible({ timeout: 5_000 });
  });

  // ────────────────────────────────────────────────────────────────────
  // quick-260526-239 — Edit-tab Re-save now PERSISTS mdDraft before
  // re-opening Obsidian. Pre-fix this handler only dispatched
  // obsidian://open with the original filename, discarding user edits.
  // The three tests below exercise the size-tree (long → SAVE_TO_VAULT
  // then OBSIDIAN_OPEN; short → obsidian://new?content=<edited> only)
  // plus the i18n label flip.
  // ────────────────────────────────────────────────────────────────────

  test('quick-260526-239: long-clip Re-save dispatches SAVE_TO_VAULT (edited markdown + bare-leaf overwriteExact) BEFORE OBSIDIAN_OPEN', async ({
    context,
    extensionId,
    fixturesBaseUrl,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: `${fixturesBaseUrl}/sample-page-long.html`,
    });
    await setFsaMock(popup, {
      pickerCreatesObsidianMarker: true,
      pickerHandleName: 'TestVault',
    });

    // First-clip Obsidian on the long fixture: triggers the long-clip
    // path → SAVE_TO_VAULT + obsidian://open?file=<savedAs>, and crucially
    // sets originalSavedFilename via ClipTab.tsx:1323 so the Edit-tab
    // Re-save flow has a leaf to overwrite.
    await articlePage.bringToFront();
    await popup.getByRole('button', { name: /Open in Obsidian/i }).click();
    await expect(popup.getByText(/Opened in Obsidian/i)).toBeVisible({
      timeout: 15_000,
    });

    // Baseline counts BEFORE the Edit-tab Re-save click.
    const initial = await readFsaMock(popup);
    const initialSaveCount = initial.capturedMessages.filter(
      (m) => m?.type === 'SAVE_TO_VAULT',
    ).length;
    const initialOpenCount = initial.capturedMessages.filter(
      (m) => m?.type === 'OBSIDIAN_OPEN',
    ).length;

    // Switch to Edit tab + type a sentinel into the CodeMirror editor.
    // The CM6 updateListener writes back to mdDraft on every docChanged
    // (SharedEditorCore.tsx:185-189), so typing here flows naturally to
    // the same store value handleResaveObsidian reads.
    await popup.getByRole('tab', { name: 'Edit' }).click();
    const cmContent = popup.locator('.cm-content').first();
    await expect(cmContent).toBeVisible({ timeout: 10_000 });
    const sentinel = 'UAT_EDIT_MARKER_260526_239';
    // Focus the contenteditable, jump to the END (Cmd/Ctrl+End is a
    // standard CM6 keybinding), then type. Using keyboard.type bypasses
    // the contenteditable awkwardness of `fill()` against CM's DOM.
    await cmContent.click();
    // CM6's defaultKeymap binds Mod-End to cursorDocEnd on every OS;
    // use ControlOrMeta for cross-platform robustness.
    await popup.keyboard.press('ControlOrMeta+End');
    await popup.keyboard.type(`\n\n${sentinel}\n`);

    await popup
      .getByRole('button', { name: /Re-save & open in Obsidian/i })
      .click();

    // Poll until a NEW SAVE_TO_VAULT envelope lands AND contains the
    // sentinel — the latter is the discriminator that proves the Re-save
    // dispatch (not just an in-flight first-clip retry) is what we're
    // measuring. Either condition shifting alone could be a flaky
    // pre-click message.
    await expect
      .poll(
        async () =>
          (await readFsaMock(popup)).capturedMessages.some(
            (m) =>
              m?.type === 'SAVE_TO_VAULT' &&
              typeof (m as { markdown?: unknown }).markdown === 'string' &&
              ((m as { markdown: string }).markdown as string).includes(
                sentinel,
              ),
          ),
        { timeout: 20_000 },
      )
      .toBe(true);

    const afterSave = await readFsaMock(popup);
    const newSaveIdx = afterSave.capturedMessages.findIndex(
      (m) =>
        m?.type === 'SAVE_TO_VAULT' &&
        typeof (m as { markdown?: unknown }).markdown === 'string' &&
        ((m as { markdown: string }).markdown as string).includes(sentinel),
    );
    expect(newSaveIdx).toBeGreaterThanOrEqual(0);
    const newSave = afterSave.capturedMessages[newSaveIdx] as {
      type: string;
      markdown: string;
      overwriteExact?: string;
    };
    expect(newSave.markdown).toContain(sentinel);
    expect(typeof newSave.overwriteExact).toBe('string');
    expect(newSave.overwriteExact!.length).toBeGreaterThan(0);
    // Bare leaf — `Clippings/` prefix stripped per dispatch.ts:62.
    expect(newSave.overwriteExact!.startsWith('Clippings/')).toBe(false);
    expect(newSave.overwriteExact).toMatch(/\.md$/);
    // Sanity: SAVE_TO_VAULT count grew vs. the pre-click baseline.
    const finalSaveCount = afterSave.capturedMessages.filter(
      (m) => m?.type === 'SAVE_TO_VAULT',
    ).length;
    expect(finalSaveCount).toBeGreaterThan(initialSaveCount);

    // Poll until the OBSIDIAN_OPEN that lives AFTER the Re-save SAVE_TO_VAULT
    // lands. The save-then-open ordering means the new OBSIDIAN_OPEN must
    // come at an index higher than newSaveIdx in the captured stream.
    await expect
      .poll(
        async () => {
          const msgs = (await readFsaMock(popup)).capturedMessages;
          return msgs.findIndex(
            (m, i) =>
              i > newSaveIdx &&
              m?.type === 'OBSIDIAN_OPEN' &&
              typeof (m as { uri?: unknown }).uri === 'string' &&
              ((m as { uri: string }).uri as string).startsWith(
                'obsidian://open?',
              ),
          );
        },
        { timeout: 20_000 },
      )
      .toBeGreaterThanOrEqual(0);

    const afterOpen = await readFsaMock(popup);
    const newOpenIdx = afterOpen.capturedMessages.findIndex(
      (m, i) =>
        i > newSaveIdx &&
        m?.type === 'OBSIDIAN_OPEN' &&
        typeof (m as { uri?: unknown }).uri === 'string' &&
        ((m as { uri: string }).uri as string).startsWith('obsidian://open?'),
    );
    expect(newOpenIdx).toBeGreaterThanOrEqual(0);
    const newOpen = afterOpen.capturedMessages[newOpenIdx] as {
      type: string;
      uri: string;
    };
    expect(newOpen.uri).toMatch(/^obsidian:\/\/open\?file=/);
    // The OBSIDIAN_OPEN URI must reference the SAME leaf the SAVE_TO_VAULT
    // wrote — encoded form of overwriteExact (with `.md`). buildObsidianDispatch
    // long path uses `fsaSavedPath` verbatim (encoded via encodeURIComponent).
    const expectedLeaf = encodeURIComponent(newSave.overwriteExact!);
    expect(newOpen.uri).toContain(expectedLeaf);
    const finalOpenCount = afterOpen.capturedMessages.filter(
      (m) => m?.type === 'OBSIDIAN_OPEN',
    ).length;
    expect(finalOpenCount).toBeGreaterThan(initialOpenCount);

    // ORDER assertion — the whole point of the fix: save BEFORE open.
    expect(newSaveIdx).toBeLessThan(newOpenIdx);
  });

  test('quick-260526-239: short-clip Re-save re-emits obsidian://new?content=<edited> without SAVE_TO_VAULT', async ({
    context,
    extensionId,
    fixturesBaseUrl,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: `${fixturesBaseUrl}/sample-page.html`,
    });
    // pickerCreatesObsidianMarker clears the upfront-vault gate
    // (quick-260524-t0q invariant); the short Re-save path itself does
    // NOT touch the vault, but the first-clip Obsidian on this fixture
    // still demands a configured-vault upfront.
    await setFsaMock(popup, { pickerCreatesObsidianMarker: true });

    await articlePage.bringToFront();
    await popup.getByRole('button', { name: /Open in Obsidian/i }).click();
    await expect(popup.getByText(/Opened in Obsidian/i)).toBeVisible({
      timeout: 15_000,
    });

    const initial = await readFsaMock(popup);
    const initialSaveCount = initial.capturedMessages.filter(
      (m) => m?.type === 'SAVE_TO_VAULT',
    ).length;
    const initialOpenCount = initial.capturedMessages.filter(
      (m) => m?.type === 'OBSIDIAN_OPEN',
    ).length;

    await popup.getByRole('tab', { name: 'Edit' }).click();
    const cmContent = popup.locator('.cm-content').first();
    await expect(cmContent).toBeVisible({ timeout: 10_000 });
    const sentinel = 'UAT_EDIT_MARKER_SHORT_260526_239';
    await cmContent.click();
    await popup.keyboard.press('ControlOrMeta+End');
    await popup.keyboard.type(`\n\n${sentinel}\n`);

    await popup
      .getByRole('button', { name: /Re-save & open in Obsidian/i })
      .click();

    // Wait for an OBSIDIAN_OPEN envelope whose URI carries the sentinel
    // in the encoded content param. The first-clip OBSIDIAN_OPEN already
    // landed before the Re-save click — using the sentinel as the
    // discriminator means we wait for the Re-save dispatch specifically,
    // not just "any new OBSIDIAN_OPEN."
    await expect
      .poll(
        async () =>
          (await readFsaMock(popup)).capturedMessages.some(
            (m) =>
              m?.type === 'OBSIDIAN_OPEN' &&
              typeof (m as { uri?: unknown }).uri === 'string' &&
              decodeURIComponent(
                (m as { uri: string }).uri as string,
              ).includes(sentinel),
          ),
        { timeout: 20_000 },
      )
      .toBe(true);

    const after = await readFsaMock(popup);
    const newOpen = [...after.capturedMessages]
      .reverse()
      .find(
        (m) =>
          m?.type === 'OBSIDIAN_OPEN' &&
          typeof (m as { uri?: unknown }).uri === 'string' &&
          decodeURIComponent(
            (m as { uri: string }).uri as string,
          ).includes(sentinel),
      ) as { type: string; uri: string } | undefined;
    expect(newOpen).toBeTruthy();
    expect(newOpen!.uri).toMatch(/^obsidian:\/\/new\?/);
    expect(decodeURIComponent(newOpen!.uri)).toContain(sentinel);
    // Sanity: OBSIDIAN_OPEN count grew vs. baseline.
    const finalOpenCount = after.capturedMessages.filter(
      (m) => m?.type === 'OBSIDIAN_OPEN',
    ).length;
    expect(finalOpenCount).toBeGreaterThan(initialOpenCount);

    // SAVE_TO_VAULT count UNCHANGED — the short path never writes to disk.
    const finalSaveCount = after.capturedMessages.filter(
      (m) => m?.type === 'SAVE_TO_VAULT',
    ).length;
    expect(finalSaveCount).toBe(initialSaveCount);
  });

  // Test C — i18n label regression guard. Note the existing two tests
  // above already exercise the label-change-after-first-clip path on
  // both short and long fixtures; this is an additional explicit guard
  // pinned to the new wording so future i18n key edits surface a clear
  // regression diagnosis here. The Clip-tab "Open in Obsidian" button
  // (key `ui_open_in_obsidian`) is a DIFFERENT key and is unchanged.
  test('quick-260526-239: Edit-tab Re-save button label reads "Re-save & open in Obsidian"', async ({
    context,
    extensionId,
    fixturesBaseUrl,
  }) => {
    await installFsaStubs(context);
    await installSwTabsUpdateInterceptor(context);

    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
      articleUrl: `${fixturesBaseUrl}/sample-page.html`,
    });
    await setFsaMock(popup, { pickerCreatesObsidianMarker: true });

    await articlePage.bringToFront();
    await popup.getByRole('button', { name: /Open in Obsidian/i }).click();
    await expect(popup.getByText(/Opened in Obsidian/i)).toBeVisible({
      timeout: 15_000,
    });

    await popup.getByRole('tab', { name: 'Edit' }).click();
    // Hard-pin the new label. If a future change breaks this regex it
    // will be a clearer signal than seeing "Re-open in Obsidian" pass
    // because the test was matched against a stale i18n key.
    await expect(
      popup.getByRole('button', { name: /Re-save & open in Obsidian/i }),
    ).toBeVisible({ timeout: 5_000 });
    await expect(
      popup.getByRole('button', { name: /^Re-open in Obsidian$/i }),
    ).toHaveCount(0);
  });
});
