// e2e/onboarding-welcome.spec.ts
//
// Phase 5 plan-15 Task 8 — onboarding welcome page e2e coverage
// (REQ-ONBOARD-01 / D-24).
//
// Quick-260526-1ck (canvas-fidelity rebuild) — assertions updated for the
// canvas-locked copy + structure:
//   - H1 now spans two lines ("One keystroke." + rust-accented "Clean Markdown.")
//   - Pin-step heading is an <h3> (not h2), body references "puzzle icon"
//   - Tour cards are <article> children of <section>, not <li> in <ol>
//   - GitHub CTA copy is "GitHub Issues" (was "Open a GitHub issue").
//     Free edition: the email CTA was removed (Pro-domain reference).
//
// Test scope: render the welcome page directly via its chrome-extension://
// URL and assert the four sections render + the two feedback CTAs carry
// the right hrefs. The "auto-open on first install" trigger is verified
// deterministically in entrypoints/background/index.test.ts Test A (unit) —
// Playwright cannot reliably simulate chrome.runtime.onInstalled.reason
// === 'install' in a persistent context where the extension is already
// "installed".
//
// CLAUDE.md §Conventions — UAT items get e2e specs by default for
// frontend phases; boundary assertions when full I/O is impractical.

import { test, expect } from './fixtures/extension';

test.describe('Clipper e2e — onboarding welcome page (REQ-ONBOARD-01)', () => {
  test('welcome page renders all four sections (header + pin + tour + footer)', async ({
    context,
    extensionId,
  }) => {
    const welcome = await context.newPage();
    await welcome.goto(
      `chrome-extension://${extensionId}/welcome.html`,
    );
    // Allow the React tree + chrome.i18n.getMessage resolutions to render.
    await welcome.waitForLoadState('domcontentloaded');
    await welcome.waitForTimeout(150);

    // 1. Welcome header — H1 contains the welcome_heading + welcome_heading_line2
    //    messages (en: "One keystroke." + "Clean Markdown.").
    const h1 = welcome.getByRole('heading', { level: 1 });
    await expect(h1).toBeVisible();
    await expect(h1).toContainText(/one keystroke/i);
    await expect(h1).toContainText(/clean markdown/i);

    // 2. Pin step — heading mentions "pin" + the body references the
    //    inline puzzle icon affordance.
    await expect(
      welcome.getByRole('heading', { level: 3, name: /pin.*toolbar/i }),
    ).toBeVisible();
    await expect(welcome.getByText(/puzzle icon/i).first()).toBeVisible();

    // 3. Tour section — 3 <article> tour cards (was <ol><li> in the prior
    //    layout; canvas-locked rebuild uses semantic <article> with numbered
    //    visual circles).
    const tourItems = welcome.locator('main section > article');
    await expect(tourItems).toHaveCount(3);

    // 4. Footer CTAs — two links by accessible name. The labels come
    //    from chrome.i18n (en: "Share feedback", "GitHub Issues"). Free
    //    edition: the email CTA was removed (it referenced the Pro domain).
    await expect(
      welcome.getByRole('link', { name: /share feedback/i }),
    ).toBeVisible();
    await expect(
      welcome.getByRole('link', { name: /github/i }),
    ).toBeVisible();
  });

  test('welcome footer CTAs have correct hrefs (Tally + GitHub)', async ({
    context,
    extensionId,
  }) => {
    const welcome = await context.newPage();
    await welcome.goto(
      `chrome-extension://${extensionId}/welcome.html`,
    );
    await welcome.waitForLoadState('domcontentloaded');
    await welcome.waitForTimeout(150);

    // Share feedback → Tally URL shape (https://tally.so/r/<id>).
    // Underscore allowed for the pre-CWS REPLACE_ME placeholder; real
    // Tally IDs are alphanumeric and also match.
    const shareHref = await welcome
      .getByRole('link', { name: /share feedback/i })
      .getAttribute('href');
    expect(shareHref).toMatch(/^https:\/\/tally\.so\/r\/[A-Za-z0-9_]+$/);

    // GitHub Issues → exact public free-tier repo URL.
    const ghHref = await welcome
      .getByRole('link', { name: /github/i })
      .getAttribute('href');
    expect(ghHref).toBe(
      'https://github.com/Tigrandza/markdown-web-clipper/issues',
    );
  });

  // The plan documents Test 3 as test.skip — install-trigger behavior
  // is deterministically covered by the SW unit test (Task 4 Test A),
  // not by e2e (Playwright cannot reliably simulate
  // chrome.runtime.onInstalled.reason === 'install' in a persistent
  // context where the extension is already installed).
  test.skip('welcome page auto-opens on first install (covered by unit test)', () => {});
});
