// src/lib/destinations/obsidianThreshold.ts
//
// CONTEXT.md D-08: 8000-char URI cap for the obsidian:// fallback decision
// tree. Conservative vs Windows ShellExecute (~2KB-32KB worst case across
// versions); generous vs the typical short clip. Locked at 8000 by the user;
// do NOT auto-tune.
//
// RESEARCH.md §Pattern 6 (lines 767-786) and §Obsidian URI Scheme & Char
// Limits (lines 1016-1036) — measure the FULL encoded URI length, not just
// raw content. The encoding step is where the threat lives:
//   - `&` → `%26` (×3 expansion)
//   - newline → `%0A` (×3 expansion)
//   - any non-ASCII byte → `%XX%XX` (×3-9 expansion)
// Falling back too early is a UX cost; falling back too late means the OS
// truncates the URI mid-content and Obsidian creates a corrupt note.
//
// T-OBSIDIAN-01 mitigation: shouldFallback's encoding probe is the same
// encoding that buildObsidianDispatch uses, so they cannot disagree about
// whether a payload fits.

export const OBSIDIAN_URI_LIMIT = 8000;

export function shouldFallback(content: string, vault?: string, file?: string): boolean {
  // Build the worst-case 'short-path' URI shape and measure its encoded length.
  // The actual buildObsidianDispatch may emit a slightly different layout, but
  // every variant is bounded by this probe — content+vault+file dominate the
  // size, and the literal prefix is ~36 chars regardless.
  const v = encodeURIComponent(vault ?? '');
  const f = encodeURIComponent(file ?? '');
  const c = encodeURIComponent(content);
  const probe = `obsidian://new?vault=${v}&file=${f}&content=${c}`;
  return probe.length > OBSIDIAN_URI_LIMIT;
}
