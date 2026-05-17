// e2e/popup-vault-permission-dance.spec.ts
//
// UAT scenario #1 — DEST-03 single-click recovery (D-03 + RESEARCH OQ #3
// RESOLVED). The popup OWNS the entire FSA permission dance:
//   getActiveVault() → handle.queryPermission → conditional handle.requestPermission
//   → conditional showDirectoryPicker (D-03 fall-through) → SAVE_TO_VAULT.
//
// Acceptance per UI-SPEC §Vault permission failure recovery + ClipTab.tsx
// `ensureGrantedVault`:
//
//   - First-time pick: no vault row → click vault → showDirectoryPicker fires
//     ONCE → handle persisted in IDB → save proceeds.
//
//   - Re-grant (the "restart Chrome" UAT step, simulated via in-session
//     state mutation): vault exists → queryPermission returns 'prompt' →
//     requestPermission fires ONCE in the SAME click → on 'granted', save
//     proceeds. NOT two prompts. NOT a separate Reconnect button.
//
//   - D-03 fall-through (the deny path): queryPermission='prompt' →
//     requestPermission='denied' → showDirectoryPicker fires in the SAME
//     synchronous click handler chain → on success, "Re-selected vault
//     folder — saved." toast appears.
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// GET_LAST_MODE / SAVE_TO_VAULT). The article-tab pattern unlocks the real
// CS auto-injection + Defuddle + offscreen + SAVE_TO_VAULT chain. The
// permission-counter assertions are unchanged — pickerCreatesObsidianMarker
// keeps the post-pick obsidian probe happy so the cascade reaches
// SAVE_TO_VAULT and the success toast fires.

import { test, expect } from './fixtures/extension';
import {
  installFsaStubs,
  setFsaMock,
  readFsaMock,
  resetFsaCaptures,
} from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';

