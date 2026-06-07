// entrypoints/edit/App.tsx
//
// quick-260519-p8a Task 3 — the "Edit in a full tab" surface.
//
// A roomy full browser tab (the 300x460 popup closes on blur and is cramped
// for long Markdown). On mount it consumes the ONE-TIME chrome.storage.session
// handoff written by the popup's "Open in full tab" button, hydrates an
// ISOLATED store (NOT the popup singleton), and renders the SAME
// SharedEditorCore the popup uses — so the free Re-save destinations
// (download / copy / vault / obsidian) flow through the unchanged dispatch
// layer identically. A missing/expired key renders a friendly empty state
// with NO crash, NO editor mount, NO store created.
//
// Quick-260526-1ck Task 4a + 4b — canvas-fidelity rebuild
// (.design/project/edit.jsx lines 9-127):
//   - 56px top bar (Task 4a) with BrandMark + title input + Close-tab
//   - 320px right rail (Task 4b) with 4 Cards: Frontmatter / Image mode /
//     Destination / Save. The rail Cards consume the SAME ClipperStore via
//     the Provider and dispatch through the shared useResaveDispatchers
//     hook (single source of truth with SharedEditorCore).
//
// WXT auto-discovers entrypoints/edit/index.html — no wxt.config.ts /
// manifest entry needed.

import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowRight,
  Ban,
  Copy as CopyIcon,
  Download as DownloadIcon,
  FileText,
  FolderOpen,
  Gem,
  Link as LinkIcon,
} from 'lucide-react';
import { Toaster } from '@/components/ui/sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { BrandMark } from '@/components/BrandMark';
import { ClipperStoreProvider, useClipperStore } from '../popup/storeContext';
import { createClipperStore, type ClipperStoreApi } from '../popup/store';
import { SharedEditorCore } from '../popup/components/SharedEditorCore';
import { StatusLine } from '../popup/components/StatusLine';
import { useResaveDispatchers } from '../popup/components/useResaveDispatchers';
import { readAndConsumeHandoff } from '@/lib/edit-handoff/handoff';
import type { ImageMode } from '@/lib/messages/types';
import type { Destination } from '@/lib/destinations/lastUsed';

type LoadState =
  | { phase: 'loading' }
  | { phase: 'missing' }
  | { phase: 'ready'; store: ClipperStoreApi };

