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
