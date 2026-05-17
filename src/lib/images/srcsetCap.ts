// src/lib/images/srcsetCap.ts
//
// D-33 srcset cap rule for resolving a single URL out of a `srcset` attribute:
//   - Width-descriptor variants (`<url> Nw`): pick the highest variant ≤ capPx.
//     If every candidate is > capPx, pick the smallest > capPx (better than
//     dropping the image entirely).
//   - Density-descriptor variants (`<url> Nx`) without width info: pick the
//     highest density (best-effort fallback when sites omit `Nw` descriptors;
//     density doesn't pixel-map cleanly without the viewport, so we lean
//     toward "show the higher-resolution asset").
//   - Mixed / single-candidate / malformed inputs: pick what we have.
//
// This is the cap-aware variant of the simpler "first-of-srcset" fallback in
// resolveCanonicalSrc.ts. The two functions are intentionally separate: the
// canonical-src resolver runs at extraction time on every <img>; the
// cap-aware picker runs when we KNOW we want to substitute the chosen URL
// (e.g., during the image-rule stage in plan 02-05).

interface Candidate {
  url: string;
  desc: string;
}

export function pickSrcsetVariant(srcset: string, capPx = 1500): string {
  if (!srcset.trim()) return '';

  const candidates: Candidate[] = srcset
    .split(',')
    .map((s) => {
      const parts = s.trim().split(/\s+/);
      return { url: parts[0] ?? '', desc: parts[1] ?? '' };
    })
    .filter((c) => c.url);

  if (candidates.length === 0) return '';
  if (candidates.length === 1) return candidates[0]!.url;

  // Width-descriptor branch (Nw)
  const widthCands = candidates
    .map((c) => ({ url: c.url, w: parseInt(c.desc.replace(/w$/, ''), 10) }))
    .filter((c) => Number.isFinite(c.w));

  if (widthCands.length > 0) {
    const underCap = widthCands
      .filter((c) => c.w <= capPx)
      .sort((a, b) => b.w - a.w);
    if (underCap.length > 0) return underCap[0]!.url;
    // D-33: every variant is over the cap → pick the smallest (closest-to-cap) one.
    return widthCands.sort((a, b) => a.w - b.w)[0]!.url;
  }

  // Density-descriptor fallback (Nx)
  const densityCands = candidates
    .map((c) => ({ url: c.url, x: parseFloat(c.desc.replace(/x$/, '')) }))
    .filter((c) => Number.isFinite(c.x))
    .sort((a, b) => b.x - a.x);
  if (densityCands.length > 0) return densityCands[0]!.url;

  // No usable descriptors anywhere → first candidate's URL.
  return candidates[0]!.url;
}