export default function App() {
  const [state, setState] = useState<LoadState>({ phase: 'loading' });

  // Mount-only: parse ?id → consume the one-time session handoff → hydrate
  // an isolated store. A missing id, a missing/expired key, OR a corrupt
  // buffer all resolve to the friendly empty state (no editor, no store).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const id = new URLSearchParams(window.location.search).get('id');
      if (!id) {
        if (!cancelled) setState({ phase: 'missing' });
        return;
      }
      const buf = await readAndConsumeHandoff(id);
      if (cancelled) return;
      if (!buf) {
        setState({ phase: 'missing' });
        return;
      }

      // Isolated store — NOT the popup singleton. Each edit tab is its own
      // document/process so a module-scoped store would be wrong here.
      const store = createClipperStore();
      const s = store.getState();

      // Hydration ordering: setResult FIRST so `markdown` + `title` seed and
      // recomputeTokens runs (tokenCount non-null). setResult also sets
      // status:'success' — terminal/non-blocking (StatusLine renders null
      // for 'success', acceptable). buf.mdDraft is a non-nullable string
      // (Task 2 schema) — no `??` coalesce needed.
      s.setResult(buf.mdDraft, buf.title, false);
      s.setMdDraft(buf.mdDraft);
      // setYamlDraft also recomputes tokens + sets yamlEdited — acceptable,
      // it matches a user-typed draft.
      s.setYamlDraft(buf.yamlDraft);
      s.setImageMode(buf.imageMode);
      s.setLastDestination(buf.lastDestination);
      s.setOriginalSavedFilename(buf.originalSavedFilename);
      s.setVault(buf.vault);
      s.setTitle(buf.title);
      // includeFrontmatter defaults to true in the store; toggle only flips.
      // Call it once IFF the desired value differs from the default.
      if (buf.includeFrontmatter === false) s.toggleIncludeFrontmatter();
      // Flip editTabActive LAST so SharedEditorCore's editTabActive gate +
      // CodeMirror lazy-mount effect run on this surface.
      s.setEditTabActive(true);

      setState({ phase: 'ready', store });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="min-h-screen h-screen flex flex-col bg-background text-foreground">
      {state.phase === 'loading' && (
        <main className="flex-1 flex items-center justify-center">
          <p className="text-sm text-muted-foreground">
            {chrome.i18n.getMessage('ui_loading_editor')}
          </p>
        </main>
      )}

      {state.phase === 'missing' && (
        <main className="flex-1 flex items-center justify-center px-8">
          <div className="rounded-lg border border-border bg-card p-8 text-center space-y-2 max-w-md">
            {/* Decorative illustration — canvas .design/project/edit.jsx:168-190.
                aria-hidden because the heading + body below carry all the
                semantic load; the mock-windows are pure affordance. */}
            <div
              aria-hidden="true"
              className="mb-6 flex items-center justify-center gap-3.5 opacity-55"
            >
              <div className="flex h-[88px] w-[60px] flex-col gap-[3px] rounded-md border border-border bg-background-subtle p-1.5">
                <div className="h-2 rounded-sm bg-border" />
                <div className="h-1.5 w-4/5 rounded-sm bg-border-faint" />
                <div className="h-1.5 w-3/5 rounded-sm bg-border-faint" />
                <div className="flex-1" />
                <div className="h-1.5 rounded-sm bg-border-faint" />
              </div>
              <ArrowRight className="h-5 w-5 text-foreground-faint" />
              <div className="flex h-16 w-[110px] flex-col gap-1 rounded-md border border-border bg-background-subtle p-2">
                <div className="flex gap-[3px]">
                  <div className="h-1 flex-1 rounded-sm bg-border" />
                  <div className="h-1 flex-1 rounded-sm bg-border-faint" />
                </div>
                <div className="flex-1 rounded-sm bg-border-faint" />
              </div>
            </div>
            <h2 className="text-base font-semibold text-foreground-strong">
              {chrome.i18n.getMessage('ui_edit_page_expired_title')}
            </h2>
            <p className="text-sm text-muted-foreground">
              {chrome.i18n.getMessage('ui_edit_page_expired_body')}
            </p>
          </div>
        </main>
      )}

      {state.phase === 'ready' && (
        <ClipperStoreProvider store={state.store}>
          <EditShell />
        </ClipperStoreProvider>
      )}

      <Toaster />
    </div>
  );
}

// `EditShell` renders inside the ClipperStoreProvider so its hooks
// (useClipperStore for title, the rail Cards' state slices) subscribe to
// the hydrated edit-page store.
function EditShell() {
  const title = useClipperStore((s) => s.title);
  const setTitle = useClipperStore((s) => s.setTitle);
  // Source URL is intentionally absent from the EditHandoffBuffer schema
  // today (see src/lib/edit-handoff/handoff.ts). Rendering an empty string
  // keeps the slot truthful — a follow-on quick task can add URL persistence
  // to the handoff if user feedback warrants. Per the canvas the URL is
  // optional decoration; the title input carries the load-bearing context.
  const sourceUrl = '';

  function handleClose() {
    window.close();
  }

  return (
    <>
      {/* Top bar — canvas .design/project/edit.jsx lines 13-30.
          h-14 = 56px; px-6 = 24px; border-b; bg-card; gap-4 = 16px. */}
      <header className="h-14 px-6 border-b border-border bg-card flex items-center gap-4 flex-shrink-0">
        <BrandMark size={20} title="Clipper" />
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="flex-1 min-w-0 bg-transparent border-none outline-none text-xl font-semibold text-foreground-strong tracking-tight focus-visible:ring-0"
          aria-label={chrome.i18n.getMessage('ui_edit_title_input_aria')}
        />
        {sourceUrl && (
          <span
            className="font-mono text-xs text-foreground-faint truncate max-w-[280px]"
            title={sourceUrl}
          >
            {sourceUrl}
          </span>
        )}
        <Button variant="outline" onClick={handleClose}>
          {chrome.i18n.getMessage('ui_edit_top_bar_close')}
        </Button>
      </header>

      {/* Body — flex container with editor Card (flex-1) on the left and
          a 320px right rail (<aside>) on the right per canvas
          .design/project/edit.jsx lines 32-128. */}
      <div className="flex-1 min-h-0 flex gap-4 p-4">
        <Card className="flex-1 flex flex-col overflow-hidden">
          <SharedEditorCore layout="rail" />
        </Card>
        <aside className="w-80 flex flex-col gap-3 flex-shrink-0">
          <FrontmatterRailCard />
          <ImageModeRailCard />
          <DestinationRailCard />
          <SaveRailCard />
        </aside>
      </div>
    </>
  );
}

