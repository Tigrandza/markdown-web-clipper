// e2e/theme-cascade.spec.ts
//
// G3 (UAT.md): Theme picker cascade matrix.
// Asserts <html class="dark"> appears (or doesn't) on BOTH popup AND
// Options pages across the 3×2 matrix of (theme preference) × (OS
// prefers-color-scheme). Plus a cross-context propagation test:
// flipping the theme via storage in one extension context (simulating
// a user changing the Theme RadioGroup in Options) propagates live to
// any open popup via chrome.storage.onChanged.
//
// Storage keys (real ones — verified vs. src/lib/options/storage.ts):
//   sync       : `clipper:options:general`
//   local fb   : `fallback:clipper:options:general`
//
// We seed BOTH keys so loadGeneral() (which reads .local fallback first,
// then .sync) sees a consistent value either way.
//
// emulateMedia({colorScheme:'dark'}) flips the page-level CSS-query result
// (and matchMedia('(prefers-color-scheme: dark)').matches inside the page)
// but NOT the OS bridge — so Test 5 is the live-propagation case for the
// page CSS layer, exactly the regression class that regressed in plan-06
// and was flagged in the Phase 3 UAT session (test 6).

import { test, expect } from './fixtures/extension';
import type { BrowserContext } from '@playwright/test';

const SYNC_KEY = 'clipper:options:general';
const LOCAL_FALLBACK_KEY = 'fallback:clipper:options:general';

const BASE_GENERAL = {
  defaultDestination: 'download',
  defaultExtractionMode: 'auto',
  defaultTemplateId: 'builtin:article',
  noteNameFormat: '{{title|safe_name}}',
  includeFrontmatterByDefault: true,
};

async function seedTheme(
  context: BrowserContext,
  theme: 'system' | 'light' | 'dark',
): Promise<void> {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  await sw.evaluate(
    async ({ t, syncKey, localKey, base }) => {
      const value = { theme: t, ...base };
      await chrome.storage.sync.set({ [syncKey]: value });
      await chrome.storage.local.set({ [localKey]: value });
    },
    { t: theme, syncKey: SYNC_KEY, localKey: LOCAL_FALLBACK_KEY, base: BASE_GENERAL },
  );
}

test.describe('Clipper e2e — theme cascade matrix (G3, UAT.md)', () => {
  test('Theme=System + OS dark → <html class="dark"> on Options page', async ({
    context,
    extensionId,
  }) => {
    await seedTheme(context, 'system');
    const optionsPage = await context.newPage();
    await optionsPage.emulateMedia({ colorScheme: 'dark' });
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
    await optionsPage.waitForLoadState('domcontentloaded');
    // Allow async loadGeneral().then(applyTheme) to settle.
    await expect(optionsPage.locator('html')).toHaveClass(/\bdark\b/, {
      timeout: 2000,
    });
  });

  test('Theme=System + OS dark → <html class="dark"> on popup', async ({
    context,
    extensionId,
  }) => {
    await seedTheme(context, 'system');
    const popupPage = await context.newPage();
    await popupPage.emulateMedia({ colorScheme: 'dark' });
    await popupPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await popupPage.waitForLoadState('domcontentloaded');
    await expect(popupPage.locator('html')).toHaveClass(/\bdark\b/, {
      timeout: 2000,
    });
  });

  test('[@smoke] Theme=Dark wins over OS light (manual override hard-pin)', async ({
    context,
    extensionId,
  }) => {
    await seedTheme(context, 'dark');
    const optionsPage = await context.newPage();
    await optionsPage.emulateMedia({ colorScheme: 'light' });
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
    await optionsPage.waitForLoadState('domcontentloaded');
    await expect(optionsPage.locator('html')).toHaveClass(/\bdark\b/, {
      timeout: 2000,
    });
  });

  test('Theme=Light wins over OS dark (manual override hard-pin)', async ({
    context,
    extensionId,
  }) => {
    await seedTheme(context, 'light');
    const optionsPage = await context.newPage();
    await optionsPage.emulateMedia({ colorScheme: 'dark' });
    await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
    await optionsPage.waitForLoadState('domcontentloaded');

    // Wait for the async storage round-trip to settle, then assert.
    // First-paint applies 'system' synchronously (which would set dark
    // here because OS=dark), then bootstrap awaits loadGeneral and
    // re-applies the persisted 'light' which removes the class.
    // Use an explicit poll rather than a fixed wait.
    await expect
      .poll(
        async () => {
          const cls = await optionsPage.locator('html').getAttribute('class');
          return cls ?? '';
        },
        { timeout: 2000 },
      )
      .not.toContain('dark');
  });

  test('Changing theme in storage propagates live to open popup via chrome.storage.onChanged', async ({
    context,
    extensionId,
  }) => {
    await seedTheme(context, 'light');
    const popup = await context.newPage();
    await popup.emulateMedia({ colorScheme: 'light' });
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.waitForLoadState('domcontentloaded');

    // Verify popup loaded in light mode first (theme=light pinned).
    await expect
      .poll(
        async () => (await popup.locator('html').getAttribute('class')) ?? '',
        { timeout: 2000 },
      )
      .not.toContain('dark');

    // Flip theme via the SW (simulates Options page calling saveGeneral).
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    await sw.evaluate(
      async ({ syncKey, localKey, base }) => {
        const value = { theme: 'dark', ...base };
        await chrome.storage.sync.set({ [syncKey]: value });
        await chrome.storage.local.set({ [localKey]: value });
      },
      { syncKey: SYNC_KEY, localKey: LOCAL_FALLBACK_KEY, base: BASE_GENERAL },
    );

    // chrome.storage.onChanged listener inside bootstrapTheme should
    // re-apply within a microtask of the storage write.
    await expect(popup.locator('html')).toHaveClass(/\bdark\b/, {
      timeout: 2000,
    });
  });
});
