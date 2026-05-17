// e2e/popup-chrome-downgrade.spec.ts
//
// UAT scenario #5 — D-04 / Reframing 2: graceful FSA-feature-check degradation.
//
// Acceptance per UI-SPEC §Destination row + featureCheck.ts:
//   - When `'requestPermission' in FileSystemHandle.prototype` is FALSE
//     (the gate predicate, mimicking Chrome <122), the Vault icon must be
//     OMITTED entirely from the destination row.
//   - The other three destinations (Download / Copy / Obsidian) still render.
//
// We cannot run a real Chrome <122 in CI; we simulate the downgrade by
// deleting the prototype method via `context.addInitScript` BEFORE the popup
// loads. This is the same shape as the user-facing manual UAT step:
// "stub `FileSystemHandle.prototype.requestPermission` to undefined in
// dev tools".
//
// TMPL-02 (7-key Article frontmatter pre-fill) is exercised in
// popup-yaml-validation.spec.ts (the textarea pre-fills with the 7 default
// keys; we verify by inspecting `inputValue()` includes title/source/etc).
// We add a sub-assertion here too as a regression net.

import { test, expect } from './fixtures/extension';

test.describe('Clipper e2e — Chrome <122 graceful degrade (D-04 / Reframing 2)', () => {
  test('Vault destination button is omitted when FSA persistent-permission API is missing; other 3 buttons render', async ({
    context,
    extensionId,
  }) => {
    // Strip the Chrome 86+ persistent-permissions surface BEFORE any popup
    // page loads. We delete from the prototype so featureCheck.ts's
    // `'requestPermission' in FileSystemHandle.prototype` returns false, which
    // is the exact predicate documented in featureCheck.ts.
    await context.addInitScript(() => {
      if (typeof FileSystemHandle !== 'undefined') {
        try {
          // @ts-expect-error — purposely clobbering a built-in to simulate downgrade
          delete FileSystemHandle.prototype.requestPermission;
        } catch {
          /* noop on engines that don't allow delete on host objects */
        }
      }
    });

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);

    // Assert the three always-on destinations render…
    await expect(
      popup.getByRole('button', { name: 'Download as .md' }),
    ).toBeVisible();
    await expect(
      popup.getByRole('button', { name: 'Copy to clipboard' }),
    ).toBeVisible();
    await expect(
      popup.getByRole('button', { name: 'Open in Obsidian' }),
    ).toBeVisible();

    // …and that NEITHER vault aria-label is present (configured-state would
    // be 'Save to vault'; unconfigured is 'Choose vault folder'). Since the
    // entire button is gated on isFsaPersistentSupported(), neither should
    // exist when the prototype check fails.
    await expect(
      popup.getByRole('button', { name: 'Save to vault' }),
    ).toHaveCount(0);
    await expect(
      popup.getByRole('button', { name: 'Choose vault folder' }),
    ).toHaveCount(0);
  });

  test('TMPL-02: 7-key Article default frontmatter pre-fills the YAML editor on popup mount', async ({
    context,
    extensionId,
  }) => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);

    await popup.getByText(/Frontmatter \(YAML/).click();
    const textarea = popup.getByRole('textbox', { name: 'YAML frontmatter editor' });
    await expect(textarea).toBeVisible();

    const yaml = await textarea.inputValue();

    // The 7 Article defaults from src/lib/yaml/defaults.ts (D-16 mapping):
    //   title, source, author, published, created, description, tags
    // All seven keys must appear at the head of the YAML. created is the
    // current date; tags defaults to [clippings].
    // Note: NEEDS_QUOTE_RE in src/lib/yaml/escape.ts forces leading-digit
    // strings (and hyphen-containing strings) to be double-quoted, so
    // `created` renders as `created: "2026-05-04"`. Empty defaults render as
    // single-quoted empty `''` per D-16.
    expect(yaml).toMatch(/^---/);
    expect(yaml).toMatch(/title:/);
    expect(yaml).toMatch(/source:/);
    expect(yaml).toMatch(/author:/);
    expect(yaml).toMatch(/published:/);
    expect(yaml).toMatch(/created:\s+"\d{4}-\d{2}-\d{2}"/);
    expect(yaml).toMatch(/description:/);
    expect(yaml).toMatch(/tags:\s*\[\s*clippings\s*\]/);
    expect(yaml).toMatch(/---\s*$/);
  });
});
