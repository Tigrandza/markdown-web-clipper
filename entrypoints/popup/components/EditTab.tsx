// entrypoints/popup/components/EditTab.tsx
//
// UI-01 closes here: Edit tab activation. Phase 3 D-01..D-06 + D-21.
//
//   D-01  Post-clip review model — Re-save dispatches DIRECTLY using the
//         current mdDraft + yamlDraft from the store. No re-extract/convert.
//   D-02  editTabActive flips to true after the first successful clip in this
//         popup session (set in ClipTab destination handlers). Edit-tab is
//         disabled-trigger until then.
//   D-03  4 destination-aware Re-save semantics — vault overwrite, clipboard
//         re-copy, obsidian re-open, download as a NEW copy (Chrome's
//         conflictAction:'uniquify' adds -2/-3 suffix).
//   D-04  CodeMirror 6 lazy-loaded on first activation via dynamic
//         `import('codemirror')` so the ~280-320KB chunk stays out of the
//         popup main bundle. Bundle gate ≤1.8MB unpacked is the ship-blocker.
//   D-05  Same parseAndValidate / isYamlValid predicate as Clip tab gates the
//         Re-save button.
//   D-06  Token footer reuses Clip tab estimator; recompute is the store's
//         responsibility on every yamlDraft / markdown change.
//
// Layout per UI-SPEC §Layout — Popup Edit Tab (zones E1–E5):
//   E1 — Frontmatter section (collapsed by default; reuse Phase 2 component)
//   E2 — CodeMirror Markdown editor (lazy-mounted; flex-1 height)
//   E3 — Status line ("Saving…" only state used here)
//   E4 — Re-save button (full-width; label/icon dynamic per lastDestination)
//   E5 — Token estimator footer

import { useEffect, useRef, useState } from 'react';
import { Copy, Download, FolderOpen, Gem, FileCode2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useClipperStore } from '../store';
import { FrontmatterSection } from './FrontmatterSection';
import { StatusLine } from './StatusLine';
import { TokenFooter } from './TokenFooter';
import { parseAndValidate } from '@/lib/yaml/parse';
import {
  dispatchCopy,
  dispatchDownload,
  dispatchObsidian,
  dispatchVaultSave,
} from '@/lib/destinations/dispatch';
import { getActiveVault } from '@/lib/vault/store';
import { sanitizeFilename } from '@/lib/utils/filename';
import type { Destination } from '@/lib/destinations/lastUsed';
import type { ImageRef } from '@/lib/messages/types';

type ResaveKey = Destination;

// UI-SPEC §Re-save button (zone E4) — label table.
//
// Phase 4 plan-03 added 'gist' to the Destination union (D-05 batch +
// DEST-05 standalone single-clip). The Re-save handler for Gist is wired
// in Phase 4 plan-04 (popup Gist destination icon); until then the entry
// exists for type exhaustiveness and falls through to the download-style
// handler as a safe placeholder. Re-save semantics for a Gist clip are
// "POST a new gist with the edited content" — not destructive.
const LABELS: Record<ResaveKey, { icon: typeof FolderOpen; labelKey: string }> = {
  vault: { icon: FolderOpen, labelKey: 'ui_re_save_to_vault' },
  copy: { icon: Copy, labelKey: 'ui_re_copy' },
  obsidian: { icon: Gem, labelKey: 'ui_re_open_in_obsidian' },
  download: { icon: Download, labelKey: 'ui_save_new_copy' },
  gist: { icon: FileCode2, labelKey: 'ui_re_create_as_gist' },
};

/**
 * Minimal subset of the CodeMirror 6 EditorView API we use after dynamic
 * import. The actual class comes from `codemirror` at runtime; we keep a
 * structural type here so the component file does not eagerly type-import
 * the heavy module (which would defeat code-splitting on slow paths).
 */
interface EditorViewLike {
  destroy(): void;
}

