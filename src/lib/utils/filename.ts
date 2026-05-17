// src/lib/utils/filename.ts
// RESEARCH.md §Security Action Item 1 (lines 985-987) — T-1-01 mitigation.
// Sanitizes a raw page title for safe use as a local filesystem filename.
//
// Rules:
//   - Strip OS-unsafe characters: / \ : * ? " < > |
//   - Strip null byte (0x00) and ASCII control chars (0x01-0x1f)
//   - Collapse `..` (path-traversal) sequences to single `.`
//   - Strip leading/trailing dots and spaces
//   - Truncate to 200 characters
//   - Reject Windows reserved names (CON, PRN, AUX, NUL, COM1-9, LPT1-9 — case-insensitive)
//   - Return 'clipped-page' as a safe fallback when input sanitizes to empty
//     or to all-dashes (e.g. '////' → '----')

const WINDOWS_RESERVED = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const UNSAFE_CHARS = /[/\\:*?"<>|\x00-\x1f]/g;

export function sanitizeFilename(raw: string): string {
  let name = raw
    .replace(UNSAFE_CHARS, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 200)
    .trim();

  // Fallback covers: empty after sanitization, all-dashes (input was all unsafe
  // chars), or Windows reserved name.
  if (!name || /^-+$/.test(name) || WINDOWS_RESERVED.test(name)) {
    name = 'clipped-page';
  }

  return name;
}
