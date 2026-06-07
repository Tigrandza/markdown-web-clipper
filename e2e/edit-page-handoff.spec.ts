// e2e/edit-page-handoff.spec.ts
//
// quick-260519-p8a Task 6 Spec B — full-tab edit page renders from a seeded
// session handoff + Re-save dispatch + friendly empty state.
//
// CLAUDE.md "UAT -> Playwright e2e default": the UAT scenarios
//   - "edit.html consumes the key, hydrates a store, renders the shared
//      editor with destination parity"
//   - "missing/expired key -> friendly empty state, no crash, no editor"
// get deterministic specs. Re-save I/O is asserted at the message-envelope
// boundary (CLAUDE.md "IPC stubbing": hijack chrome.runtime.sendMessage so
// DOWNLOAD_MARKDOWN resolves {ok:true}; mirrors popup-edit-resave-*.spec.ts).
//
// Hermetic: no popup/real-pipeline needed — we seed chrome.storage.session
// directly (session storage is shared across same-origin extension contexts)
// then navigate the edit page.

import { test, expect } from './fixtures/extension';
import { installFsaStubs, setFsaMock } from './fixtures/mock-fsa';

const SEEDED_BODY = '# Hello\n\nseeded body text';

// yamlDraft must be a `---`-fenced doc — that is the ONLY form the popup ever
// hands off (store.prefillFrontmatter/applyTemplate run serializeYaml, which
// always emits the fenced block; parseAndValidate REQUIRES the opening `---`
// fence — see src/lib/yaml/parse.ts). A bare `title: T` would (correctly)
// fail isYamlValid and disable Re-save, which is NOT the production handoff
// shape.
const SEEDED_YAML = '---\ntitle: T\n---';

const SEEDED_BUFFER = {
  mdDraft: SEEDED_BODY,
  yamlDraft: SEEDED_YAML,
  includeFrontmatter: true,
  imageMode: 'reference',
  lastDestination: 'download',
  originalSavedFilename: 'T.md',
  vault: { configured: false },
  title: 'T',
};

test.describe('Clipper e2e — edit-page session handoff (quick-260519-p8a)', () => {
  test('edit.html?id=<seeded> renders the shared editor with the seeded body; Re-save emits a DOWNLOAD_MARKDOWN envelope', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);

    const uuid = '11111111-2222-4333-8444-555555555555';
    const page = await context.newPage();

    // Open the edit page WITHOUT an id first — renders the (harmless) empty
    // state, no store created — then seed chrome.storage.session in this
    // same extension-origin context.
    await page.goto(`chrome-extension://${extensionId}/edit.html`);
    await page.waitForLoadState('domcontentloaded');
    await page.evaluate(
      async ({ key, buf }) => {
        await chrome.storage.session.set({ [key]: buf });
      },
      { key: `clipper:edit-handoff:${uuid}`, buf: SEEDED_BUFFER },
    );

    // Stub DOWNLOAD_MARKDOWN so the Re-save round-trip resolves {ok:true}
    // without real file I/O (boundary assertion).
    await setFsaMock(page, { stubResponses: { DOWNLOAD_MARKDOWN: { ok: true } } });

    // Now navigate to the seeded edit session.
    await page.goto(`chrome-extension://${extensionId}/edit.html?id=${uuid}`);

    // The shared editor renders (same .cm-editor locator popup-edit-tab.spec
    // uses) with the seeded body present.
    const cmEditor = page.locator('.cm-editor');
    await expect(cmEditor).toBeVisible({ timeout: 8_000 });
    await expect(page.locator('.cm-content')).toContainText('seeded body text');

    // lastDestination='download' → the dynamic Re-save button reads
    // "Save new copy" and is visible.
    const resaveBtn = page.getByRole('button', { name: /Save new copy/i });
    await expect(resaveBtn).toBeVisible();

    await resaveBtn.click();

    // Boundary assertion: a DOWNLOAD_MARKDOWN envelope was sent carrying the
    // seeded markdown body (the default lastDestination=download path).
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const w = window as unknown as {
              __fsaMock: { capturedMessages: Array<{ type?: string; markdown?: string }> };
            };
            return w.__fsaMock.capturedMessages.some(
              (m) =>
                m &&
                m.type === 'DOWNLOAD_MARKDOWN' &&
                typeof m.markdown === 'string' &&
                m.markdown.includes('seeded body text'),
            );
          }),
        { timeout: 8_000 },
      )
      .toBe(true);
  });

  test('edit.html?id=<missing> renders the friendly empty state — no crash, no editor mount', async ({
    context,
    extensionId,
  }) => {
    await installFsaStubs(context);
    const page = await context.newPage();

    await page.goto(
      `chrome-extension://${extensionId}/edit.html?id=does-not-exist`,
    );
    await page.waitForLoadState('domcontentloaded');

    // Friendly empty-state heading (ui_edit_page_expired_title EN copy).
    await expect(
      page.getByText('This edit session expired'),
    ).toBeVisible({ timeout: 5_000 });

    // No editor mounted, no crash.
    await expect(page.locator('.cm-editor')).toHaveCount(0);
  });
});