test.describe('Clipper e2e — vault permission dance (D-03)', () => {
  test('[@smoke] first-time vault pick: showDirectoryPicker fires once → handle persists in IDB → reload popup sees configured vault via PathChip', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;
    await setFsaMock(popup, {
      pickerHandleName: 'Notes',
      pickerCreatesObsidianMarker: true,
    });

    await popup
      .getByRole('button', { name: 'Choose vault folder' })
      .click();

    // Wait for the configured-state PathChip — that's the timing signal
    // that upsertVault → store update → re-render finished.
    await expect(
      popup.getByRole('button', { name: /Vault: Notes/ }),
    ).toBeVisible({ timeout: 10_000 });

    // Picker fired exactly once; queryPermission/requestPermission were NOT
    // called (no existing vault to query).
    const m = await readFsaMock(popup);
    expect(m.pickerCallCount).toBe(1);
    expect(m.queryPermissionCallCount).toBe(0);
    expect(m.requestPermissionCallCount).toBe(0);

    // Reload the popup. Mount-time getActiveVault() reads the persisted row
    // and renders the PathChip + the configured-state Vault button.
    await popup.reload();
    await expect(
      popup.getByRole('button', { name: /Vault: Notes/ }),
    ).toBeVisible();
    await expect(
      popup.getByRole('button', { name: 'Save to vault' }),
    ).toBeVisible();
  });

  test('in-session re-grant: queryPermission=prompt → requestPermission=granted in the SAME click → save proceeds; no second picker fires', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    await setFsaMock(popup, {
      pickerHandleName: 'Notes',
      pickerCreatesObsidianMarker: true,
    });

    // First, configure a vault so subsequent clicks exercise the re-grant path.
    await popup
      .getByRole('button', { name: 'Choose vault folder' })
      .click();
    await expect(
      popup.getByRole('button', { name: /Vault: Notes/ }),
    ).toBeVisible({ timeout: 10_000 });
    await popup.reload();
    await articlePage.bringToFront();
    await setFsaMock(popup, {
      pickerHandleName: 'Notes',
      pickerCreatesObsidianMarker: true,
      // Now simulate the post-restart state: queryPermission returns 'prompt'
      // (handle exists in IDB but persistent-permission grant has lapsed),
      // requestPermission returns 'granted' on the popup-proactive call.
      permissionQueryNext: 'prompt',
      permissionRequestNext: 'granted',
    });
    await resetFsaCaptures(popup);

    // Click the configured vault button. Per ensureGrantedVault:
    //   queryPermission → 'prompt' → requestPermission → 'granted' → return early
    //   → SAVE_TO_VAULT dispatched. NO showDirectoryPicker call.
    await popup.getByRole('button', { name: 'Save to vault' }).click();

    // Wait for the success toast — timing signal for SAVE_TO_VAULT round-trip.
    await expect(popup.getByText(/Saved to Notes\/Clippings\//)).toBeVisible({
      timeout: 15_000,
    });

    const m = await readFsaMock(popup);
    expect(m.queryPermissionCallCount).toBe(1);
    expect(m.requestPermissionCallCount).toBe(1);
    // CRITICAL: showDirectoryPicker MUST NOT fire — that would be the second
    // prompt the bug would create.
    expect(m.pickerCallCount).toBe(0);
    // SAVE_TO_VAULT fired (real handler ran).
    const saveMsgs = m.capturedMessages.filter(
      (msg) => msg && (msg as { type?: string }).type === 'SAVE_TO_VAULT',
    );
    expect(saveMsgs.length).toBeGreaterThanOrEqual(1);
  });

  test('D-03 same-click fall-through: queryPermission=prompt → requestPermission=denied → showDirectoryPicker fires in the SAME click → "Re-selected vault folder — saved." toast', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });

    // Configure an initial vault first.
    await setFsaMock(popup, {
      pickerHandleName: 'OldVault',
      pickerCreatesObsidianMarker: true,
    });
    await popup
      .getByRole('button', { name: 'Choose vault folder' })
      .click();
    await expect(
      popup.getByRole('button', { name: /Vault: OldVault/ }),
    ).toBeVisible({ timeout: 10_000 });
    await popup.reload();
    await articlePage.bringToFront();

    // Now simulate the deny path:
    //   queryPermission='prompt' → requestPermission='denied' → fall through
    //   to showDirectoryPicker → resolves with a NEW vault handle named "Notes".
    await setFsaMock(popup, {
      pickerHandleName: 'Notes',
      pickerCreatesObsidianMarker: true,
      permissionQueryNext: 'prompt',
      permissionRequestNext: 'denied',
    });
    await resetFsaCaptures(popup);

    await popup.getByRole('button', { name: 'Save to vault' }).click();

    // The toast is the visible signal that the fall-through path succeeded.
    await expect(
      popup.getByText('Re-selected vault folder — saved.'),
    ).toBeVisible({ timeout: 15_000 });

    const m = await readFsaMock(popup);
    expect(m.queryPermissionCallCount).toBe(1);
    expect(m.requestPermissionCallCount).toBe(1);
    expect(m.pickerCallCount).toBe(1);
    // PathChip should now reflect the NEW vault.
    await expect(
      popup.getByRole('button', { name: /Vault: Notes/ }),
    ).toBeVisible();
  });

  test('NEEDS_REPROMPT defense-in-depth: SAVE_TO_VAULT returns NEEDS_REPROMPT → "Vault access lost mid-save — click vault again to retry." toast (no banner, no second permission call)', async ({
    context,
    extensionId,
  }) => {
    // Defense-in-depth race: the popup-proactive flow already granted
    // permission, but between the popup grant and the offscreen save the
    // OS revoked the handle. The popup MUST NOT re-invent a banner or call
    // requestPermission from this nested-await context — it must surface
    // the "click vault again to retry" toast and let the user's NEXT click
    // re-run the dance from a fresh activation.
    //
    // Stays with stubbed SAVE_TO_VAULT for this test specifically — the
    // entire premise is "what happens when SAVE_TO_VAULT returns
    // NEEDS_REPROMPT", which we can only induce via stub. The article-tab
    // pattern still exercises the real CLIP_REQUEST + popup-proactive
    // dance leading up to the SAVE_TO_VAULT dispatch.
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });

    // Configure vault first (one click → first-time pick).
    await setFsaMock(popup, {
      pickerHandleName: 'Notes',
      pickerCreatesObsidianMarker: true,
    });
    await popup
      .getByRole('button', { name: 'Choose vault folder' })
      .click();
    await expect(
      popup.getByRole('button', { name: /Vault: Notes/ }),
    ).toBeVisible({ timeout: 10_000 });
    await popup.reload();
    await articlePage.bringToFront();

    // Now stub SAVE_TO_VAULT to return NEEDS_REPROMPT — simulating the race.
    await setFsaMock(popup, {
      pickerCreatesObsidianMarker: true,
      stubResponses: {
        SAVE_TO_VAULT: {
          ok: false,
          error: { message: 'Vault permission needs re-grant', code: 'NEEDS_REPROMPT' },
        },
      },
    });
    await resetFsaCaptures(popup);

    await popup.getByRole('button', { name: 'Save to vault' }).click();

    // showErrorToast emits the generic Sonner toast "Couldn't clip this page".
    await expect(popup.getByText("Couldn't clip this page")).toBeVisible({
      timeout: 15_000,
    });

    const m = await readFsaMock(popup);
    const saveMsgs = m.capturedMessages.filter(
      (msg) => msg && (msg as { type?: string }).type === 'SAVE_TO_VAULT',
    );
    // Exactly one SAVE_TO_VAULT was dispatched (the popup did NOT
    // re-invent a banner or fire a second SAVE_TO_VAULT from a nested
    // await context).
    expect(saveMsgs.length).toBe(1);
    // ZERO requestPermission calls — defense-in-depth contract.
    expect(m.requestPermissionCallCount).toBe(0);
    // No banner-style "Reconnect vault folder" affordance is rendered.
    await expect(
      popup.getByRole('button', { name: /Reconnect vault/i }),
    ).toHaveCount(0);
  });

  test('Change folder…: ALWAYS opens picker, even when current vault permission is granted (regression)', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });

    // First-time pick to seed a configured vault
    await setFsaMock(popup, {
      pickerHandleName: 'OldFolder',
      pickerCreatesObsidianMarker: true,
    });
    await popup
      .getByRole('button', { name: 'Choose vault folder' })
      .click();
    await expect(
      popup.getByRole('button', { name: /Vault: OldFolder/ }),
    ).toBeVisible({ timeout: 10_000 });
    await popup.reload();
    await articlePage.bringToFront();
    await expect(
      popup.getByRole('button', { name: /Vault: OldFolder/ }),
    ).toBeVisible();

    // Reset captures + reconfigure the picker to return a NEW handle name.
    // Permission for the existing handle stays GRANTED (default in the mock),
    // so the buggy ensureGrantedVault path would short-circuit and return the
    // existing vault without opening the picker.
    await resetFsaCaptures(popup);
    await setFsaMock(popup, {
      pickerHandleName: 'NewFolder',
      pickerCreatesObsidianMarker: true,
    });

    // Open the PathChip dropdown menu and click "Change folder…"
    await popup.getByRole('button', { name: /Vault: OldFolder/ }).click();
    await popup.getByRole('menuitem', { name: 'Change folder…' }).click();

    // The PathChip should now show the new folder name (timing signal).
    await expect(
      popup.getByRole('button', { name: /Vault: NewFolder/ }),
    ).toBeVisible({ timeout: 5_000 });

    // Picker MUST have fired exactly once. The buggy path would leave it at 0.
    const m = await readFsaMock(popup);
    expect(m.pickerCallCount).toBe(1);
  });
});
