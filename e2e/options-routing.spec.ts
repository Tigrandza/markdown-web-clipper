// e2e/options-routing.spec.ts
//
// UI-02: hash-routing across the 8 Options sections + section editors.
//
// What this asserts:
//   - Each `#section` hash route renders the correct top-level h2.
//   - Subroutes (`#templates/<id>`, `#site-rules/<id>`) render the
//     respective editors with read-only banners on built-in records.
//   - Unknown hash → falls back to General (App.tsx parseHash line 47).

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';

test.describe('Clipper e2e — options page routing (UI-02)', () => {
  test('[@smoke] each section renders at its hash route', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const options = await context.newPage();

    const cases: Array<[string, string]> = [
      ['#general', 'General'],
      ['#templates', 'Templates'],
      ['#destinations', 'Destinations'],
      ['#site-rules', 'Site Rules'],
      ['#image-handling', 'Image Handling'],
      ['#shortcuts', 'Shortcuts'],
      ['#privacy', 'Privacy'],
      ['#advanced', 'Advanced'],
    ];

    for (const [hash, headingText] of cases) {
      await options.goto(
        `chrome-extension://${extensionId}/options.html${hash}`,
      );
      await options.waitForTimeout(150);
      await expect(
        options.getByRole('heading', { level: 2, name: headingText }).first(),
      ).toBeVisible();
    }
  });

  test('unknown hash falls back to General', async ({ context, extensionId }) => {
    await installFsaStubs(context);
    const options = await context.newPage();
    await options.goto(
      `chrome-extension://${extensionId}/options.html#nonsense`,
    );
    await options.waitForTimeout(150);
    await expect(
      options.getByRole('heading', { level: 2, name: 'General' }),
    ).toBeVisible();
  });

  test('built-in template subroute renders TemplateEditor with read-only banner', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const options = await context.newPage();
    await options.goto(
      `chrome-extension://${extensionId}/options.html#templates/builtin:article`,
    );
    await options.waitForTimeout(300);
    // Read-only banner copy (TemplateEditor component).
    await expect(
      options.getByText(/Built-in templates are read-only/i).first(),
    ).toBeVisible();
  });

  test('built-in site-rule subroute renders SiteRuleEditor with read-only banner', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const options = await context.newPage();
    // Pick any built-in rule id from src/lib/site-rules/builtin/index.ts —
    // chatgpt is the canonical example.
    await options.goto(
      `chrome-extension://${extensionId}/options.html#site-rules/builtin:chatgpt`,
    );
    await options.waitForTimeout(300);
    await expect(options.getByText(/Built-in rule — read-only/i)).toBeVisible();
  });

  test('sidebar nav click updates the hash and renders the next section', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html#general`);
    // Sidebar.tsx renders the labels as links/buttons. Click "Templates".
    await options.getByRole('link', { name: 'Templates' }).first().click();
    await options.waitForTimeout(150);
    expect(options.url()).toMatch(/#templates$/);
    await expect(
      options.getByRole('heading', { level: 2, name: 'Templates' }),
    ).toBeVisible();
  });
});
