// src/lib/destinations/obsidian.ts
//
// D-08 (CONTEXT.md) decision tree — two URI variants:
//
//   1. content ≤ 8k chars            → obsidian://new?file=…&vault=…&content=…
//   2. content > 8k + FSA configured → obsidian://open?file=<fsaSavedPath>&vault=…
//      (caller has already written the .md to the vault; this URI just
//      opens the saved file)
//
// Removed: the legacy plugin-clipboard fallback (the "path 3" variant)
// silently required the Vinzent03/obsidian Advanced URI community plugin —
// without it, Obsidian throws "unrecognized URI action: advanced uri" and
// the clip lands in the clipboard with no notification. Violates DEST-04's
// "without requiring any plugin" promise (quick task 260524-t0q).
//
// Caller obligations: when invoked with (content>8k && !fsaConfigured),
// throws. Callers MUST decide between paths BEFORE invoking — popup uses
// a direct `shouldFallback()` probe at the call site to branch (and
// prompts the directory picker on the long branch); SW does the same and
// downgrades to Download when no vault exists (no picker reachable from
// SW context).
//
// T-OBSIDIAN-01 mitigation unchanged: every dynamic URI segment passes
// through `encodeURIComponent`. Round-trip verified by
// `__tests__/destinations/obsidian.test.ts`.

import { shouldFallback } from './obsidianThreshold';
import { sanitizeFilename } from '@/lib/utils/filename';

// obsidian-opens-nothing-shown (2026-06-20): the `file=` value handed to
// obsidian://new becomes the note's filename verbatim after Obsidian
// percent-decodes it. A raw page title containing OS/Obsidian-illegal
// filename chars (`: | * ? " < >` etc.) yields a syntactically-valid URI
// that decodes to an illegal note name — Obsidian launches/focuses and
// then SILENTLY declines to create the note. Every other destination
// (Download, vault save) already routes the title through sanitizeFilename;
// the short-clip Obsidian path was the one sink that skipped it.
//
// We sanitize PER PATH SEGMENT so intentional subfolder separators
// (`Clippings/My Article`) survive while each leaf is made a legal note
// name. sanitizeFilename itself strips `/`, so splitting first is required.
function sanitizeObsidianFile(file: string): string {
  return file
    .split('/')
    .map((seg) => sanitizeFilename(seg))
    .join('/');
}

export interface ObsidianDispatch {
  /** The fully-encoded obsidian:// URI to navigate to. */
  uri: string;
  /** Always false after quick-260524-t0q (no more plugin-clipboard path).
   *  Retained for interface stability; remove in a future cleanup. */
  needsClipboardWrite: boolean;
  /**
   * Discriminator for downstream toast/log copy:
   *   - 'short'        → primary path, content embedded in URI
   *   - 'fsa-fallback' → file already written to vault; URI opens it
   */
  message: 'short' | 'fsa-fallback';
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
   * fsa-fallback path; calling the builder without it on a long clip
   * throws (caller-contract violation).
   */
  fsaSavedPath?: string;
  /**
   * obsidian-opens-nothing-shown CYCLE-2 / Fix B: force the
   * obsidian://open?file=<fsaSavedPath> path regardless of content size.
   * The popup now FSA-writes EVERY clip (short and long) to the vault
   * before dispatching, so the note is always an already-existing file to
   * open — never a create-via-obsidian://new action. When set, the size
   * probe is bypassed and fsaConfigured + fsaSavedPath are required.
   */
  forceOpen?: boolean;
}

export function buildObsidianDispatch(opts: DispatchOpts): ObsidianDispatch {
  const { content, vault, file, fsaConfigured, fsaSavedPath, forceOpen } = opts;

  if (!forceOpen && !shouldFallback(content, vault, file)) {
    const v = vault ? `&vault=${encodeURIComponent(vault)}` : '';
    // Sanitize the note name per-segment BEFORE encoding (see
    // sanitizeObsidianFile note above). This is the obsidian://new "create"
    // path, so an illegal decoded filename is the difference between a note
    // being created vs Obsidian silently no-op-ing.
    const f = file ? encodeURIComponent(sanitizeObsidianFile(file)) : '';
    const c = encodeURIComponent(content);
    return {
      uri: `obsidian://new?file=${f}${v}&content=${c}`,
      needsClipboardWrite: false,
      message: 'short',
    };
  }

  // Long-clip path: the caller MUST have a configured FSA vault AND
  // MUST have already written the .md to it (saved path threaded back).
  // Caller-contract violation: pop a loud error so the bug shows up in
  // tests rather than silently dispatching a broken URI. Production
  // call sites (ClipTab.handleObsidian, contextMenus.ts) GUARANTEE the
  // precondition by branching on `shouldFallback()` BEFORE invoking
  // this builder.
  if (!fsaConfigured || !fsaSavedPath) {
    throw new Error(
      'buildObsidianDispatch: long content requires fsaConfigured + fsaSavedPath. ' +
        'Caller must run the picker dance + SAVE_TO_VAULT before invoking the long-clip path. ' +
        'See ClipTab.handleObsidian or contextMenus.ts dispatchClip "obsidian" branch.',
    );
  }

  const v = vault ? `&vault=${encodeURIComponent(vault)}` : '';
  return {
    uri: `obsidian://open?file=${encodeURIComponent(fsaSavedPath)}${v}`,
    needsClipboardWrite: false,
    message: 'fsa-fallback',
  };
}

/**
 * P2 Firefox (quick-261031-3nw): the long-clip route when there is no folder
 * vault to write the note into. The caller puts the Markdown on the clipboard
 * first; Obsidian's core `new` action reads it from there (`clipboard`:
 * "use the contents of the clipboard instead of specifying content",
 * obsidian.md/help/Extending+Obsidian/Obsidian+URI). No plugin needed.
 */
export function buildObsidianClipboardUri(file?: string): string {
  const f = file ? encodeURIComponent(sanitizeObsidianFile(file)) : '';
  return `obsidian://new?file=${f}&clipboard`;
}
