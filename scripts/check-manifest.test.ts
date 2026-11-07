// scripts/check-manifest.test.ts
//
// quick-260604-hyh — proves the PRIV-01 content_scripts gate's FAIL path
// actually fires. The clean production build only exercises the PASS path
// (content_scripts: []), so without this the new branch could be silently
// broken and still ship the very `<all_urls>` warning F1 is about.
//
// The script is a top-level CLI that reads argv[2] and calls process.exit,
// so we drive it as a child process and assert the exit status:
//   Case A — content_scripts with `matches:['<all_urls>']` → MUST exit != 0.
//   Case B — content_scripts: []                           → MUST exit 0.
//
// SELF-SUFFICIENT (no dependency on `pnpm build` / .output): the gate also
// audits icon presence (existsSync, not validity), so we mkdtemp a scratch
// dir, drop empty placeholder icon/*.png next to the tmp manifest, and let
// every gate EXCEPT content_scripts pass on the shared valid base. This keeps
// the fail-path test runnable in CI BEFORE any build (`pnpm verify` runs
// `test` before `build`), so it actually protects the branch in the pipeline.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync, rmSync, mkdtempSync, mkdirSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const CHECK_SCRIPT = resolve(REPO_ROOT, 'scripts', 'check-manifest.ts');

let scratchDir: string;