// ────────────────────────────────────────────────────────────────────────
// Rail primitives + Cards (inline so the rail composition reads top-down)
// ────────────────────────────────────────────────────────────────────────

function RailSectionHeader({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="flex items-baseline gap-1.5 mb-1.5">
      <span className="text-[11px] font-semibold text-foreground-strong uppercase tracking-[0.06em]">
        {title}
      </span>
      {sub && (
        <span className="font-mono text-[10.5px] text-foreground-faint">
          {sub}
        </span>
      )}
    </div>
  );
}

function FrontmatterRailCard() {
  const yamlDraft = useClipperStore((s) => s.yamlDraft);
  const setYamlDraft = useClipperStore((s) => s.setYamlDraft);
  const includeFrontmatter = useClipperStore((s) => s.includeFrontmatter);
  const toggleIncludeFrontmatter = useClipperStore(
    (s) => s.toggleIncludeFrontmatter,
  );

  // Count YAML keys (top-level only) so the canvas's "YAML · N keys" hint
  // renders honestly. The simple line-prefix match matches the YAML
  // serializer's output shape (one key per line, optional list/quoted
  // values on the same line). Bail to undefined if include is off so the
  // sub-label disappears.
  const keyCount = includeFrontmatter
    ? (yamlDraft.match(/^[a-zA-Z_][a-zA-Z0-9_-]*:/gm) ?? []).length
    : undefined;

  return (
    <Card className="p-3">
      <RailSectionHeader
        title={chrome.i18n.getMessage('ui_edit_rail_frontmatter')}
        sub={
          keyCount !== undefined
            ? chrome.i18n.getMessage('ui_edit_rail_yaml_keys_format', [
                String(keyCount),
              ])
            : undefined
        }
      />
      <label className="flex items-center gap-2 py-2 cursor-pointer">
        <Checkbox
          checked={includeFrontmatter}
          onCheckedChange={() => toggleIncludeFrontmatter()}
        />
        <span className="text-[12px] text-foreground">
          {chrome.i18n.getMessage('ui_include_frontmatter_this_session')}
        </span>
      </label>
      <Textarea
        value={yamlDraft}
        onChange={(e) => setYamlDraft(e.target.value)}
        className="min-h-[140px] font-mono text-[11.5px]"
        spellCheck={false}
        aria-label={chrome.i18n.getMessage('ui_yaml_frontmatter_editor')}
      />
    </Card>
  );
}

// Image-mode segment options — same value-set as ImageModeControl.tsx.
// Free edition: skip / reference / base64 (the Pro-only colocated mode is
// absent). The rail uses a flat button-row.
const IMAGE_MODE_SEGMENTS: ReadonlyArray<{
  value: ImageMode;
  label: string;
  icon: ReactNode;
}> = [
  { value: 'skip', label: 'Skip', icon: <Ban className="h-3.5 w-3.5" /> },
  { value: 'reference', label: 'Ref', icon: <LinkIcon className="h-3.5 w-3.5" /> },
  { value: 'base64', label: 'Inline', icon: <FileText className="h-3.5 w-3.5" /> },
];

