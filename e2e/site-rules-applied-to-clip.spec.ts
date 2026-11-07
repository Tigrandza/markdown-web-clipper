// e2e/site-rules-applied-to-clip.spec.ts
//
// quick-261102-2ew regression spec — a user site rule must change a REAL
// popup clip, not only the Settings "Test on current tab" preview.
//
// Pre-fix, offscreen applied `siteRule.removeSelectors` / `contentSelector`
// from the PROCESS_HTML envelope, but no sender ever attached one: the SW's
// CLIP_REQUEST relay forwarded html/url/mode/template and nothing else. A
// user rule was saved, listed, previewed — and ignored by every clip. Found
// by the Safari feature suite on PR #59; the bug was on every browser.
//
// Same posture as e2e/popup-mode-switch.spec.ts Group B: dispatch the popup's
// CLIP_REQUEST via popup.evaluate(() => chrome.runtime.sendMessage(...)) from
// a popup-as-tab page (SW self-dispatch limit, CLAUDE.md §Conventions). No
// IPC stubs — real SW → offscreen → Defuddle/Turndown. The user rule is
// seeded straight into chrome.storage.local under the literal
// `clipper:site-rules:user` key (src/lib/site-rules/storage.ts), the record
// shape saveUserRule writes.
//
// imageMode stays at the 'reference' default — no image fetches.

import { test, expect } from './fixtures/extension';

const PAGE_URL = 'https://example.com/posts/site-rule-e2e';
const USER_RULES_KEY = 'clipper:site-rules:user';

const ARTICLE_PARAGRAPHS = Array.from({ length: 6 }, (_, i) =>
  `<p>Paragraph ${i + 1}: The quick brown fox jumps over the lazy dog while ` +
  'researchers carefully document every observable behavior of the clipping ' +
  'pipeline. Markdown conversion fidelity matters for code blocks, tables, ' +
  'and math, and the extraction layer must keep the main article intact.</p>',
).join('');

// The marked block is ordinary article text, so Defuddle keeps it on its
// own. Only the user rule's removeSelectors can take it out.
const HTML =
  '<html><head><title>Site Rule Test</title></head><body>' +
  `<article><h1>Real Article</h1>${ARTICLE_PARAGRAPHS}` +
  '<div class="field-note"><p>RULE-TARGET-MARKER this paragraph is ordinary ' +
  'article text that only the user rule removes.</p></div>' +
  `${ARTICLE_PARAGRAPHS}</article></body></html>`;

function userRule(urlPattern: string) {
  return {
    id: 'user:strip-field-note',
    urlPattern,
    priority: 'user',
    extractor: 'defuddle',
    removeSelectors: ['.field-note'],
    lastEditedAt: 1,
  };
}

type ProcessResult =
  | { ok: true; markdown: string }
  | { ok: false; error: { message: string } };

async function openPopup(
  context: import('@playwright/test').BrowserContext,
  extensionId: string,
  rule: ReturnType<typeof userRule> | null,
): Promise<import('@playwright/test').Page> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.evaluate(
    async ({ key, rule }) => {
      if (rule) await chrome.storage.local.set({ [key]: { [rule.id]: rule } });
      else await chrome.storage.local.remove(key);
    },
    { key: USER_RULES_KEY, rule },
  );
  return popup;
}

/** Dispatch the popup's CLIP_REQUEST through the REAL SW → offscreen pipeline. */
async function clipRequest(
  popup: import('@playwright/test').Page,
): Promise<ProcessResult> {
  return (await popup.evaluate(
    async ({ html, url }) =>
      (await chrome.runtime.sendMessage({
        type: 'CLIP_REQUEST',
        html,
        url,
        mode: 'auto',
      })) as unknown,
    { html: HTML, url: PAGE_URL },
  )) as ProcessResult;
}

test.describe('Clipper e2e — user site rules apply to real clips (quick-261102-2ew)', () => {
  test('control: no user rule — the marked block is in the clip', async ({
    context,
    extensionId,
  }) => {
    const popup = await openPopup(context, extensionId, null);
    const res = await clipRequest(popup);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.markdown).toContain('Paragraph 1:');
    expect(res.markdown).toContain('RULE-TARGET-MARKER');
  });

  test("a MATCHING user rule's removeSelectors removes the block from the clip", async ({
    context,
    extensionId,
  }) => {
    const popup = await openPopup(context, extensionId, userRule('https://example.com/posts/*'));
    const res = await clipRequest(popup);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.markdown).toContain('Paragraph 1:');
    expect(res.markdown).not.toContain('RULE-TARGET-MARKER');
  });

  test('a NON-matching user rule leaves the clip unchanged', async ({
    context,
    extensionId,
  }) => {
    const popup = await openPopup(context, extensionId, userRule('https://other.example.org/*'));
    const res = await clipRequest(popup);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.markdown).toContain('RULE-TARGET-MARKER');
  });
});
