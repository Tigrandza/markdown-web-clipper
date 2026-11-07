// PRIV-01 CI gate: rejects any manifest.permissions entry outside the allowed set.
// Also (quick-260525-wc7): asserts the 4 canonical Chrome MV3 icon sizes are
// declared in manifest.icons AND the referenced PNG files exist in the build
// output, plus the 2 toolbar action icon sizes in manifest.action.default_icon.
// Run via: tsx scripts/check-manifest.ts .output/chrome-mv3/manifest.json [chrome|edge|firefox]
//
// quick-261030-f3c: the optional 2nd arg names the build target. chrome and
// edge get the same audit (edge ships the same manifest). firefox drops
// `offscreen` from the required set and must carry the AMO add-on ID +
// data-consent declaration instead (see wxt.config.ts).
//
// P3 Safari: safari drops `offscreen` and `downloads` (Safari has neither),
// needs a background page instead of a service worker (Defuddle needs a
// DOM), and no externally_connectable.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const ALLOWED_PERMISSIONS = new Set([
  'activeTab',
  'storage',
  'downloads',
  'contextMenus',
  'scripting',
  'offscreen',
  'clipboardWrite',
]);
const ALLOWED_COMMANDS = new Set([
  '_execute_action',
  'clip_default',
  'copy_default',
  'clip_selection',
]);

// quick-260525-wc7: icon-key gate. manifest.icons MUST declare all 4
// canonical Chrome MV3 sizes (16/32/48/128) and each referenced PNG MUST
// exist in the build output. manifest.action.default_icon MUST declare the
// 2 toolbar sizes (16/32). Wrong / missing icons silently fall back to WXT
// placeholders — without this gate a future edit that drops a key ships
// placeholder icons to users.
const REQUIRED_ICON_SIZES = [16, 32, 48, 128] as const;
const REQUIRED_ACTION_ICON_SIZES = [16, 32] as const;
const ICON_PATH = (size: number) => `icon/${size}.png`;

const manifestPath = process.argv[2] ?? '.output/chrome-mv3/manifest.json';
const target = process.argv[3] ?? 'chrome';
if (!['chrome', 'edge', 'firefox', 'safari'].includes(target)) {
  console.error(`Manifest audit FAILED: unknown target '${target}' (expected chrome, edge, firefox or safari)`);
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));

// Firefox has no chrome.offscreen and rejects the permission name.
if (target === 'firefox') ALLOWED_PERMISSIONS.delete('offscreen');
if (target === 'safari') {
  ALLOWED_PERMISSIONS.delete('offscreen');
  ALLOWED_PERMISSIONS.delete('downloads');
}

const violations: string[] = [];

const permissions: string[] = manifest.permissions ?? [];
for (const p of permissions) {
  if (!ALLOWED_PERMISSIONS.has(p)) violations.push(`Disallowed permission: ${p}`);
}
for (const required of ALLOWED_PERMISSIONS) {
  if (!permissions.includes(required)) violations.push(`Missing required permission: ${required}`);
}

if (manifest.host_permissions && manifest.host_permissions.length > 0) {
  violations.push(
    `host_permissions must be empty for Phase 1 (got: ${JSON.stringify(manifest.host_permissions)})`,
  );
}

// quick-260604-hyh (CWS F1 / PRIV-01): the content script MUST be runtime-
// registered (registration:'runtime', no `matches`) so the build ships ZERO
// static content_scripts match patterns — otherwise Chrome emits the
// "Read and change all your data on all websites" install warning. WXT emits
// `content_scripts: []` (empty array PRESENT) under registration:'runtime',
// which MUST pass (length 0, nothing to violate). Any entry that declares a
// non-empty `matches` array — and especially one containing `<all_urls>` —
// FAILS. This closes the gap that let F1 ship.
const contentScripts: Array<{ matches?: string[] }> = manifest.content_scripts ?? [];
for (const entry of contentScripts) {
  if (entry.matches?.includes?.('<all_urls>')) {
    violations.push(
      "<all_urls> is forbidden in content_scripts.matches (PRIV-01 / CWS F1) — use registration:'runtime' + on-demand injection",
    );
  }
  if (Array.isArray(entry.matches) && entry.matches.length > 0) {
    violations.push(
      `content_scripts must declare no static matches (got: ${JSON.stringify(entry.matches)})`,
    );
  }
}

