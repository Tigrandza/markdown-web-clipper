// PRIV-01 CI gate: rejects any manifest.permissions entry outside the allowed set.
// Also (quick-260525-wc7): asserts the 4 canonical Chrome MV3 icon sizes are
// declared in manifest.icons AND the referenced PNG files exist in the build
// output, plus the 2 toolbar action icon sizes in manifest.action.default_icon.
// Run via: tsx scripts/check-manifest.ts .output/chrome-mv3/manifest.json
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
const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));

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

if (violations.length > 0) {
  console.error('Manifest audit FAILED:');
  for (const v of violations) console.error('  -', v);
  process.exit(1);
}
const iconSummary = REQUIRED_ICON_SIZES.join('/');
const actionIconSummary = REQUIRED_ACTION_ICON_SIZES.join('/');
console.log(
  `Manifest audit OK. Permissions: ${permissions.join(', ')} | Commands: ${commands.join(', ')} | Icons: ${iconSummary} + action ${actionIconSummary} | content_scripts=${contentScripts.length} | optional_all_urls=${optionalAllUrls ?? false}`,
);
