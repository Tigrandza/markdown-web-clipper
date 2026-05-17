// e2e/sealed-network-smoke.spec.ts
//
// Smoke test proving the popup mounts cleanly with all outbound
// network blocked. Catches the "secret CDN fetch" / "telemetry leak" /
// "remote font load" classes of regression.
//
// Tag: @seal — opt in via `pnpm e2e --grep @seal` (or run directly).
// Default suite skips it because some specs deliberately need API
// access via the mocking fixtures.

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';
import { installGitHubRoutes } from './fixtures/network-routes';
import { installSealedNetwork } from './fixtures/sealed-network';

test.describe('Clipper e2e — sealed-network smoke [@seal]', () => {
  test('[@seal] popup mount makes ZERO non-allowlisted outbound requests', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    // Allow GitHub API in case the popup's mount-effect probes it (none
    // expected, but harmless if any silent retry exists).
    await installGitHubRoutes(context);
    const sealed = await installSealedNetwork(context);

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup
      .getByRole('button', { name: 'Download as .md' })
      .waitFor({ state: 'visible' });
    // Settle: give any deferred mount-effect side effects a chance to fire.
    await popup.waitForTimeout(500);

    expect(
      sealed.aborted,
      `Sealed-network leak — non-allowlisted outbound requests on popup mount:\n${sealed.aborted.join('\n')}`,
    ).toEqual([]);
  });
});
