import { create } from 'zustand';
import { estimateTokens } from '@/lib/utils/tokens';
import { serializeYaml } from '@/lib/yaml/serialize';
import { parseAndValidate } from '@/lib/yaml/parse';
import { buildArticleDefaults, type ArticleDefaultsInput } from '@/lib/yaml/defaults';
import type { ImageMode } from '@/lib/messages/types';
import type { Destination } from '@/lib/destinations/lastUsed';
import type { CaptureMode } from '@/lib/dom/serializeDom';
import {
  buildInterpolatorCtx,
  type InterpolatorCtxInput,
} from '@/lib/templates/interpolator';
import { buildPropertiesFromTemplate } from '@/lib/yaml/fromTemplate';
import type { Template } from '@/lib/templates/schema';

// Phase 2 D-10: discriminated-union ClipStatus replaces the Phase 1
// string-only status. Adds 'fetching-images' (with current/total counter for
// the live status-line readout per UI-SPEC §Status Line additional phases)
// and 'saving' phases. The popup-stays-open model is preserved — 'success'
// and 'error' are terminal but do NOT auto-close.
export type ClipStatus =
  | { kind: 'idle' }
  | { kind: 'extracting' }
  | { kind: 'converting' }
  | { kind: 'fetching-images'; current: number; total: number }
  | { kind: 'saving' }
  | { kind: 'success' }
  | { kind: 'error' }
  // Phase 07.1 plan-02 (D-07.1-5): the clip is being HELD on a paginating
  // AI-chat page while the user scrolls the thread to the top. Deliberately
  // NOT 'error' — nothing failed — and deliberately NOT part of `busy`: the
  // popup stays fully usable, and the clip finalizes headlessly in the SW
  // whether or not the popup is still open by then.
  | { kind: 'guided-pending' };

export interface VaultMetadata {
  configured: boolean;
  /** Present when configured — handle.name from FSA picker. */
  name?: string;
  /** Per-vault flag mirrored from VaultRow (D-12); used for cloud-sync alert dismiss state. */
  cloudSyncWarningAcknowledged?: boolean;
}

export interface CloudSyncWarning {
  service: string;
  handleId: string;
}

export interface YamlError {
  lineNumber: number;
  message: string;
}

interface ClipperStore {
  // ── Phase 1 state (preserved) ─────────────────────────────────────────
  mode: CaptureMode;
  setMode: (mode: CaptureMode) => void;

  status: ClipStatus;
  setStatus: (status: ClipStatus) => void;
  errorMessage: string | null;
  errorStack: string | null;
  setError: (msg: string, stack?: string) => void;

  title: string;
  setTitle: (title: string) => void;

  markdown: string | null;
  tokenCount: number | null;
  fallbackTriggered: boolean;
  setResult: (markdown: string, title: string, fallbackTriggered: boolean) => void;

  reset: () => void;

  // ── Phase 2 state ─────────────────────────────────────────────────────
  vault: VaultMetadata;
  setVault: (vault: VaultMetadata) => void;

  imageMode: ImageMode;                // D-25 default 'reference'
  setImageMode: (mode: ImageMode) => void;

  includeFrontmatter: boolean;         // D-19 defaults ON; session-only
  toggleIncludeFrontmatter: () => void;

  yamlDraft: string;                   // D-21 session-only
  setYamlDraft: (draft: string) => void;
  yamlError: YamlError | null;         // D-18 inline error state

  isFrontmatterExpanded: boolean;      // D-15 default collapsed
  toggleFrontmatterExpanded: () => void;

  cloudSyncWarning: CloudSyncWarning | null; // D-12 inline alert
  setCloudSyncWarning: (warning: CloudSyncWarning | null) => void;

  lastDestination: Destination | null; // D-06 inferred default
  setLastDestination: (dest: Destination | null) => void;

  /** D-16: pre-fill the 7-key Article default block. Called on first open + after extraction. */
  prefillFrontmatter: (input: ArticleDefaultsInput) => void;

  /** Tracks whether the user has manually edited yamlDraft so prefill can avoid clobbering. */
  yamlEdited: boolean;

