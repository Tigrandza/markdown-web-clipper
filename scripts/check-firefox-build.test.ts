// scripts/check-firefox-build.test.ts
//
// quick-261031-3nw — the fail paths run against scratch build trees, so the
// check cannot quietly stop catching what it exists for. The real build is
// checked by `pnpm check:firefox` inside `pnpm verify`.

import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

import { runFirefoxBuildCheck } from './check-firefox-build';

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function manifest(): Record<string, any> {
  return {
    manifest_version: 3,
    default_locale: 'en',
    icons: { 16: 'icon/16.png' },
    action: { default_popup: 'popup.html', default_icon: { 16: 'icon/16.png' } },
    options_ui: { page: 'options.html' },
    background: { scripts: ['background.js'] },
    content_scripts: [],
  };
}

function tree(m: Record<string, any>, files: Record<string, string> = {}): string {
  const root = mkdtempSync(join(tmpdir(), 'ff-build-'));
  roots.push(root);
  const all: Record<string, string> = {
    'manifest.json': JSON.stringify(m),
    'background.js': 'new DOMParser().parseFromString(html, "text/html")',
    'popup.html': '',
    'options.html': '',
    'icon/16.png': '',
    '_locales/en/messages.json': '{}',
    ...files,
  };
  for (const [rel, body] of Object.entries(all)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), body);
  }
  return root;
}

describe('check-firefox-build', () => {
  it('passes on a complete Firefox build', () => {
    expect(runFirefoxBuildCheck(tree(manifest())).violations).toEqual([]);
  });

  it('fails when the manifest points at a missing file', () => {
    const m = manifest();
    m.options_ui.page = 'missing.html';
    expect(runFirefoxBuildCheck(tree(m)).violations.join('\n')).toContain('missing.html');
  });

  it('fails on a service-worker background', () => {
    const m = manifest();
    m.background = { service_worker: 'background.js' };
    expect(runFirefoxBuildCheck(tree(m)).ok).toBe(false);
  });

  it('fails when the background has no DOM handler or still uses data: downloads', () => {
    const noDom = runFirefoxBuildCheck(tree(manifest(), { 'background.js': 'x' }));
    expect(noDom.violations.join('\n')).toContain('DOM handler');
    const dataUrl = runFirefoxBuildCheck(
      tree(manifest(), { 'background.js': 'parseFromString; "data:text/markdown;base64,"' }),
    );
    expect(dataUrl.violations.join('\n')).toContain('data: URL');
  });

  it('fails when offscreen.html ships', () => {
    const r = runFirefoxBuildCheck(tree(manifest(), { 'offscreen.html': '' }));
    expect(r.violations.join('\n')).toContain('offscreen.html');
  });
});
