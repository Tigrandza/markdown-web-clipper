// e2e/theme-cascade-tokens.spec.ts
//
// H1 (UAT.md gap H1; continuation of G3 / plan-13 cascade closure):
// Verifies the shadcn v4 token sheet AND Tailwind v4 @theme inline aliasing
// landed in assets/style.css (per plan-16). Three regression assertions:
//
//   1. bg-background utility resolves to a real color value (not "" / unset)
//      → proves @theme inline aliasing block is wired.
//   2. Switching <html class="dark"> swaps the resolved background color
//      from the :root light hsl(0 0% 100%) to the .dark hsl(222.2 84% 4.9%)
//      → proves the .dark { ... } block AND the cascade selector AND the
//      var(--background) ↔ --color-background hookup all work end-to-end.
//   3. Foreground-on-background contrast in dark mode meets WCAG AA
//      (≥ 4.5:1) → proves the labels are actually readable, not just
//      "tokens present" (the hsl values shipped are shadcn standards;
//      this assertion guards against future palette tweaks that would
//      regress contrast).
//
// This spec is independent of (and complementary to) plan-13's
// theme-cascade.spec.ts — that one asserts the cascade JS sets <html
// class="dark">; this one asserts the CSS that consumes the class
// produces the visual result.
//
// Pattern: seed theme=System via SW, emulateMedia colorScheme dark/light,
// open Options page, read getComputedStyle on a probe element with
// bg-background + text-foreground utilities. The Options page renders
// shadcn surfaces with these utilities at multiple sites — we add a
// dedicated probe via test.evaluate to keep the assertion deterministic
// and not coupled to specific UI selectors that may change.

import { test, expect } from './fixtures/extension';
import type { BrowserContext } from '@playwright/test';

interface SeededGeneral {
  theme: 'system' | 'light' | 'dark';
  defaultDestination: 'download' | 'copy' | 'vault' | 'obsidian';
  defaultExtractionMode: 'auto' | 'fullPage' | 'selection';
  defaultTemplateId: string;
  noteNameFormat: string;
  includeFrontmatterByDefault: boolean;
}

async function seedTheme(
  context: BrowserContext,
  theme: 'system' | 'light' | 'dark',
): Promise<void> {
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker');
  const value: SeededGeneral = {
    theme,
    defaultDestination: 'download',
    defaultExtractionMode: 'auto',
    defaultTemplateId: 'builtin:article',
    noteNameFormat: '{{title|safe_name}}',
    includeFrontmatterByDefault: true,
  };
  await sw.evaluate(async (v) => {
    // Real storage keys per plan-13 SUMMARY decision (verified primary-source
    // src/lib/options/storage.ts): `clipper:options:general` (sync canonical)
    // and `fallback:clipper:options:general` (local fallback under setOption
    // overflow path). The plan-13 spec corrected the original snippet's
    // fictional `:sync` suffix; this spec uses the same corrected keys.
    await chrome.storage.sync.set({ 'clipper:options:general': v });
    await chrome.storage.local.set({ 'fallback:clipper:options:general': v });
  }, value);
}

/**
 * Inject a probe element into the Options page that uses bg-background +
 * text-foreground Tailwind utilities. Read computed styles to verify the
 * @theme inline aliasing is wired and the .dark cascade works.
 *
 * Returns { background: rgb(...), foreground: rgb(...) }.
 */
async function readProbeColors(
  page: import('@playwright/test').Page,
): Promise<{ background: string; foreground: string }> {
  return await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.id = '__h1_probe__';
    probe.className = 'bg-background text-foreground';
    // Inline width/height so getComputedStyle returns concrete values
    probe.style.width = '10px';
    probe.style.height = '10px';
    document.body.appendChild(probe);
    const cs = window.getComputedStyle(probe);
    const result = {
      background: cs.backgroundColor,
      foreground: cs.color,
    };
    probe.remove();
    return result;
  });
}

/**
 * Parse "rgb(R, G, B)" or "rgba(R, G, B, A)" into [R, G, B].
 * Tailwind v4 with hsl() vars resolves to rgb() at compute time.
 */
function parseRgb(s: string): [number, number, number] | null {
  const m = s.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (!m) return null;
  return [parseInt(m[1]!, 10), parseInt(m[2]!, 10), parseInt(m[3]!, 10)];
}

