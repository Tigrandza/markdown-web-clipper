// e2e/permission-warnings.spec.ts
//
// quick-260604-hyh — CWS F1 acceptance gate.
//
// F1 was the "Read and change all your data on all websites" install warning
// produced by the static <all_urls> content-script registration. After moving
// the CS to registration:'runtime' (no `matches`), the built manifest declares
// content_scripts:[] and NO host_permissions, so Chrome no longer emits the
// broad-host warning. This spec locks that in:
//
//   1. chrome.management.getPermissionWarningsByManifest(<built manifest>)
//      does NOT include the broad-host string. (getPermissionWarningsByManifest
//      does NOT require the `management` permission — it's exempt like getSelf
//      — so calling it does not perturb the warnings being measured.)
//      The EXACT string Chrome emits for the broad content-script/host access
//      is "Read and change all your data on all websites".
//   2. Structural activeTab-only assertions on the built manifest:
//      content_scripts is [], host_permissions is empty/absent, and <all_urls>
//      is not an install-time permission.
//
// This spec is INJECTION-INDEPENDENT (it only reads the manifest + calls a
// gesture-free management API), so it is unaffected by the harness's inability
// to grant activeTab/host access for chrome.scripting.executeScript.

import { test, expect } from './fixtures/extension';

const BROAD_HOST_WARNING = 'Read and change all your data on all websites';

test.describe('Clipper e2e — CWS F1 permission-warnings acceptance gate', () => {
  test('[@smoke] built manifest does NOT trigger the broad-host install warning', async ({
    context,
  }) => {
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker');
    }

    // 1. Permission warnings for the live built manifest.
    const warnings: string[] = await serviceWorker.evaluate(async () => {
      const manifestJson = JSON.stringify(chrome.runtime.getManifest());
      return await chrome.management.getPermissionWarningsByManifest(manifestJson);
    });

    // Negative assertion is the robust core: exact full-set equality is brittle
    // across Chrome versions, but the broad-host string is the F1 blocker.
    expect(warnings).not.toContain(BROAD_HOST_WARNING);

    // 2. Structural activeTab-only guarantees on the built manifest.
    const manifest = await serviceWorker.evaluate(() => chrome.runtime.getManifest());
    expect(manifest.content_scripts ?? []).toEqual([]);
    expect(manifest.host_permissions ?? []).toEqual([]);
    expect(manifest.permissions ?? []).not.toContain('<all_urls>');
  });
});
