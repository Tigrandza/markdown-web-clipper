// PRIV-01 CI gate: rejects any manifest.permissions entry outside the allowed set.
// Run via: tsx scripts/check-manifest.ts .output/chrome-mv3/manifest.json
import { readFileSync } from 'node:fs';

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

if (violations.length > 0) {
  console.error('Manifest audit FAILED:');
  for (const v of violations) console.error('  -', v);
  process.exit(1);
}
console.log(
  `Manifest audit OK. Permissions: ${permissions.join(', ')} | Commands: ${commands.join(', ')} | optional_all_urls=${optionalAllUrls ?? false}`,
);
