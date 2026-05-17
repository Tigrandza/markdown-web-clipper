// src/lib/vault/cloudSync.ts
//
// D-12 + RESEARCH §Common Pitfall 6: best-effort cloud-sync detection.
// MEDIUM confidence — the FSA API does NOT expose the full path, only the
// LEAF directory name (`handle.name`). A user who picks `~/Documents/Notes`
// (which lives inside iCloud Drive) has handle.name === 'Notes'; we cannot
// detect that case. This is documented in D-12 as acceptable degradation —
// we catch the obvious wins (user picks the cloud-sync root directly) and
// stay silent on the rest.
//
// Detection target list (RESEARCH lines 142-145):
// - iCloud Drive: handle.name matches 'iCloud Drive' (case-insensitive)
// - OneDrive: 'OneDrive' OR matches /^OneDrive(\s|-)/i (handles work/personal
//   variants like 'OneDrive - Acme Corp' or 'OneDrive Personal')
// - Dropbox: 'Dropbox'
// - Google Drive: 'Google Drive' OR includes 'GoogleDrive-' (Stream variant
//   like 'GoogleDrive-tigran@example.com')

export type CloudSyncService = 'iCloud Drive' | 'OneDrive' | 'Dropbox' | 'Google Drive';

export function detectCloudSync(handle: { name: string }): CloudSyncService | null {
  const name = handle.name;
  const lower = name.toLowerCase();

  if (lower === 'icloud drive') {
    return 'iCloud Drive';
  }
  if (lower === 'onedrive' || /^onedrive(\s|-)/i.test(name)) {
    return 'OneDrive';
  }
  if (lower === 'dropbox') {
    return 'Dropbox';
  }
  if (lower === 'google drive' || /googledrive-/i.test(name)) {
    return 'Google Drive';
  }
  return null;
}
