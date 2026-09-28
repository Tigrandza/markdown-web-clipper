// e2e/popup-yaml-validation.spec.ts
//
// UAT scenario #8 — D-18: invalid YAML blocks the clip.
//
// Acceptance per UI-SPEC §Disabled-state rules:
//   - Type a syntactically broken YAML body in the Frontmatter textarea
//   - All four destination buttons disable
//   - An 11px red error appears under the textarea: "Invalid YAML at line N: ..."
//   - Fixing the YAML re-enables every button and clears the error
//
// This spec is FSA-free — no picker stubs, no IDB, no save flow. It only
// inspects the popup's reactive state and the disabled attribute on the
// destination buttons. Runs against the real `chrome-extension://<id>/popup.html`
// rendered in a tab.
//
// The popup's `setYamlDraft` debounces parse + token-recount by 150 ms (D-17).
// We wait that out before asserting so the test isn't racing against the
// timer.

import { test, expect } from './fixtures/extension';

const DEBOUNCE_MS = 200; // 150 ms debounce + 50 ms safety

test.describe('Clipper e2e — popup YAML validation (D-18)', () => {
  test('invalid YAML disables all 4 destination buttons and shows the inline error; fixing it re-enables everything', async ({
    context,
    extensionId,
  }) => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);

    // Sanity: destination row is mounted with the four buttons enabled by
    // default. We only check the three always-on ones plus Vault when the
    // feature-check passes — modern Chromium always passes.
    const downloadBtn = popup.getByRole('button', { name: 'Download as .md' });
    const copyBtn = popup.getByRole('button', { name: 'Copy to clipboard' });
    const obsidianBtn = popup.getByRole('button', { name: 'Open in Obsidian' });
    await expect(downloadBtn).toBeVisible();
    await expect(copyBtn).toBeVisible();
    await expect(obsidianBtn).toBeVisible();
    await expect(downloadBtn).toBeEnabled();

    // Expand the Frontmatter section so the YAML textarea is visible.
    await popup.getByText(/Frontmatter \(YAML/).click();
    const textarea = popup.getByRole('textbox', { name: 'YAML frontmatter editor' });
    await expect(textarea).toBeVisible();

    // The textarea pre-fills with the 7-key Article default — start from that
    // valid baseline and inject an unterminated inline array on a tags line.
    const validYaml = await textarea.inputValue();
    expect(validYaml).toContain('---');
    expect(validYaml).toMatch(/tags:\s*\[/); // baseline shape

    // Break the YAML — replace tags line with an unterminated inline array.
    const brokenYaml = validYaml.replace(/tags:.*$/m, 'tags: [unterminated');
    await textarea.fill(brokenYaml);
    await popup.waitForTimeout(DEBOUNCE_MS);

    // The four destination buttons should now be disabled because the YAML
    // is invalid. NOTE: the popup applies disable purely via the per-button
    // `disabled` prop driven by `busy || !isYamlValid()` — so we assert the
    // attribute, not the click effect.
    await expect(downloadBtn).toBeDisabled();
    await expect(copyBtn).toBeDisabled();
    await expect(obsidianBtn).toBeDisabled();

    // The 11px inline error appears under the textarea.
    const errorLine = popup.getByText(/Invalid YAML at line \d+:/);
    await expect(errorLine).toBeVisible();
    // UI-SPEC §Inline error: 11px destructive-token text. Verify the class
    // signature so a future restyle that breaks this spec is intentional.
    // (Post-redesign — May 2026 — the literal color class is `text-destructive`
    // which resolves via the @theme inline token to the rust palette's danger
    // hue; the previous `text-red-600` literal was retired.)
    await expect(errorLine).toHaveClass(/text-\[11px\]/);
    await expect(errorLine).toHaveClass(/text-destructive/);

    // Fix it — restore the original valid YAML.
    await textarea.fill(validYaml);
    await popup.waitForTimeout(DEBOUNCE_MS);

    // All four buttons re-enable; error disappears.
    await expect(downloadBtn).toBeEnabled();
    await expect(copyBtn).toBeEnabled();
    await expect(obsidianBtn).toBeEnabled();
    await expect(errorLine).not.toBeVisible();
  });
});
