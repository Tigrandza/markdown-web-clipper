// e2e/popup-edit-yaml-validation.spec.ts
//
// UI-01 + Phase 2 D-18: invalid YAML disables the Re-save button on the
// Edit tab.
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// GET_TEMPLATE_LIST / APPLY_TEMPLATE / DOWNLOAD_MARKDOWN).

import { test, expect } from './fixtures/extension';
import type { Page } from '@playwright/test';
import { installFsaStubs } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';

async function clipOnce(popup: Page) {
  await popup.getByRole('button', { name: 'Download as .md' }).click();
  await expect(popup.getByRole('tab', { name: 'Edit' })).toBeEnabled({
    timeout: 15_000,
  });
}

test.describe('Clipper e2e — Edit tab YAML validation (UI-01 + D-18)', () => {
  test('invalid YAML on Clip tab → Edit tab Re-save is disabled', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;
    await clipOnce(popup);

    // Stay on Clip tab (TooltipProvider is in scope here). Expand
    // Frontmatter so the YAML textarea is reachable.
    await popup
      .getByRole('button', { name: /Toggle frontmatter section/i })
      .first()
      .click();

    const yamlEditor = popup.getByRole('textbox', {
      name: 'YAML frontmatter editor',
    });
    await expect(yamlEditor).toBeVisible();

    // Invalid YAML — unbalanced quotes.
    await yamlEditor.fill('title: "unterminated');
    // Inline error renders on the Clip tab (timing signal).
    await expect(popup.getByText(/Invalid YAML at line/i)).toBeVisible({
      timeout: 5_000,
    });

    // Collapse Frontmatter so ImageModeControl unmounts (avoids the
    // TooltipProvider trap on tab-switch).
    await popup
      .getByRole('button', { name: /Toggle frontmatter section/i })
      .first()
      .click();

    // Switch to Edit tab. yamlDraft is shared via the Zustand store —
    // EditTab's isYamlValid() reads the same invalid value.
    await popup.getByRole('tab', { name: 'Edit' }).click();

    const resaveButton = popup.getByRole('button', { name: /Save new copy/i });
    await expect(resaveButton).toBeDisabled();
  });

  test('valid YAML on Clip tab → Edit tab Re-save is enabled', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;
    await clipOnce(popup);

    await popup
      .getByRole('button', { name: /Toggle frontmatter section/i })
      .first()
      .click();

    const yamlEditor = popup.getByRole('textbox', {
      name: 'YAML frontmatter editor',
    });
    await yamlEditor.fill('---\ntitle: Hello\ntags: [clippings]\n---\n');
    await popup.waitForTimeout(400);
    await expect(popup.getByText(/Invalid YAML at line/i)).toHaveCount(0);

    await popup
      .getByRole('button', { name: /Toggle frontmatter section/i })
      .first()
      .click();
    await popup.getByRole('tab', { name: 'Edit' }).click();

    const resaveButton = popup.getByRole('button', { name: /Save new copy/i });
    await expect(resaveButton).toBeEnabled();
  });
});