/** WCAG relative luminance per https://www.w3.org/TR/WCAG21/#dfn-relative-luminance */
function luminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two RGB triples. */
function contrast(
  a: [number, number, number],
  b: [number, number, number],
): number {
  const la = luminance(a);
  const lb = luminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

test.describe('Clipper e2e — shadcn token sheet + @theme inline (H1)', () => {
  test('bg-background utility resolves to a real color (proves @theme inline wired)', async ({ context, extensionId }) => {
    await seedTheme(context, 'light');
    const page = await context.newPage();
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.waitForLoadState('domcontentloaded');

    const colors = await readProbeColors(page);
    // Light :root --background = hsl(0 0% 100%) = rgb(255, 255, 255)
    expect(colors.background).not.toBe('');
    expect(colors.background).not.toBe('rgba(0, 0, 0, 0)');
    const rgb = parseRgb(colors.background);
    expect(rgb).not.toBeNull();
    // Light background should be near-white (RGB sum ≥ 720 = ~240+240+240)
    const sum = rgb![0] + rgb![1] + rgb![2];
    expect(sum).toBeGreaterThanOrEqual(720);
  });

  test('Theme=Dark swaps bg-background to the .dark palette (proves cascade end-to-end)', async ({ context, extensionId }) => {
    await seedTheme(context, 'dark');
    const page = await context.newPage();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.waitForLoadState('domcontentloaded');

    // Sanity: <html class="dark"> is set (regression check that plan-13
    // cascade still works AFTER plan-16's CSS additions).
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);

    const colors = await readProbeColors(page);
    // Dark .dark --background = hsl(222.2 84% 4.9%) = very dark blue-grey,
    // RGB sum should be small (≤ 60 = ~20+20+20 region).
    const rgb = parseRgb(colors.background);
    expect(rgb).not.toBeNull();
    const sum = rgb![0] + rgb![1] + rgb![2];
    expect(sum).toBeLessThanOrEqual(60);
  });

  test('WCAG AA contrast (≥4.5:1) holds for foreground-on-background in dark mode', async ({ context, extensionId }) => {
    await seedTheme(context, 'dark');
    const page = await context.newPage();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.waitForLoadState('domcontentloaded');
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);

    const colors = await readProbeColors(page);
    const fg = parseRgb(colors.foreground);
    const bg = parseRgb(colors.background);
    expect(fg).not.toBeNull();
    expect(bg).not.toBeNull();
    const ratio = contrast(fg!, bg!);
    // WCAG AA requires ≥ 4.5:1 for normal text, ≥ 3:1 for large text. We
    // assert the strictest threshold so future palette tweaks can't quietly
    // regress label readability — the H1 root-cause symptom was "labels
    // were dark-grey on dark-grey" = sub-3:1 contrast.
    expect(ratio).toBeGreaterThanOrEqual(4.5);
  });

  test('Switching from light theme to dark theme via storage flip toggles probe colors live (regression for plan-13 cascade preservation)', async ({ context, extensionId }) => {
    // Start in light mode
    await seedTheme(context, 'light');
    const page = await context.newPage();
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.waitForLoadState('domcontentloaded');

    const lightColors = await readProbeColors(page);
    const lightBg = parseRgb(lightColors.background);
    expect(lightBg).not.toBeNull();
    const lightSum = lightBg![0] + lightBg![1] + lightBg![2];
    expect(lightSum).toBeGreaterThanOrEqual(720); // near-white

    // Flip to dark via storage write (simulates Options page calling saveGeneral).
    // Plan-13's bootstrapTheme listens via chrome.storage.onChanged and re-applies.
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker');
    await sw.evaluate(async () => {
      const value = {
        theme: 'dark',
        defaultDestination: 'download',
        defaultExtractionMode: 'auto',
        defaultTemplateId: 'builtin:article',
        noteNameFormat: '{{title|safe_name}}',
        includeFrontmatterByDefault: true,
      };
      await chrome.storage.sync.set({ 'clipper:options:general': value });
      await chrome.storage.local.set({ 'fallback:clipper:options:general': value });
    });

    // Allow the onChanged listener to fire and reflow.
    await expect(page.locator('html')).toHaveClass(/\bdark\b/, { timeout: 2000 });

    const darkColors = await readProbeColors(page);
    const darkBg = parseRgb(darkColors.background);
    expect(darkBg).not.toBeNull();
    const darkSum = darkBg![0] + darkBg![1] + darkBg![2];
    expect(darkSum).toBeLessThanOrEqual(60); // very dark
  });
});
