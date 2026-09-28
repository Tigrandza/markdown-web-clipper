// e2e/vault-rescue-degraded-clip.spec.ts
//
// quick-260906-gej — the popup half of the rescue, in a real Chromium popup.
//
// WHY THIS EXISTS
//   The unit tests (useVaultRescue.test.tsx) render the hook in happy-dom with
//   a stubbed `ensureGrantedVault`. What they cannot show is that the row is
//   actually WIRED into ClipTab, mounts from a real `chrome.storage.session`
//   key written by the service worker's degrade path, and dispatches through
//   the real popup's grant chain. That is the part the owner would otherwise
//   only find out about in live UAT.
//
//   The one thing genuinely NOT automatable here is FORCING the degrade —
//   that needs the FSA grant revoked in chrome://settings/content/filesystem,
//   which Playwright cannot drive. So the spec seeds the key the degrade
//   writes (the exact shape from src/lib/vault/pendingRescue.ts) and verifies
//   everything downstream of it.
//
// Fixture notes (CLAUDE.md §Conventions §Testing):
//   - `installFsaStubs` gives a real OPFS-backed handle from the picker, so
//     `persistPickedVault` can structured-clone it into IDB.
//   - `pickerCreatesObsidianMarker: true` — a FRESH test profile has no vault
//     row, so `ensureGrantedVault` takes the first-time-pick branch, and
//     `runPostPickChecks` halts the save when the picked folder has no
//     `.obsidian/`. That is the ObsidianBridgeAlert doing its job, not a
//     rescue defect; the marker makes the probe pass so the click reaches the
//     write. A returning user (the real scenario) has a vault row already and
//     never touches this branch.
//   - `SAVE_TO_VAULT` is stubbed so the assertion is on the MESSAGE the popup
//     sends (the boundary that matters), not on offscreen disk I/O.
//   - the session key is seeded then `popup.reload()`ed, because the hook
//     reads it on mount.
//   - the row carries no `data-testid` (the bundle is within a few hundred
//     bytes of a hard cap), so the button's accessible name is the handle.

import { test, expect } from './fixtures/extension';
import { installFsaStubs, readFsaMock, setFsaMock } from './fixtures/mock-fsa';

/** The key + payload `stashPendingVaultRescue` writes at the degrade site. */
const RESCUE_KEY = 'clipper:vault:pendingRescue';
const STASHED = {
  markdown:
    '---\ntitle: "Simple moving average function"\ntags: ["ai-chat"]\n---\n\n## Claude\n\nthe whole conversation',
  title: 'Simple moving average function',
};

/** Stubs the popup needs so mounting does not depend on a real content script. */
const MOUNT_STUBS = {
  CLIP_TAB: {
    ok: true,
    html: '<p>x</p>',
    url: 'https://chatgpt.com/c/abc',
    title: 'Simple moving average function',
    mode: 'auto',
  },
  GET_LAST_MODE: { ok: true, mode: 'auto' },
  GET_TEMPLATE_LIST: { ok: true, templates: [] },
  APPLY_TEMPLATE: { ok: true, templateId: 'builtin:ai-chat' },
};

/** The rescue control, by its accessible name. */
function rescueButton(page: import('@playwright/test').Page) {
  return page.getByRole('button', { name: /Put it in your vault/i });
}

test.describe('Clipper e2e — quick-260906-gej rescue of a degraded clip', () => {
  test('no pending rescue → the popup offers nothing', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html?e2e=1`);
    await setFsaMock(popup, { stubResponses: { ...MOUNT_STUBS } });
    await popup.waitForTimeout(400);

    await expect(rescueButton(popup)).toHaveCount(0);
  });

  test('a stashed clip is offered by name, and one click writes THAT markdown', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html?e2e=1`);

    await popup.evaluate(async (payload) => {
      await chrome.storage.session.set({
        'clipper:vault:pendingRescue': payload,
      });
    }, STASHED);
    await popup.reload();
    await setFsaMock(popup, {
      pickerCreatesObsidianMarker: true,
      stubResponses: {
        ...MOUNT_STUBS,
        SAVE_TO_VAULT: {
          ok: true,
          savedAs: 'Clippings/Simple moving average function.md',
          attachmentsRel: '',
          imagesWritten: 0,
        },
      },
    });
    await popup.waitForTimeout(500);

    await expect(rescueButton(popup)).toHaveCount(1);
    // The user has to be able to tell WHICH clip this is about.
    await expect(popup.getByText(STASHED.title, { exact: false })).toBeVisible();

    await rescueButton(popup).click();
    // The first press has to walk the whole grant chain — showDirectoryPicker
    // (there is no vault row yet in a fresh profile), the OPFS handle, the IDB
    // persist and the post-pick probes — before SAVE_TO_VAULT is dispatched.
    await expect
      .poll(
        async () =>
          (
            (await readFsaMock(popup)).capturedMessages as Array<
              Record<string, unknown>
            >
          ).filter((m) => m?.type === 'SAVE_TO_VAULT').length,
        { timeout: 8000 },
      )
      .toBe(1);

    const mock = await readFsaMock(popup);
    const save = (mock.capturedMessages as Array<Record<string, unknown>>).find(
      (m) => m?.type === 'SAVE_TO_VAULT',
    );
    // THE POINT: it writes the stashed bytes. Not a fresh clip of the current
    // tab — that is the re-run which produced a second downloaded file during
    // live UAT on 2026-09-06.
    expect(save).toBeTruthy();
    expect(save!.markdown).toBe(STASHED.markdown);
    expect(save!.title).toBe(STASHED.title);
    // No re-capture, no re-process, no finalize.
    for (const type of ['GUIDED_CLIP_FINALIZE', 'PROCESS_HTML']) {
      expect(
        (mock.capturedMessages as Array<Record<string, unknown>>).filter(
          (m) => m?.type === type,
        ),
      ).toHaveLength(0);
    }

    // Success retires the offer, and the key with it.
    await expect(rescueButton(popup)).toHaveCount(0);
    const left = await popup.evaluate(
      async (k) => (await chrome.storage.session.get(k))[k],
      RESCUE_KEY,
    );
    expect(left).toBeUndefined();
  });

  test('a failed write KEEPS the offer — the Downloads copy is still the fallback', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html?e2e=1`);

    await popup.evaluate(async (payload) => {
      await chrome.storage.session.set({
        'clipper:vault:pendingRescue': payload,
      });
    }, STASHED);
    await popup.reload();
    await setFsaMock(popup, {
      pickerCreatesObsidianMarker: true,
      stubResponses: {
        ...MOUNT_STUBS,
        SAVE_TO_VAULT: {
          ok: false,
          error: { message: 'No space left on device' },
        },
      },
    });
    await popup.waitForTimeout(500);

    await rescueButton(popup).click();
    // Wait for the write to actually be attempted before asserting the offer
    // survived it — otherwise this passes for the wrong reason (nothing ran).
    await expect
      .poll(
        async () =>
          (
            (await readFsaMock(popup)).capturedMessages as Array<
              Record<string, unknown>
            >
          ).filter((m) => m?.type === 'SAVE_TO_VAULT').length,
        { timeout: 8000 },
      )
      .toBe(1);

    // The button is still there to press again once the disk is freed.
    await expect(rescueButton(popup)).toHaveCount(1);
    const left = await popup.evaluate(
      async (k) => (await chrome.storage.session.get(k))[k],
      RESCUE_KEY,
    );
    expect(left).toBeTruthy();
  });
});
