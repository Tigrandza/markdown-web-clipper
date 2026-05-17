// src/lib/images/filename.ts
//
// RESEARCH §Pattern 9 lines 924-942. Image filename inferrer:
//   - parse URL, take last non-empty path segment as the stem
//   - drop the URL-side extension (we always append the caller-supplied `ext`,
//     because the caller has already inferred MIME from Content-Type and we
//     want the final extension to match the actual bytes — D-29)
//   - URL-decode the stem (handles `my%20photo` → `my photo`)
//   - run through Phase 1 sanitizeFilename (D-14 mandates reuse — strips
//     OS-unsafe chars, collapses `..`, handles Windows reserved names)
//   - if the sanitizer falls back to its 'clipped-page' sentinel OR yields
//     empty, substitute `image-${indexInDoc + 1}` (deterministic, source-order
//     numbering)
//
// Collision suffixing (D-29: `-1`, `-2`, …) is the caller's responsibility
// (`uniquifyName` lands in plan 02-04 / Pattern 10 in RESEARCH lines 944-972).

import { sanitizeFilename } from '@/lib/utils/filename';

export function imageFilenameFor(url: string, ext: string, indexInDoc: number): string {
  let stem = '';
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop() ?? '';
    stem = last.replace(/\.[^.]+$/, '');
    stem = decodeURIComponent(stem);
  } catch {
    // URL parse failure → fall through with stem='' so the fallback fires.
  }
  stem = sanitizeFilename(stem);
  // sanitizeFilename returns 'clipped-page' for empty/all-unsafe; treat as
  // "no usable stem" and use the index-based fallback for image filenames.
  if (!stem || stem === 'clipped-page') {
    stem = `image-${indexInDoc + 1}`;
  }
  return `${stem}${ext}`;
}