  // ── Phase 3 state ─────────────────────────────────────────────────────

  /** D-07/D-08: session-only template override; null = use auto-picked. */
  selectedTemplateId: string | null;
  setSelectedTemplateId: (id: string | null) => void;

  /** D-09: id resolved by SW via APPLY_TEMPLATE on popup open. Renders the Select label. */
  appliedTemplateId: string | null;
  setAppliedTemplateId: (id: string | null) => void;

  /** D-02: Edit tab is disabled until first successful clip in this popup session. */
  editTabActive: boolean;
  setEditTabActive: (active: boolean) => void;

  /** D-01: post-clip review markdown draft (Edit tab buffer). */
  mdDraft: string | null;
  setMdDraft: (draft: string) => void;

  /** D-24: inline alert for non-Obsidian vault pick. */
  obsidianBridgeWarning: { handleId: string } | null;
  setObsidianBridgeWarning: (warning: { handleId: string } | null) => void;

  /**
   * RESEARCH Pitfall 8: filename captured at first successful FSA save. Edit-tab Re-save
   * uses this for true overwrite even when user edits title in YAML (plan-05 reads this).
   */
  originalSavedFilename: string | null;
  setOriginalSavedFilename: (filename: string | null) => void;

  /**
   * D-12: applies a template — sets selectedTemplateId, re-runs frontmatter via
   * buildPropertiesFromTemplate. If `yamlEdited === true` and `force !== true`,
   * the action returns false WITHOUT mutating state — the caller (ClipTab) is
   * expected to gate this with a confirm dialog FIRST and pass `force: true`
   * to bypass the safety check (RESEARCH Open Question 6).
   */
  applyTemplate: (
    template: Template,
    ctxInput: InterpolatorCtxInput,
    force?: boolean,
  ) => boolean;

  // Free edition: the Phase 4 multi-tab batch permission slice and the Gist
  // visibility / PAT / identity slices are Pro and are absent here.

  // ── quick-260809-skf state ────────────────────────────────────────────

  /**
   * Whether the Phase 7 review-prompt banner is currently rendering. Written
   * by ReviewPromptBanner on every resolution of its mount gate and on both
   * terminal actions (Rate / Never ask again); read by App.tsx to grow the
   * popup above its at-rest 460px for exactly as long as the banner is on
   * screen (see entrypoints/popup/popupHeight.ts).
   *
   * It is ONE shared value on purpose: a second independent chrome.storage
   * read in App would let the two desync, leaving the popup tall with an
   * empty 56px gap after a dismiss.
   *
   * Session-scoped — NOT in reset(), mirroring editTabActive. This flag is
   * derived from persistent chrome.storage state, not from the per-clip
   * lifecycle, so a mid-session clip must not clear it and snap the popup
   * shorter while the banner is still visible.
   */
  reviewBannerVisible: boolean;
  setReviewBannerVisible: (v: boolean) => void;

  /**
   * quick-260809-w9a — the review banner's OWN measured box height in CSS
   * pixels, published by ReviewPromptBanner from its bounding rect. App.tsx
   * adds it to the at-rest height via the --review-banner-height custom
   * property, so the popup tracks a banner whose copy wraps to two lines in
   * English and three in the longer locales.
   *
   * This is a MEASUREMENT; `reviewBannerVisible` above is the render GATE, and
   * the gate is what App reads first. A stale height can therefore never size
   * an absent banner: when visibility is false App writes 0 regardless of what
   * this value holds. Default 0, which the stylesheet's fallback resolves back
   * to the plain at-rest height.
   *
   * Session-scoped — NOT in reset(), for the same reason as the visibility
   * flag: it describes a surface driven by persistent chrome.storage state,
   * not by the per-clip lifecycle, so a mid-session clip must not zero it and
   * snap the popup shorter underneath a banner that is still on screen.
   */
  reviewBannerHeight: number;
  setReviewBannerHeight: (px: number) => void;
}

// D-17: debounced (~150ms) parse + token recount on yamlDraft change. The
// store is the single source of truth for tokenCount (Phase 1 D-06) — the
// TokenFooter component never calls estimateTokens itself.
let _yamlDebounceId: ReturnType<typeof setTimeout> | null = null;

