// entrypoints/popup/components/SharedEditorCore.tsx
//
// quick-260519-p8a Task 1: the reusable editor surface, extracted VERBATIM
// from EditTab.tsx (render body + all Re-save handlers + the CodeMirror
// lazy-mount effect). The ONLY mechanical change vs. the prior EditTab body
// is the store import: `useClipperStore` now comes from '../storeContext'
// (a context-aware re-export with the SAME signatures, incl. the imperative
// `.getState()` statics the lazy-mount effect uses) so the SAME component
// renders byte-equivalently in the popup AND the new full-tab edit page.
// No logic edits. The popup wraps this in <ClipperStoreProvider> bound to
// its singleton store (EditTab.tsx) — behavior is unchanged there.
//
// ─── Original EditTab.tsx header (preserved verbatim for provenance) ───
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
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useClipperStore } from '../storeContext';
import { writeHandoff, type EditHandoffBuffer } from '@/lib/edit-handoff/handoff';
import { FrontmatterSection } from './FrontmatterSection';
import { StatusLine } from './StatusLine';
import { TokenFooter } from './TokenFooter';
import { useResaveDispatchers } from './useResaveDispatchers';

// Quick-260526-1ck Task 4b — the LABELS table + handleResaveVault/Copy/
// Download/Obsidian + isYamlValid + assembleMarkdown moved into the
// shared hook `useResaveDispatchers()` (entrypoints/popup/components/
// useResaveDispatchers.ts). SharedEditorCore consumes the hook; the new
// edit-page SaveRailCard (entrypoints/edit/App.tsx) also consumes it so
// both surfaces dispatch through the SAME handler chain (no copy-paste).

/**
 * Minimal subset of the CodeMirror 6 EditorView API we use after dynamic
 * import. The actual class comes from `codemirror` at runtime; we keep a
 * structural type here so the component file does not eagerly type-import
 * the heavy module (which would defeat code-splitting on slow paths).
 */
interface EditorViewLike {
  destroy(): void;
}

