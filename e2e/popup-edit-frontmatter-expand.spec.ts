// e2e/popup-edit-frontmatter-expand.spec.ts
//
// V1: expand the YAML Frontmatter pane on the Edit tab without crashing.
// Pre-fix, FrontmatterSection's transitive ImageModeControl rendered
// <Tooltip> primitives that threw "Tooltip must be used within
// TooltipProvider" via React error boundary because EditTab did not have
// a <TooltipProvider> in scope. Plan-15 wraps the EditTab body in
// <TooltipProvider delayDuration={500}>.
//
// REAL-PIPELINE CONVERSION (was: stubbed CLIP_TAB / CLIP_REQUEST /
// GET_TEMPLATE_LIST / APPLY_TEMPLATE / DOWNLOAD_MARKDOWN).

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';
import { openPopupWithArticle } from './fixtures/article-tab';

test.describe('Clipper e2e — Edit tab Frontmatter expand (V1)', () => {
  test('expanding Frontmatter pane on Edit tab does not crash (TooltipProvider scope)', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const { popup, articlePage } = await openPopupWithArticle({
      context,
      extensionId,
    });
    void articlePage;

    const consoleErrors: string[] = [];
    popup.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    const pageErrors: string[] = [];
    popup.on('pageerror', (e) => pageErrors.push(e.message));

    // Real Download clip activates the Edit tab.
    await popup.getByRole('button', { name: 'Download as .md' }).click();
    const editTrigger = popup.getByRole('tab', { name: 'Edit' });
    await expect(editTrigger).toBeEnabled({ timeout: 15_000 });
    await editTrigger.click();

    const expandToggle = popup
      .getByRole('button', { name: /frontmatter/i })
      .first();
    await expandToggle.click();
    await popup.waitForTimeout(400);

    expect(pageErrors, `pageerror seen: ${pageErrors.join(' | ')}`).toEqual([]);
    const tooltipErrors = consoleErrors.filter((e) =>
      /TooltipProvider|must be used within|Tooltip\b.*Provider/i.test(e),
    );
    expect(
      tooltipErrors,
      `Tooltip-related console.error: ${tooltipErrors.join(' | ')}`,
    ).toEqual([]);

    await expect(
      popup.getByRole('button', { name: /Save new copy|Re-/i }),
    ).toBeVisible();
  });
});