export function EditTab() {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorViewRef = useRef<EditorViewLike | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  const editTabActive = useClipperStore((s) => s.editTabActive);
  const mdDraft = useClipperStore((s) => s.mdDraft);
  const setMdDraft = useClipperStore((s) => s.setMdDraft);
  const yamlDraft = useClipperStore((s) => s.yamlDraft);
  const includeFrontmatter = useClipperStore((s) => s.includeFrontmatter);
  const lastDestination = useClipperStore((s) => s.lastDestination);
  const originalSavedFilename = useClipperStore(
    (s) => s.originalSavedFilename,
  );
  const vault = useClipperStore((s) => s.vault);
  const imageMode = useClipperStore((s) => s.imageMode);
  const setStatus = useClipperStore((s) => s.setStatus);

  /**
   * D-05 / D-18: gate Re-save on YAML validity. Same predicate shape as
   * ClipTab's isYamlValid (intentional duplication so the two tabs evolve
   * independently — extracting to a hook is post-Phase-3 work).
   */
  function isYamlValid(): boolean {
    if (!includeFrontmatter) return true;
    if (yamlDraft.trim() === '') return true;
    return parseAndValidate(yamlDraft).ok;
  }

  // ── CodeMirror 6 lazy mount (D-04 + RESEARCH §Pattern 4) ──────────────
  //
  // The effect runs once per editTabActive flip. mdDraft is intentionally
  // NOT a dep — we seed the initial doc on mount and let the store-write
  // updateListener round-trip subsequent edits. Adding mdDraft to deps
  // would remount the editor on every keystroke (state-set cycle).
  //
  // RESEARCH Pitfall 5 mitigation: cleanup explicitly calls view.destroy()
  // so tab switches do not leak EditorView DOM nodes / listeners.
  useEffect(() => {
    if (!editTabActive) return;

    let cancelled = false;

    async function mount() {
      // Code-split point: each `import()` lands in its own chunk under
      // .output/chrome-mv3/chunks/ — verified post-build via
      // `pnpm check:bundle` and `ls .output/chrome-mv3/chunks/`.
      //
      // Bundle-budget note: we do NOT pull in `basicSetup` from
      // `codemirror`. basicSetup transitively imports @codemirror/search,
      // @codemirror/autocomplete, and @codemirror/lint — those three
      // alone push the unpacked total over the 1.8MB CI gate.
      //
      // We also do NOT pull in `@codemirror/lang-markdown` — its own
      // dependency tree (@codemirror/autocomplete, @codemirror/lang-html,
      // @codemirror/language with the Lezer highlighter, plus the
      // @lezer/markdown grammar tables) adds ~400KB across the popup's
      // dynamic chunks and pushes the unpacked total over 1.8MB.
      //
      // Trade-off: the Edit-tab editor renders Markdown as plain
      // monospace with line wrapping, undo/redo, and the standard text
      // editing keymap — but no syntax-color highlighting of headings /
      // emphasis / fences. The Re-save semantics + the YAML frontmatter
      // section + the token footer are unchanged. Users who want
      // highlighted Markdown live in their downstream tool (Obsidian,
      // VS Code, etc.) — Phase 3 closes UI-01 by activating the editor
      // surface; richer grammar is a v1.1 candidate (track via
      // SUMMARY.md "Bundle gate trade-off" note).
      const [
        { EditorView, keymap },
        { EditorState },
        { history, defaultKeymap, historyKeymap },
      ] = await Promise.all([
        import('@codemirror/view'),
        import('@codemirror/state'),
        import('@codemirror/commands'),
      ]);
      if (cancelled || !containerRef.current) return;

      // Read the initial doc directly from the store (avoids the closure
      // capturing a stale mdDraft from the render that scheduled the
      // effect — matches ClipTab's getState() write idiom).
      const initialDoc = useClipperStore.getState().mdDraft ?? '';

      const state = EditorState.create({
        doc: initialDoc,
        extensions: [
          history(),
          EditorView.lineWrapping,
          keymap.of([...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              useClipperStore.getState().setMdDraft(u.state.doc.toString());
            }
          }),
        ],
      });
      const view = new EditorView({ state, parent: containerRef.current });
      editorViewRef.current = view;
      setReady(true);
    }
    void mount();

    return () => {
      cancelled = true;
      editorViewRef.current?.destroy();
      editorViewRef.current = null;
      setReady(false);
    };
  }, [editTabActive]);

  // ── Re-save assembly + handlers ───────────────────────────────────────

  /** Mirror of ClipTab.assembleMarkdown — body is YAML-prefixed when on. */
  function assembleMarkdown(body: string): string {
    if (!includeFrontmatter || yamlDraft.trim() === '') return body;
    return `${yamlDraft}\n${body}`;
  }

  /**
   * Edit-tab vault re-save runs the SAME gesture-bound permission dance
   * the Clip-tab vault save uses (advisor #2): the Re-save click is the
   * activation source; queryPermission → conditional requestPermission
   * gives us a granted handle inside the same synchronous call chain.
   *
   * If there is no active vault (rare — store says vault.configured but
   * IDB row missing), the user is told to re-pick rather than silently
   * failing. The plan's "must reset by re-clipping" toast in this branch
   * is preserved because the popup-store originalSavedFilename only
   * survives within a popup session.
   */
  async function handleResaveVault() {
    if (!isYamlValid() || !mdDraft) return;
    if (!vault.configured || !originalSavedFilename) {
      toast.error(chrome.i18n.getMessage('toast_original_fsa_save_not_found'));
      return;
    }
    setBusy(true);
    setStatus({ kind: 'saving' });
    try {
      const row = await getActiveVault();
      if (!row) {
        toast.error(chrome.i18n.getMessage('toast_vault_not_configured'));
        return;
      }
      // queryPermission requires no activation; requestPermission consumes
      // it. Both are bound to this click chain — no cross-context awaits
      // before them have dropped activation.
      const state = await row.handle.queryPermission({ mode: 'readwrite' });
      if (state !== 'granted') {
        const result = await row.handle.requestPermission({
          mode: 'readwrite',
        });
        if (result !== 'granted') {
          toast.error(chrome.i18n.getMessage('toast_vault_access_denied'));
          return;
        }
      }

      const md = assembleMarkdown(mdDraft);
      const res = await dispatchVaultSave({
        markdown: md,
        title: '',
        filename: originalSavedFilename,
        vaultId: row.id,
        imageMode,
        // images:[] is the Re-save contract. saveToVault's overwriteExact
        // path skips orphan cleanup and image writes when this is empty —
        // existing attachments survive.
        images: [] as ImageRef[],
      });
      if (!res.ok) {
        toast.error(
          res.error?.message ?? chrome.i18n.getMessage('toast_re_save_failed'),
        );
        return;
      }
      setStatus({ kind: 'success' });
      toast.success(
        chrome.i18n.getMessage('toast_re_saved_as', [
          res.filename ?? originalSavedFilename,
        ]),
      );
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : chrome.i18n.getMessage('toast_re_save_failed'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleResaveCopy() {
    if (!isYamlValid() || !mdDraft) return;
    setBusy(true);
    setStatus({ kind: 'saving' });
    try {
      const md = assembleMarkdown(mdDraft);
      const res = await dispatchCopy(md);
      if (!res.ok) {
        toast.error(
          res.error?.message ?? chrome.i18n.getMessage('toast_copy_failed'),
        );
        return;
      }
      setStatus({ kind: 'success' });
      toast.success(chrome.i18n.getMessage('toast_re_copied_to_clipboard'));
    } finally {
      setBusy(false);
    }
  }

  async function handleResaveDownload() {
    if (!isYamlValid() || !mdDraft) return;
    setBusy(true);
    setStatus({ kind: 'saving' });
    try {
      const md = assembleMarkdown(mdDraft);
      // D-03 "Save new copy": Chrome's conflictAction:'uniquify' will
      // append -2/-3 if the original filename collides on disk. The
      // background DOWNLOAD_MARKDOWN handler accepts a raw stem; strip
      // the .md extension if originalSavedFilename happens to be a
      // vault-relative path with the suffix.
      let stem = originalSavedFilename ?? 'clipped-page';
      if (stem.startsWith('Clippings/')) stem = stem.slice('Clippings/'.length);
      if (stem.endsWith('.md')) stem = stem.slice(0, -3);
      stem = sanitizeFilename(stem);
      const res = await dispatchDownload({ markdown: md, filename: stem });
      if (!res.ok) {
        toast.error(
          res.error?.message ?? chrome.i18n.getMessage('toast_download_failed'),
        );
        return;
      }
      setStatus({ kind: 'success' });
      toast.success(
        chrome.i18n.getMessage('toast_saved_new_copy', [
          res.filename ? ` as ${res.filename}.md` : '',
        ]),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleResaveObsidian() {
    if (!isYamlValid() || !mdDraft) return;
    setBusy(true);
    setStatus({ kind: 'saving' });
    try {
      // Re-emit obsidian://open?file=<originalSavedFilename>. The Phase 2
      // buildObsidianDispatch helper covers the long/short/FSA-fallback
      // size-tree at first-clip time; for Re-save we are RE-OPENING a
      // known-saved file, so the simple `open?file=` URI is the correct
      // shape (advisor concurred).
      //
      // KEEP the `Clippings/` prefix — Phase 2's first-clip path passes
      // the full vault-relative path (e.g. `Clippings/Article.md`) to
      // obsidian://open. Stripping the prefix would change the URI
      // semantics from "exact path open" to "vault-wide name search",
      // which opens the wrong note when two folders contain a file by
      // the same leaf. Strip ONLY the .md extension (Obsidian convention).
      let file = originalSavedFilename ?? 'clipped-page';
      if (file.endsWith('.md')) file = file.slice(0, -3);
      const uri = `obsidian://open?file=${encodeURIComponent(file)}`;
      const res = await dispatchObsidian(uri);
      if (!res.ok) {
        toast.error(
          res.error?.message ??
            chrome.i18n.getMessage('toast_obsidian_open_failed'),
        );
        return;
      }
      setStatus({ kind: 'success' });
      toast.success(chrome.i18n.getMessage('toast_re_opened_in_obsidian'));
    } finally {
      setBusy(false);
    }
  }

  // Pick handler + label by lastDestination. Default to download when
  // unknown (e.g. a Phase 1/2 popup that didn't yet record one).
  const activeKey: ResaveKey = lastDestination ?? 'download';
  const { icon: Icon, labelKey } = LABELS[activeKey];
  const label = chrome.i18n.getMessage(labelKey);
  const handler =
    activeKey === 'vault'
      ? handleResaveVault
      : activeKey === 'copy'
        ? handleResaveCopy
        : activeKey === 'obsidian'
          ? handleResaveObsidian
          : handleResaveDownload;

  const resaveDisabled = busy || !isYamlValid() || !mdDraft;

  // V1 (VERIFICATION.md): TooltipProvider wraps the Edit tab body so
  // FrontmatterSection's transitive ImageModeControl Tooltip primitives find
  // their context. Pre-fix, expanding the YAML pane threw "Tooltip must be
  // used within TooltipProvider" via React error boundary. Match ClipTab's
  // delayDuration={500} for behavioral consistency.
  return (
    <TooltipProvider delayDuration={500}>
      <div className="flex flex-col h-full gap-3 p-4">
        {/* zone E1 — collapsible Frontmatter section (Phase 2 reuse, D-15) */}
        <FrontmatterSection busy={busy} />

        {/* zone E2 — CodeMirror Markdown editor (lazy-loaded D-04) */}
        <div
          ref={containerRef}
          className="flex-1 min-h-0 border border-zinc-200 dark:border-zinc-800 rounded overflow-hidden"
        >
          {!ready && (
            <div className="text-xs text-zinc-400 text-center pt-8">
              {chrome.i18n.getMessage('ui_loading_editor')}
            </div>
          )}
        </div>

        {/* zone E3 — status line (only 'saving' state surfaces here) */}
        <StatusLine />

        {/* zone E4 — Re-save button (label/icon dynamic per D-03) */}
        <Button
          type="button"
          variant="default"
          className="w-full h-8"
          disabled={resaveDisabled}
          onClick={handler}
        >
          <Icon className="mr-2 h-4 w-4" />
          {label}
        </Button>

        {/* zone E5 — token estimator footer (Phase 2 reuse, D-06) */}
        <TokenFooter />
      </div>
    </TooltipProvider>
  );
}
