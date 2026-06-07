// src/lib/utils/delay.ts
//
// Shared `delay(ms)` helper. Created for quick-260524-ve3 (Obsidian
// FSA-write → obsidian://open race): the post-FSA-write code paths need to
// yield ~250 ms for Obsidian's chokidar/fsevents vault watcher to index a
// freshly-written .md BEFORE we dispatch obsidian://open?file=<savedAs>,
// which is an INDEX lookup (Obsidian queries its internal index, NOT a
// fresh filesystem scan).
//
// Use sparingly. The ONLY current callers are the two long-clip-with-vault
// dispatchers in entrypoints/popup/components/ClipTab.tsx and
// entrypoints/background/contextMenus.ts. Do NOT add this to other
// obsidian:// dispatch sites — short-clip and Re-open paths don't write a
// fresh file and have nothing to race against.

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