function ImageModeRailCard() {
  const imageMode = useClipperStore((s) => s.imageMode);
  const setImageMode = useClipperStore((s) => s.setImageMode);

  return (
    <Card className="p-3">
      <RailSectionHeader
        title={chrome.i18n.getMessage('ui_edit_rail_image_mode')}
      />
      <div className="grid grid-cols-3 gap-1.5">
        {IMAGE_MODE_SEGMENTS.map((seg) => {
          const active = imageMode === seg.value;
          return (
            <button
              key={seg.value}
              type="button"
              onClick={() => setImageMode(seg.value)}
              aria-label={seg.label}
              aria-pressed={active}
              className={
                'flex flex-col items-center gap-1 py-2 px-1 rounded-md border text-[10.5px] font-medium transition-colors ' +
                (active
                  ? 'bg-accent-subtle border-accent-border text-accent-ink'
                  : 'bg-card border-border text-muted-foreground hover:bg-muted')
              }
            >
              {seg.icon}
              <span>{seg.label}</span>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

// Destination buttons — flat affordance for the user to change
// `lastDestination`, which the SaveRailCard's Save button then re-saves
// against. Free edition: download / copy / vault / obsidian (the Gist
// destination is Pro and is absent). Vault click is a no-op if no vault is
// configured; setting lastDestination='vault' will still queue the Save
// button to attempt a Vault re-save (the dispatcher rejects gracefully
// with a friendly toast).
const DESTINATIONS: ReadonlyArray<{
  value: Destination;
  label: string;
  icon: ReactNode;
}> = [
  { value: 'download', label: 'Download', icon: <DownloadIcon className="h-3.5 w-3.5" /> },
  { value: 'copy', label: 'Copy', icon: <CopyIcon className="h-3.5 w-3.5" /> },
  { value: 'vault', label: 'Vault', icon: <FolderOpen className="h-3.5 w-3.5" /> },
  { value: 'obsidian', label: 'Obsidian', icon: <Gem className="h-3.5 w-3.5" /> },
];

function DestinationRailCard() {
  const lastDestination = useClipperStore((s) => s.lastDestination);
  const setLastDestination = useClipperStore((s) => s.setLastDestination);
  const vault = useClipperStore((s) => s.vault);

  return (
    <Card className="p-3">
      <RailSectionHeader
        title={chrome.i18n.getMessage('ui_edit_rail_destination')}
      />
      <div className="grid grid-cols-4 gap-1.5 pt-1">
        {DESTINATIONS.map((dest) => {
          const active = lastDestination === dest.value;
          return (
            <button
              key={dest.value}
              type="button"
              onClick={() => setLastDestination(dest.value)}
              aria-label={dest.label}
              aria-pressed={active}
              className={
                'flex flex-col items-center gap-1 py-2 px-1 rounded-md border transition-colors relative ' +
                (active
                  ? 'bg-accent-subtle border-accent-border text-accent-ink'
                  : 'bg-card border-border text-muted-foreground hover:bg-muted')
              }
            >
              {dest.icon}
              <span className="text-[10px] font-medium">{dest.label}</span>
            </button>
          );
        })}
      </div>
      {vault.configured && vault.name && (
        <div className="pt-3 flex">
          <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-muted border border-border font-mono text-[11px] text-muted-foreground truncate max-w-full">
            <FolderOpen className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
            <span className="truncate">{vault.name}</span>
          </span>
        </div>
      )}
    </Card>
  );
}

function SaveRailCard() {
  const {
    disabled: resaveDisabled,
    resave,
    resaveLabel,
    resaveIcon: Icon,
  } = useResaveDispatchers();
  return (
    <Card className="p-3 mt-auto">
      <Button
        type="button"
        variant="default"
        size="lg"
        className="w-full"
        disabled={resaveDisabled}
        onClick={resave}
      >
        <Icon className="mr-2 h-4 w-4" aria-hidden="true" />
        {resaveLabel}
      </Button>
      <div className="pt-2">
        <StatusLine />
      </div>
    </Card>
  );
}