function recomputeTokens(state: {
  yamlDraft: string;
  markdown: string | null;
  includeFrontmatter: boolean;
}): number {
  const md = state.markdown ?? '';
  const yaml = state.includeFrontmatter ? state.yamlDraft : '';
  // Match the assembly the destination handlers use: yaml + '\n' + md when
  // includeFrontmatter is on. The prepended newline cost is a single token in
  // the estimator — within the rough-estimate contract.
  const assembled = yaml ? yaml + '\n' + md : md;
  return estimateTokens(assembled);
}

// quick-260519-p8a Task 1: the store body is extracted into a factory so the
// new full-tab edit page (entrypoints/edit/) can hydrate its OWN isolated
// store instance while the popup keeps a singleton. The factory body is the
// EXISTING store body verbatim — the default state object, every action,
// recomputeTokens, the _yamlDebounceId module-level closure, and the reset()
// exclusions (editTabActive NOT reset) are byte-equivalent. `useClipperStore`
// below remains the popup singleton; `useClipperStore` consumed by the editor
// children now comes from ../storeContext (a context-aware re-export with the
// same call signatures), and the popup binds the singleton via the Provider.
export function createClipperStore() {
  return create<ClipperStore>((set, get) => ({
  mode: 'auto',
  setMode: (mode) => set({ mode }),

  status: { kind: 'idle' },
  setStatus: (status) => set({ status }),
  errorMessage: null,
  errorStack: null,
  setError: (msg, stack) =>
    set({ status: { kind: 'error' }, errorMessage: msg, errorStack: stack ?? null }),

  title: '',
  setTitle: (title) => set({ title }),

  markdown: null,
  tokenCount: null,
  fallbackTriggered: false,
  setResult: (markdown, title, fallbackTriggered) => {
    set({
      markdown,
      title,
      fallbackTriggered,
      status: { kind: 'success' },
    });
    // Recompute tokens against the new markdown + current yamlDraft state.
    set({ tokenCount: recomputeTokens(get()) });
  },

  reset: () =>
    set({
      status: { kind: 'idle' },
      errorMessage: null,
      errorStack: null,
      markdown: null,
      tokenCount: null,
      fallbackTriggered: false,
      // Phase 3 D-02 + D-08: clear session-only Phase 3 slices on every reset()
      // so a new clip starts from a clean popup state. reset() runs BEFORE
      // runPipeline in each destination handler.
      //
      // V2 (VERIFICATION.md): editTabActive is INTENTIONALLY NOT in this list.
      // D-02 ("disabled until first successful clip in this popup session") is
      // a session-sticky flag — once flipped to true after the first success,
      // a failed subsequent clip MUST NOT silently re-disable the tab. The
      // initial false state is set in the createStore default block below
      // (the session-bootstrap value); reset() does not unflip it.
      //
      // Phase 07.1 plan-03: selectedTemplateId and appliedTemplateId are
      // INTENTIONALLY NOT in this list either, for the same reason — they are
      // popup-session INPUT, not per-clip RESULT.
      //   - appliedTemplateId is derived from the tab URL by the mount effect,
      //     which runs ONCE. Clearing it per clip meant the Select label
      //     reverted to Article after the first clip and never recovered.
      //   - selectedTemplateId is the user's explicit manual override.
      // Every destination handler calls reset() IMMEDIATELY BEFORE runPipeline
      // reads `selectedTemplateId ?? appliedTemplateId`, so clearing them here
      // discarded the user's choice on the way to CLIP_REQUEST and produced
      // the reported "popup shows AI chat, saved file is Article" symptom —
      // and the "UI switches to Article on clicking download" half of it.
      // Both are re-derived on the next popup open; neither carries state
      // from the previous clip's OUTPUT, which is what reset() is for.
      mdDraft: null,
      obsidianBridgeWarning: null,
      originalSavedFilename: null,
    }),

  // ── Phase 2 state defaults ────────────────────────────────────────────
  vault: { configured: false },
  setVault: (vault) => set({ vault }),

  imageMode: 'reference',
  setImageMode: (mode) => set({ imageMode: mode }),

  includeFrontmatter: true,
  toggleIncludeFrontmatter: () => {
    set((s) => ({ includeFrontmatter: !s.includeFrontmatter }));
    set({ tokenCount: recomputeTokens(get()) });
  },

  yamlDraft: '',
  yamlError: null,
  setYamlDraft: (draft) => {
    set({ yamlDraft: draft, yamlEdited: true });
    if (_yamlDebounceId !== null) clearTimeout(_yamlDebounceId);
    _yamlDebounceId = setTimeout(() => {
      const parsed = parseAndValidate(draft);
      const yamlError: YamlError | null = parsed.ok
        ? null
        : { lineNumber: parsed.lineNumber, message: parsed.message };
      set({ yamlError, tokenCount: recomputeTokens(get()) });
    }, 150);
  },

  isFrontmatterExpanded: false,
  toggleFrontmatterExpanded: () =>
    set((s) => ({ isFrontmatterExpanded: !s.isFrontmatterExpanded })),

  cloudSyncWarning: null,
  setCloudSyncWarning: (warning) => set({ cloudSyncWarning: warning }),

  lastDestination: null,
  setLastDestination: (dest) => set({ lastDestination: dest }),

  yamlEdited: false,
  prefillFrontmatter: (input) => {
    const doc = buildArticleDefaults(input);
    const yaml = serializeYaml(doc);
    set({ yamlDraft: yaml, yamlError: null });
    set({ tokenCount: recomputeTokens(get()) });
  },

  // ── Phase 3 state defaults ────────────────────────────────────────────
  selectedTemplateId: null,
  setSelectedTemplateId: (id) => set({ selectedTemplateId: id }),

  appliedTemplateId: null,
  setAppliedTemplateId: (id) => set({ appliedTemplateId: id }),

  editTabActive: false,
  setEditTabActive: (active) => set({ editTabActive: active }),

  mdDraft: null,
  setMdDraft: (draft) => set({ mdDraft: draft }),

  obsidianBridgeWarning: null,
  setObsidianBridgeWarning: (warning) => set({ obsidianBridgeWarning: warning }),

  originalSavedFilename: null,
  setOriginalSavedFilename: (filename) =>
    set({ originalSavedFilename: filename }),

  applyTemplate: (template, ctxInput, force = false) => {
    const state = get();
    // Open Question 6: if user has edited YAML, require explicit force to overwrite.
    if (state.yamlEdited && !force) return false;

    const ctx = buildInterpolatorCtx(ctxInput);
    const yamlDoc = buildPropertiesFromTemplate(template, ctx);
    const yaml = serializeYaml(yamlDoc);
    set({
      selectedTemplateId: template.id,
      appliedTemplateId: template.id,
      yamlDraft: yaml,
      yamlEdited: false, // reset; the new YAML is template-derived
      yamlError: null,
    });
    set({ tokenCount: recomputeTokens(get()) });
    return true;
  },

  // ── quick-260809-skf state defaults ───────────────────────────────────
  // Default false: the popup opens at its at-rest height and only grows once
  // the banner's async gate resolves visible. NOT cleared by reset() (see the
  // interface comment — same lifecycle rationale as editTabActive).
  reviewBannerVisible: false,
  setReviewBannerVisible: (v) => set({ reviewBannerVisible: v }),

  // ── quick-260809-w9a state defaults ───────────────────────────────────
  // Default 0: an unmeasured banner adds nothing, so the stylesheet's
  // expression resolves to the plain at-rest height. NOT cleared by reset()
  // (see the interface comment).
  reviewBannerHeight: 0,
  setReviewBannerHeight: (px) => set({ reviewBannerHeight: px }),
  }));
}

/** The store instance type — used by ClipperStoreProvider's typed context. */
export type ClipperStoreApi = ReturnType<typeof createClipperStore>;

// The popup's singleton store. Behavior/identity is UNCHANGED — the factory
// body is the verbatim prior store body, so the popup's default state, every
// action, recomputeTokens, and the reset() exclusions are byte-equivalent.
export const useClipperStore = createClipperStore();