beforeAll(() => {
  // Scratch dir holds the tmp manifest + placeholder icons. The gate resolves
  // icon paths relative to the manifest's own directory, so the placeholders
  // must live alongside the manifest.
  scratchDir = mkdtempSync(join(tmpdir(), 'check-manifest-'));
  mkdirSync(join(scratchDir, 'icon'), { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    // Empty file is sufficient — the gate only does existsSync, not a PNG parse.
    writeFileSync(join(scratchDir, 'icon', `${size}.png`), '');
  }
});

afterAll(() => {
  rmSync(scratchDir, { recursive: true, force: true });
});

/** A manifest that satisfies EVERY gate except (optionally) content_scripts. */
function validBaseManifest(): Record<string, unknown> {
  return {
    manifest_version: 3,
    name: 'Clipper',
    version: '0.1.0',
    permissions: [
      'activeTab',
      'storage',
      'downloads',
      'contextMenus',
      'scripting',
      'offscreen',
      'clipboardWrite',
    ],
    commands: {
      _execute_action: {},
      clip_default: {},
      copy_default: {},
      clip_selection: {},
    },
    icons: {
      '16': 'icon/16.png',
      '32': 'icon/32.png',
      '48': 'icon/48.png',
      '128': 'icon/128.png',
    },
    action: {
      default_icon: {
        '16': 'icon/16.png',
        '32': 'icon/32.png',
      },
    },
  };
}

function runCheck(manifest: Record<string, unknown>, fileName: string, target?: string) {
  const manifestPath = resolve(scratchDir, fileName);
  writeFileSync(manifestPath, JSON.stringify(manifest));
  try {
    const res = spawnSync('npx', ['tsx', CHECK_SCRIPT, manifestPath, ...(target ? [target] : [])], {
      cwd: REPO_ROOT,
      encoding: 'utf-8',
    });
    return {
      status: res.status,
      stdout: res.stdout ?? '',
      stderr: res.stderr ?? '',
    };
  } finally {
    rmSync(manifestPath, { force: true });
  }
}

describe('check-manifest PRIV-01 content_scripts gate (quick-260604-hyh)', () => {
  it('exits NON-ZERO when content_scripts.matches includes <all_urls>', () => {
    const manifest = validBaseManifest();
    manifest.content_scripts = [
      { matches: ['<all_urls>'], js: ['content-scripts/content.js'] },
    ];
    const res = runCheck(manifest, '__test-manifest-bad.json');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('content_scripts');
  });

  it('exits ZERO when content_scripts is an empty array (runtime-registered CS)', () => {
    const manifest = validBaseManifest();
    manifest.content_scripts = [];
    const res = runCheck(manifest, '__test-manifest-good.json');
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('content_scripts=0');
  });
});

// quick-261030-f3c — the firefox target swaps `offscreen` for the AMO keys.
/** What wxt.config.ts emits for `-b firefox`: no offscreen, gecko ID + data consent. */
function validFirefoxManifest(): Record<string, unknown> {
  const manifest = validBaseManifest();
  manifest.permissions = (manifest.permissions as string[]).filter((p) => p !== 'offscreen');
  manifest.browser_specific_settings = {
    gecko: {
      id: 'markdown-web-clipper@users.noreply.github.com',
      data_collection_permissions: { required: ['none'] },
    },
  };
  return manifest;
}

describe('check-manifest firefox target (quick-261030-f3c)', () => {
  it('exits ZERO for the firefox manifest shape', () => {
    const res = runCheck(validFirefoxManifest(), '__test-ff-good.json', 'firefox');
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Manifest audit OK (firefox)');
  });

  it('exits NON-ZERO when the firefox manifest still asks for offscreen', () => {
    const manifest = validFirefoxManifest();
    (manifest.permissions as string[]).push('offscreen');
    const res = runCheck(manifest, '__test-ff-offscreen.json', 'firefox');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('Disallowed permission: offscreen');
  });

  it('exits NON-ZERO without the gecko add-on ID (ADDON_ID_REQUIRED)', () => {
    const manifest = validFirefoxManifest();
    manifest.browser_specific_settings = { gecko: { data_collection_permissions: { required: ['none'] } } };
    const res = runCheck(manifest, '__test-ff-noid.json', 'firefox');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('gecko.id');
  });

  it('exits NON-ZERO without data_collection_permissions', () => {
    const manifest = validFirefoxManifest();
    manifest.browser_specific_settings = { gecko: { id: 'markdown-web-clipper@users.noreply.github.com' } };
    const res = runCheck(manifest, '__test-ff-nodata.json', 'firefox');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('data_collection_permissions');
  });

  it('exits NON-ZERO for a static content script on the firefox target', () => {
    const manifest = validFirefoxManifest();
    manifest.content_scripts = [{ matches: ['https://example.com/*'], js: ['content-scripts/x.js'] }];
    const res = runCheck(manifest, '__test-ff-static-cs.json', 'firefox');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('content_scripts must declare no static matches');
  });

  it('exits NON-ZERO when the chrome manifest leaks Firefox-only keys', () => {
    const manifest = validBaseManifest();
    manifest.browser_specific_settings = { gecko: { id: 'x@y' } };
    const res = runCheck(manifest, '__test-chrome-gecko.json', 'chrome');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('Firefox build only');
  });

  it('exits NON-ZERO for an unknown target', () => {
    const res = runCheck(validBaseManifest(), '__test-unknown.json', 'opera');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain("unknown target 'opera'");
  });
});

// P3 Safari — no offscreen/downloads, background page.
/** What wxt.config.ts emits for `-b safari --mv3`. */
function validSafariManifest(): Record<string, unknown> {
  const manifest = validBaseManifest();
  manifest.permissions = (manifest.permissions as string[]).filter(
    (p) => p !== 'offscreen' && p !== 'downloads',
  );
  manifest.background = { scripts: ['background.js'] };
  delete manifest.externally_connectable;
  return manifest;
}

describe('check-manifest safari target (P3)', () => {
  it('exits ZERO for the safari manifest shape', () => {
    const res = runCheck(validSafariManifest(), '__test-sa-good.json', 'safari');
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Manifest audit OK (safari)');
  });

  it('exits NON-ZERO for a service_worker background', () => {
    const manifest = validSafariManifest();
    manifest.background = { service_worker: 'background.js' };
    const res = runCheck(manifest, '__test-sa-sw.json', 'safari');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('Safari needs background.scripts');
  });

  it('exits NON-ZERO when downloads is still requested', () => {
    const manifest = validSafariManifest();
    (manifest.permissions as string[]).push('downloads');
    const res = runCheck(manifest, '__test-sa-dl.json', 'safari');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('Disallowed permission: downloads');
  });

  it('exits NON-ZERO when nativeMessaging is requested', () => {
    const manifest = validSafariManifest();
    (manifest.permissions as string[]).push('nativeMessaging');
    const res = runCheck(manifest, '__test-sa-native.json', 'safari');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('Disallowed permission: nativeMessaging');
  });

  it('exits NON-ZERO with externally_connectable', () => {
    const manifest = validSafariManifest();
    manifest.externally_connectable = { matches: ['https://example.com/*'] };
    const res = runCheck(manifest, '__test-sa-ext.json', 'safari');
    expect(res.status).not.toBe(0);
    expect(res.stderr).toContain('externally_connectable must be left out');
  });
});
