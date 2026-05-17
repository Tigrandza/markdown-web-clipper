import { describe, it, expect } from 'vitest';
import { detectCloudSync } from '../../src/lib/vault/cloudSync';

describe('detectCloudSync', () => {
  it.each([
    ['iCloud Drive', 'iCloud Drive'],
    ['OneDrive', 'OneDrive'],
    ['Dropbox', 'Dropbox'],
    ['Google Drive', 'Google Drive'],
  ] as const)('detects %s by exact leaf name', (name, expected) => {
    expect(detectCloudSync({ name })).toBe(expected);
  });

  it('detects GoogleDrive- prefix (Stream variant)', () => {
    expect(detectCloudSync({ name: 'GoogleDrive-tigran@example.com' })).toBe('Google Drive');
  });

  it('detects OneDrive- prefix (work/personal split, e.g. OneDrive - Acme)', () => {
    expect(detectCloudSync({ name: 'OneDrive - Acme Corp' })).toBe('OneDrive');
  });

  it('detects OneDrive with whitespace suffix', () => {
    expect(detectCloudSync({ name: 'OneDrive Personal' })).toBe('OneDrive');
  });

  it('detects iCloud Drive case-insensitively', () => {
    expect(detectCloudSync({ name: 'icloud drive' })).toBe('iCloud Drive');
  });

  it('returns null for unrecognized leaf', () => {
    expect(detectCloudSync({ name: 'Notes' })).toBeNull();
  });

  it('returns null for arbitrary names (best-effort, MEDIUM confidence per Pitfall 6)', () => {
    expect(detectCloudSync({ name: 'My Documents' })).toBeNull();
  });

  it('does NOT false-positive on substring "drive" alone', () => {
    expect(detectCloudSync({ name: 'Race Drive Notes' })).toBeNull();
  });

  it('does NOT false-positive on substring "box" alone', () => {
    expect(detectCloudSync({ name: 'Toolbox' })).toBeNull();
  });
});