export function SharedEditorCore({
  showOpenInTab = false,
  layout = 'popup',
}: {
  /**
   * quick-260519-p8a Task 4: render the "Open in full tab" button. ONLY the
   * popup surface passes `true` (EditTab.tsx) — the edit page omits the prop
   * so the button is absent there (one-way handoff). Combined with
   * `editTabActive` for the actual gate (the editor only renders
   * meaningfully post-clip anyway).
   */
  showOpenInTab?: boolean;

  /**
   * Quick-260526-1ck Task 4a — composition seam between the popup's stacked
   * layout and the canvas's edit-page rail.
   *
   *   - `'popup'` (default): the historical body — FrontmatterSection,
   *     CodeMirror editor pane, StatusLine, inline Save button row, and
   *     TokenFooter all render inline. Popup behavior is byte-equivalent
   *     to the pre-260526-1ck implementation.
   *
   *   - `'rail'`: the edit-page hosts ITS OWN Cards for Frontmatter /
   *     Image mode / Destination / Save in a right rail (entrypoints/edit/
   *     App.tsx Task 4b). SharedEditorCore renders ONLY the CodeMirror
   *     editor pane. The rail Cards subscribe to the SAME ClipperStore via
   *     the Provider, so the Save action there dispatches the same
   *     handler chain SharedEditorCore would have. FrontmatterSection /
   *     inline Save row / TokenFooter are hidden — the rail owns those
   *     responsibilities.
   *
   * The popup mounts with the default (`'popup'`) and is unaffected by
   * the prop addition. Only entrypoints/edit/App.tsx passes `'rail'`.
   */
  layout?: 'popup' | 'rail';
} = {}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorViewRef = useRef<EditorViewLike | null>(null);
  const [ready, setReady] = useState(false);

  const editTabActive = useClipperStore((s) => s.editTabActive);

  // Quick-260526-1ck Task 4b — Re-save dispatcher hook. Replaces the prior
  // inline busy + handler closures. SaveRailCard (entrypoints/edit/App.tsx)
  // uses the SAME hook so both surfaces dispatch through one source of
  // truth. `busy` is forwarded to FrontmatterSection so the YAML editor
  // disables during in-flight saves (existing prop contract).
  const {
    busy,
    disabled: resaveDisabled,
    resave: handler,
    resaveLabel: label,
    resaveIcon: Icon,
  } = useResaveDispatchers();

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
          EditorView.theme({ '&': { height: '100%' }, '.cm-scroller': { overflow: 'auto' } }),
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

  // ── "Open in full tab" handler (popup-only) ──────────────────────────

  /**
   * quick-260519-p8a Task 4: hand the CURRENT clip buffer to a new full
   * browser tab. Click-driven (user activation is live) — but note no
   * user-activation-gated API is actually called here, only
   * chrome.storage.session + chrome.tabs.create (both fine post-await).
   *
   * Reads from getState() so the LIVE draft is captured, including any
   * unsaved CodeMirror / YAML edits. The session write MUST complete BEFORE
   * tabs.create so the edit page can read the key on mount.
   */
  async function handleOpenInTab() {
    try {
      const s = useClipperStore.getState();
      const buffer: EditHandoffBuffer = {
        // The store's mdDraft is `string | null`; coerce with `?? ''` since
        // the Task 2 schema's mdDraft is non-nullable and the button only
        // fires post-clip when it is populated.
        mdDraft: s.mdDraft ?? '',
        yamlDraft: s.yamlDraft,
        includeFrontmatter: s.includeFrontmatter,
        imageMode: s.imageMode,
        lastDestination: s.lastDestination,
        originalSavedFilename: s.originalSavedFilename,
        vault: { configured: s.vault.configured, name: s.vault.name },
        title: s.title,
      };
      const id = await writeHandoff(buffer);
      await chrome.tabs.create({
        url: chrome.runtime.getURL(('/edit.html?id=' + id) as never),
      });
      // The popup may close on blur once the new tab opens (ClipTab.tsx
      // documents popup-closes-on-blur) — fine; the handoff already
      // persisted to chrome.storage.session.
    } catch {
      toast.error(chrome.i18n.getMessage('toast_open_in_tab_failed'));
    }
  }

  // V1 (VERIFICATION.md): TooltipProvider wraps the Edit tab body so
  // FrontmatterSection's transitive ImageModeControl Tooltip primitives find
  // their context. Pre-fix, expanding the YAML pane threw "Tooltip must be
  // used within TooltipProvider" via React error boundary. Match ClipTab's
  // delayDuration={500} for behavioral consistency.
  //
  // Quick-260526-1ck Task 4a — `layout="rail"` hides the popup-only inline
  // sections (Frontmatter / Save row / TokenFooter). The edit-page renders
  // ONLY the CodeMirror pane here; its 320px right rail (entrypoints/edit/
  // App.tsx Task 4b) hosts the Frontmatter / Image mode / Destination /
  // Save Cards independently. Popup behavior is unchanged at the default
  // `layout="popup"`.
  return (
    <TooltipProvider delayDuration={500}>
      <div className="flex flex-col h-full gap-3 p-4">
        {/* zone E1 — collapsible Frontmatter section (popup only; rail owns its own). */}
        {layout === 'popup' && <FrontmatterSection busy={busy} />}

        {/* zone E2 — CodeMirror Markdown editor (lazy-loaded D-04).
            Rail mode uses flex-1 min-h-0 too — the rail Card around it
            already constrains the height via its parent flex column. */}
        <div
          ref={containerRef}
          className={`${showOpenInTab && layout === 'popup' ? 'h-[260px]' : 'flex-1 min-h-0'} border border-border rounded-md overflow-hidden bg-background-inset`}
        >
          {!ready && (
            <div className="text-xs text-muted-foreground text-center pt-8">
              {chrome.i18n.getMessage('ui_loading_editor')}
            </div>
          )}
        </div>

        {/* zone E3 — status line (only 'saving' state surfaces here).
            Rail mode renders StatusLine inside the SaveRailCard instead. */}
        {layout === 'popup' && <StatusLine />}

        {/* zone E4 — Re-save button (label/icon dynamic per D-03).
            quick-260524-jdq: when showOpenInTab is on (popup surface only),
            inline "Open in full tab" as an icon-only Button on the same h-8
            row so the popup Edit tab's bottom UI fits inside 460px without
            any flex-chain rework. Edit-page surface (showOpenInTab omitted)
            keeps the standalone w-full Re-save Button.
            Rail mode renders the Save button inside the SaveRailCard. */}
        {layout === 'popup' &&
          (showOpenInTab && editTabActive ? (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="shrink-0 h-8 px-3"
                aria-label={chrome.i18n.getMessage('ui_open_in_full_tab')}
                title={chrome.i18n.getMessage('ui_open_in_full_tab')}
                onClick={handleOpenInTab}
              >
                <ExternalLink className="h-4 w-4" />
              </Button>
              <Button
                type="button"
                variant="default"
                className="flex-1 h-8"
                disabled={resaveDisabled}
                onClick={handler}
              >
                <Icon className="mr-2 h-4 w-4" />
                {label}
              </Button>
            </div>
          ) : (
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
          ))}

        {/* zone E5 — token estimator footer (popup only; rail has no footer slot). */}
        {layout === 'popup' && <TokenFooter />}
      </div>
    </TooltipProvider>
  );
}
