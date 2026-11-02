// scripts/check-firefox-build.ts
//
// quick-261031-3nw (roadmap P2, Firefox) — smoke check of the built Firefox
// output. Playwright cannot load a Firefox extension (it only side-loads
// Chromium ones), so this checks what can be checked without a browser:
//
//   1. Every file the manifest points at exists (background scripts, popup,
//      options page, content scripts, icons, default locale). A missing file
//      is the classic "loads in Chrome, fails to install in Firefox" break.
//   2. The background is an event page (`background.scripts`), not a service
//      worker: the in-page offscreen handler needs its DOM.
//   3. The background bundles the DOM handler (DOMParser) and no `data:`
//      Markdown download (Firefox refuses data: URLs in downloads.download).
//   4. No offscreen page ships.
//
// Loading the add-on in a real Firefox stays a manual step (`web-ext run`).
//
//   tsx scripts/check-firefox-build.ts [outDir]   (default .output/firefox-mv3)

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface FirefoxBuildCheckResult {
  ok: boolean;
  violations: string[];
}

type Manifest = {
  background?: { scripts?: string[]; service_worker?: string };
  action?: { default_popup?: string; default_icon?: Record<string, string> };
  options_ui?: { page?: string };
  content_scripts?: Array<{ js?: string[]; matches?: string[] }>;
  icons?: Record<string, string>;
  default_locale?: string;
};

export function runFirefoxBuildCheck(outDir: string): FirefoxBuildCheckResult {
  const violations: string[] = [];
  const at = (rel: string) => join(outDir, rel.replace(/^\//, ''));

  let manifest: Manifest;
  try {
    manifest = JSON.parse(readFileSync(at('manifest.json'), 'utf8')) as Manifest;
  } catch (err) {
    return { ok: false, violations: [`manifest.json: ${(err as Error).message}`] };
  }

  const referenced = new Set<string>();
  for (const s of manifest.background?.scripts ?? []) referenced.add(s);
  if (manifest.action?.default_popup) referenced.add(manifest.action.default_popup);
  if (manifest.options_ui?.page) referenced.add(manifest.options_ui.page);
  for (const cs of manifest.content_scripts ?? []) for (const js of cs.js ?? []) referenced.add(js);
  for (const icon of Object.values(manifest.icons ?? {})) referenced.add(icon);
  for (const icon of Object.values(manifest.action?.default_icon ?? {})) referenced.add(icon);
  if (manifest.default_locale) referenced.add(`_locales/${manifest.default_locale}/messages.json`);
  for (const rel of referenced) {
    if (!existsSync(at(rel))) violations.push(`manifest points at ${rel}, which is not in the build`);
  }

  const scripts = manifest.background?.scripts ?? [];
  if (manifest.background?.service_worker || scripts.length === 0) {
    violations.push('background must be an event page (background.scripts), not a service worker');
  }

  const background = scripts
    .filter((s) => existsSync(at(s)))
    .map((s) => readFileSync(at(s), 'utf8'))
    .join('\n');
  if (background && !background.includes('parseFromString')) {
    violations.push('background does not bundle the DOM handler (no DOMParser.parseFromString)');
  }
  if (background.includes('data:text/markdown')) {
    violations.push('background still downloads through a data: URL, which Firefox refuses');
  }

  if (existsSync(at('offscreen.html'))) {
    violations.push('offscreen.html is in the Firefox build; Firefox has no chrome.offscreen');
  }

  return { ok: violations.length === 0, violations };
}

const isCliInvocation =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isCliInvocation) {
  const outDir = resolve(
    process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '.output', 'firefox-mv3'),
  );
  const result = runFirefoxBuildCheck(outDir);
  if (!result.ok) {
    console.error('Firefox build check FAILED:');
    for (const v of result.violations) console.error('  -', v);
    process.exit(1);
  }
  console.log(`Firefox build check OK (${outDir}).`);
}
