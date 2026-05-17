// src/lib/destinations/obsidian.ts
//
// D-08 (CONTEXT.md) decision tree — three URI variants:
//
//   1. content ≤ 8k chars            → obsidian://new?file=…&vault=…&content=…
//   2. content > 8k + FSA configured → obsidian://open?file=<fsaSavedPath>&vault=…
//      (the SW-side flow has already written the .md to the vault; this URI
//      just opens the saved file in Obsidian)
//   3. content > 8k + no FSA         → obsidian://advanced-uri?clipboard=true
//      (caller must write the markdown to the system clipboard before
//      navigating; needsClipboardWrite=true signals that obligation)
//
// T-OBSIDIAN-01 mitigation: every dynamic URI segment passes through
// `encodeURIComponent`. Round-trip verified by `__tests__/destinations/
// obsidian.test.ts` — `new URL(result.uri).searchParams.get(k)` decodes back
// to the original input for every key.
//
// RESEARCH.md §Pattern 6 (lines 788-823) — adapted from obsidian-clipper's
// `obsidian-note-creator.ts` (MIT). Defensive change vs the reference impl:
// when fsaConfigured=true but fsaSavedPath is undefined (caller signaled
// FSA but the write hasn't completed), we fall through to clipboard mode
// rather than emit `obsidian://open?file=undefined`.

import { shouldFallback } from './obsidianThreshold';

export interface ObsidianDispatch {
  /** The fully-encoded obsidian:// URI to navigate to. */
  uri: string;
  /**
   * True iff the caller must write `content` to the system clipboard BEFORE
   * navigating to `uri` (i.e. the Advanced URI clipboard mode path).
   */
  needsClipboardWrite: boolean;
  /**
   * Discriminator for downstream toast/log copy:
   *   - 'short'             → primary path, content embedded in URI
   *   - 'fsa-fallback'      → file already written to vault; URI opens it
   *   - 'clipboard-fallback'→ Advanced URI plugin clipboard mode required
   */
  message: 'short' | 'fsa-fallback' | 'clipboard-fallback';
}

export interface DispatchOpts {
  /** The full markdown body (YAML + content). */
  content: string;
  /** Obsidian vault name. Optional — Obsidian falls back to the active vault. */
  vault?: string;
  /**
   * Vault-relative target path, slash-separated, NO leading slash.
   * Example: 'Clippings/My Article'.
   */
  file?: string;
  /** True when a vault folder is configured and the .md was/will be FSA-written. */
  fsaConfigured: boolean;
  /**
   * The vault-relative path of the FSA-written file. REQUIRED for the
   * fsa-fallback path; undefined falls back to clipboard mode even when
   * fsaConfigured=true.
   */
  fsaSavedPath?: string;
}

export function buildObsidianDispatch(opts: DispatchOpts): ObsidianDispatch {
  const { content, vault, file, fsaConfigured, fsaSavedPath } = opts;

  if (!shouldFallback(content, vault, file)) {
    const v = vault ? `&vault=${encodeURIComponent(vault)}` : '';
    const f = file ? encodeURIComponent(file) : '';
    const c = encodeURIComponent(content);
    return {
      uri: `obsidian://new?file=${f}${v}&content=${c}`,
      needsClipboardWrite: false,
      message: 'short',
    };
  }

  if (fsaConfigured && fsaSavedPath) {
    const v = vault ? `&vault=${encodeURIComponent(vault)}` : '';
    return {
      uri: `obsidian://open?file=${encodeURIComponent(fsaSavedPath)}${v}`,
      needsClipboardWrite: false,
      message: 'fsa-fallback',
    };
  }

  // Long clip + no FSA (or FSA without a saved path) → Advanced URI clipboard
  // mode. Per CONTEXT.md A1 in Assumptions Log, this requires the Obsidian
  // Advanced URI plugin; the popup toast must inform the user.
  const v = vault ? `&vault=${encodeURIComponent(vault)}` : '';
  const f = file ? encodeURIComponent(file) : '';
  return {
    uri: `obsidian://advanced-uri?clipboard=true&filepath=${f}${v}`,
    needsClipboardWrite: true,
    message: 'clipboard-fallback',
  };
}