const optionalAllUrls = manifest.optional_host_permissions?.includes?.('<all_urls>');
if (manifest.permissions?.includes?.('<all_urls>')) {
  violations.push('<all_urls> is forbidden as install-time permission (PRIV-01)');
}

const commands = Object.keys(manifest.commands ?? {});
for (const c of commands) {
  if (!ALLOWED_COMMANDS.has(c)) violations.push(`Disallowed command: ${c}`);
}
for (const required of ALLOWED_COMMANDS) {
  if (!commands.includes(required)) violations.push(`Missing required command: ${required}`);
}

// quick-260525-wc7: icon-presence + file-exists gate.
const manifestDir = dirname(resolve(manifestPath));
const icons: Record<string, string> = manifest.icons ?? {};
for (const size of REQUIRED_ICON_SIZES) {
  const declared = icons[String(size)];
  const expected = ICON_PATH(size);
  if (declared !== expected) {
    violations.push(`manifest.icons[${size}] expected '${expected}', got '${declared ?? 'MISSING'}'`);
  } else {
    const abs = resolve(manifestDir, declared);
    if (!existsSync(abs)) {
      violations.push(`manifest.icons[${size}] references '${declared}' but file does not exist at ${abs}`);
    }
  }
}

const actionIcons: Record<string, string> = manifest.action?.default_icon ?? {};
for (const size of REQUIRED_ACTION_ICON_SIZES) {
  const declared = actionIcons[String(size)];
  const expected = ICON_PATH(size);
  if (declared !== expected) {
    violations.push(
      `manifest.action.default_icon[${size}] expected '${expected}', got '${declared ?? 'MISSING'}'`,
    );
  }
}

// quick-261030-f3c: Firefox (AMO) store requirements. Without the ID,
// web-ext lint fails with ADDON_ID_REQUIRED; without the data-consent key,
// AMO rejects new MV3 submissions.
if (target === 'firefox') {
  const gecko = manifest.browser_specific_settings?.gecko;
  if (typeof gecko?.id !== 'string' || gecko.id.length === 0) {
    violations.push('browser_specific_settings.gecko.id is required for Firefox');
  }
  const required = gecko?.data_collection_permissions?.required;
  if (!Array.isArray(required) || required.length === 0) {
    violations.push('browser_specific_settings.gecko.data_collection_permissions.required must be a non-empty array');
  }
  if (manifest.externally_connectable) {
    violations.push('externally_connectable is not supported by Firefox and must be left out');
  }
} else if (manifest.browser_specific_settings) {
  violations.push(`browser_specific_settings belongs to the Firefox build only (target: ${target})`);
}
if (target === 'safari') {
  if (manifest.background?.service_worker || !Array.isArray(manifest.background?.scripts)) {
    violations.push('Safari needs background.scripts (a page with a DOM), not a service_worker');
  }
  if (manifest.externally_connectable) {
    violations.push('externally_connectable must be left out of the Safari build');
  }
}

if (violations.length > 0) {
  console.error('Manifest audit FAILED:');
  for (const v of violations) console.error('  -', v);
  process.exit(1);
}
const iconSummary = REQUIRED_ICON_SIZES.join('/');
const actionIconSummary = REQUIRED_ACTION_ICON_SIZES.join('/');
console.log(
  `Manifest audit OK (${target}). Permissions: ${permissions.join(', ')} | Commands: ${commands.join(', ')} | Icons: ${iconSummary} + action ${actionIconSummary} | content_scripts=${contentScripts.length} | optional_all_urls=${optionalAllUrls ?? false}`,
);
