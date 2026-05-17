// e2e/popup-cloud-sync-alert.spec.ts
//
// UAT scenario #7 — D-12: cloud-sync detection inline alert.
//
// Acceptance per UI-SPEC §Inline Cloud-Sync Warning + CloudSyncAlert.tsx:
//   - User clicks Vault destination → showDirectoryPicker resolves with a
//     handle whose `name` matches detectCloudSync (iCloud Drive / OneDrive /
//     Dropbox / Google Drive / GoogleDrive-* variants).
//   - The popup renders the destructive Alert: "This folder is in {service}."
//     with two buttons: "Pick different folder" and "Use it anyway".
//   - The Frontmatter section is HIDDEN while the alert is shown (mutually
//     exclusive per D-12).
//   - Clicking "Use it anyway" persists the per-handle ack flag in IDB and
//     dismisses the alert.
//   - Re-opening the popup against the SAME vault row should NOT re-show the
//     alert (the ack flag is read on mount-time vault hydration; popup only
//     fires the alert on FRESH picks via persistPickedVault).
//
// We use the OPFS-backed mock from mock-fsa.ts: showDirectoryPicker resolves
// with a real FileSystemDirectoryHandle whose `name` getter (via Proxy)
// returns "iCloud Drive" so detectCloudSync matches. The handle survives IDB
// structured-clone with methods intact, so the popup's persistPickedVault →
// upsertVault → mount-time getActiveVault chain works end-to-end.

import { test, expect } from './fixtures/extension';
import { installFsaStubs, setFsaMock } from './fixtures/mock-fsa';

test.describe('Clipper e2e — cloud-sync inline alert (D-12)', () => {
  test('picking an iCloud Drive folder shows the cloud-sync alert; "Use it anyway" persists the ack', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);

    // Configure the mock to return a handle whose `name` triggers
    // detectCloudSync's `iCloud Drive` branch. pickerCreatesObsidianMarker
    // so the post-cloud-sync probe succeeds and FrontmatterSection cascades
    // back into zone 3 — without it, ObsidianBridgeAlert would halt the
    // cascade and the test's "Frontmatter visible" assertion would fail.
    await setFsaMock(popup, {
      pickerHandleName: 'iCloud Drive',
      pickerCreatesObsidianMarker: true,
    });

    // Frontmatter section is visible by default (collapsed but present).
    await expect(popup.getByText(/Frontmatter \(YAML/)).toBeVisible();

    // Click the unconfigured Vault button — popup-proactive flow runs:
    //   - getActiveVault() returns undefined (fresh user-data-dir)
    //   - showDirectoryPicker() returns the iCloud-named OPFS handle
    //   - persistPickedVault detects iCloud → setCloudSyncWarning(...) → halt
    await popup.getByRole('button', { name: 'Choose vault folder' }).click();

    // The destructive alert renders with the exact UI-SPEC copy.
    await expect(
      popup.getByText('This folder is in iCloud Drive.'),
    ).toBeVisible();
    await expect(
      popup.getByText('Sync conflicts can corrupt notes mid-write.'),
    ).toBeVisible();
    await expect(
      popup.getByRole('button', { name: 'Pick different folder' }),
    ).toBeVisible();
    await expect(
      popup.getByRole('button', { name: 'Use it anyway' }),
    ).toBeVisible();

    // D-12 mutual exclusion: while the alert is shown, the Frontmatter trigger
    // is hidden (the parent ClipTab swaps between FrontmatterSection and
    // CloudSyncAlert in the same zone). Use toHaveCount(0) so a deferred
    // mount doesn't flake — both are conditional renders.
    await expect(popup.getByText(/Frontmatter \(YAML/)).toHaveCount(0);

    // Click "Use it anyway" — alert dismisses, Frontmatter section returns.
    await popup.getByRole('button', { name: 'Use it anyway' }).click();
    await expect(
      popup.getByText('This folder is in iCloud Drive.'),
    ).not.toBeVisible();
    await expect(popup.getByText(/Frontmatter \(YAML/)).toBeVisible();

    // Verify the IDB row's cloudSyncWarningAcknowledged flag persisted by
    // re-opening the popup in a NEW page. Mount-time hydration calls
    // getActiveVault() and reads the existing row; if the ack persisted, the
    // alert should NOT re-fire on re-open.
    await popup.close();
    const popup2 = await context.newPage();
    await popup2.goto(`chrome-extension://${extensionId}/popup.html`);

    // Vault is now configured (PathChip visible) and the alert does NOT
    // appear without a fresh pick.
    await expect(
      popup2.getByText('This folder is in iCloud Drive.'),
    ).toHaveCount(0);
    await expect(popup2.getByText(/Frontmatter \(YAML/)).toBeVisible();
    // PathChip renders with the vault name.
    await expect(
      popup2.getByRole('button', { name: /Vault: iCloud Drive/ }),
    ).toBeVisible();
  });

  test('OneDrive variant ("OneDrive - Acme Corp") also triggers the alert', async ({
    context,
    extensionId,
  }) => {
    // Regression net for the OneDrive work/personal pattern in
    // src/lib/vault/cloudSync.ts: `^OneDrive(\s|-)/i`.
    await installFsaStubs(context);

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await setFsaMock(popup, { pickerHandleName: 'OneDrive - Acme Corp' });

    await popup.getByRole('button', { name: 'Choose vault folder' }).click();

    // CloudSyncService normalizes to the canonical 'OneDrive' regardless of
    // the work/personal suffix (cloudSync.ts return value).
    await expect(popup.getByText('This folder is in OneDrive.')).toBeVisible();
  });
});
