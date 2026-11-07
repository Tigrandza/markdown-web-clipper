// entrypoints/popup/components/ClipTab.tsx
//
// Phase 2 Clip-tab — extends Phase 1's UI-01/UI-04/UI-05/DEST-02/CONV-07
// surfaces with the four-destination row, vault path chip, frontmatter
// section, cloud-sync alert, and the gesture-disciplined popup-proactive
// permission dance for FSA writes (D-03 single-click recovery).
//
// Layout (top → bottom, per UI-SPEC §Layout):
//   2. Editable title field (D-05 Phase 1)
//   3. Frontmatter section OR CloudSyncAlert (mutually exclusive — D-12)
//   4. Mode segmented control + Re-capture button (D-03 Phase 1)
//   5. Disabled "Default" template selector (D-02 Phase 1)
//   6. Destination row — Download / Copy / Vault / Obsidian (D-05 Phase 2)
//   7. Path chip (only when vault configured — D-02 Phase 2)
//   8. Inline status line (D-04 Phase 1, extended D-10 Phase 2)
//   9. Token estimator footer (D-06 Phase 1, extended D-17 Phase 2)
//
// CRITICAL — gesture discipline (Pattern 2 + Pitfall 2 / RESEARCH §Pitfall 2):
// Every FSA API call (window.showDirectoryPicker, handle.queryPermission,
// handle.requestPermission) MUST originate inside a synchronous click
// handler with no preceding cross-context awaits that could drop the
// user-activation flag. The popup OWNS all requestPermission() calls; the
// SW and offscreen NEVER call requestPermission.
//
// Single deterministic re-grant path — popup-proactive (D-03 + RESEARCH OQ #3
// RESOLVED): the popup performs the entire permission dance BEFORE
// dispatching SAVE_TO_VAULT — `getActiveVault` (local IDB read; doesn't
// consume activation) → `handle.queryPermission` → conditional
// `handle.requestPermission` → conditional `showDirectoryPicker` (D-03
// fall-through). All three FSA calls live inside ensureGrantedVault().
//
// ensureGrantedVault is the single call site for `requestPermission` —
// callers stay synchronous-gesture-bound, the helper resolves to a granted
// VaultRow or null (cancelled / cloud-sync alert pending). Both
// handleVaultSave AND handleObsidian use it so the strict acceptance gate
// `requestPermission == 1 in non-comment source` holds without duplication.
//
// Defense-in-depth race-window (rare): if SAVE_TO_VAULT comes back with
// error.code === 'NEEDS_REPROMPT' despite the upstream grant (handle
// silently revoked between popup grant and offscreen save), we surface the
// "Vault access lost mid-save — click vault again to retry." toast. The
// user's next click on the vault icon naturally re-runs handleVaultSave
// from a fresh activation, which re-runs the dance and recovers cleanly.

import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useClipperStore } from '../store';
import { StatusLine } from './StatusLine';
import { TokenFooter } from './TokenFooter';
import { DestinationRow } from './DestinationRow';
import { PathChip } from './PathChip';
import { FrontmatterSection } from './FrontmatterSection';
import { CloudSyncAlert } from './CloudSyncAlert';
import { ObsidianBridgeAlert } from './ObsidianBridgeAlert';
import { VaultRescueRow } from './VaultRescueRow';
import { useVaultRescue } from './useVaultRescue';
import { delay } from '@/lib/utils/delay';
import { sanitizeFilename } from '@/lib/utils/filename';
import { safariSaveToast } from '@/lib/utils/safariSaveToast';
import { startSafariClipboardWrite } from '@/lib/utils/safariClipboard';
import type { SafariSaveResult } from '@/lib/utils/safariSave';
import { parseAndValidate } from '@/lib/yaml/parse';
import { serializeYaml } from '@/lib/yaml/serialize';
import { getImageMode } from '@/lib/images/modes';
import { getActiveVault, upsertVault } from '@/lib/vault/store';
import { detectCloudSync } from '@/lib/vault/cloudSync';
import { isObsidianVault } from '@/lib/vault/obsidianDetect';
import {
  buildObsidianClipboardUri,
  buildObsidianDispatch,
} from '@/lib/destinations/obsidian';
import { shouldFallback } from '@/lib/destinations/obsidianThreshold';
import { isFsaPersistentSupported } from '@/lib/vault/featureCheck';
import { saveLastDest, loadGlobalLastDest } from '@/lib/destinations/lastUsed';
// Phase 7 plan 07-02 (D-38) — the popup's first-clip success points feed the
// review counter. Wired ONLY where the service worker cannot observe the
// success: vault (SAVE_TO_VAULT is answered by the offscreen document),
// clipboard (navigator.clipboard.writeText happens in this page), and the
// obsidian:// dispatch. handleDownload deliberately has NO call here — it
// goes through the SW's DOWNLOAD_MARKDOWN handler, which increments there;
// adding one here would double-count.
import { recordSuccessfulClip } from '@/lib/review/counter';
import { saveLastMode } from '@/lib/dom/captureMode';
import { sendToTabWithInjection } from '@/lib/messages/sendToTabWithInjection';
import { GuidedClipResultSchema } from '@/lib/messages/types';
import { loadDestinations } from '@/lib/options/destinations';
import { buildImageRefs } from '@/lib/images/buildImageRefs';
import type { VaultRow } from '@/lib/vault/schema';
import type { CaptureMode } from '@/lib/dom/serializeDom';
import type { Template } from '@/lib/templates/schema';
import { localDateString } from '@/lib/utils/date';
// Leaf module on purpose — importing this from './guided' would drag the
// whole guided-capture runtime (scrollCapture + banner) into the popup.
import { isGuidedSurfaceUrl } from '@/lib/site-rules/capture/guidedSurface';
import { buildReportProblemUrl, siteFromTabUrl } from '@/lib/feedback/links';

// quick-260810-1i0 — localized display names for the three built-in templates.
// The bare `ui_template_*` keys the Options dropdown uses end in a localized
// "(built-in)" because that dropdown renders no status badge; the popup's Zone 5
// row DOES render a [built-in] Badge, so it consumes the suffix-free `_name`
// variants instead. Ids are verified against
// src/lib/templates/builtin/{article,aiChat,arxiv}.ts — note `builtin:ai-chat`
// is hyphenated (the camelCase `aiChat` is only the filename). A miss here falls
// through to the raw English `t.name` silently.
const BUILTIN_TEMPLATE_LABEL_KEYS: Record<string, string> = {
  'builtin:article': 'ui_template_article_name',
  'builtin:ai-chat': 'ui_template_ai_chat_name',
  'builtin:arxiv': 'ui_template_arxiv_name',
};

// T-TMPL-01 (T-POPUP-03): cross-context payload validation. The
// `processed.yamlDoc` field arrives via runtime.sendMessage from the offscreen
// document; ProcessResultSchema types it as `record<string, unknown>` so values
// are NOT validated on the schema boundary. plan-01's T-TMPL-01 convention
// forbids unchecked-type-cast assertions on cross-context payloads —
// runtime-validate before handing to serializeYaml. On parse failure, callers
// fall through to the legacy `prefillFrontmatter` path (graceful degradation,
// not throw).
const YamlValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.null(),
]);
const YamlDocSchema = z.record(z.string(), YamlValueSchema);

interface PipelineMetadata {
  author: string;
  published: string;
  description: string;
  domain: string;
}

interface PipelineImageStats {
  fetched: number;
  failed: number;
  capped: number;
  filtered: number;
}

type PipelineSuccess = {
  ok: true;
  markdown: string;
  title: string;
  url: string;
  fallbackTriggered: boolean;
  metadata: PipelineMetadata;
  imageStats: PipelineImageStats;
  imageMap: Record<string, { filename?: string; base64?: string; error?: string }>;
  // Phase 3: BODY-only markdown is the new offscreen contract; YAML and
  // noteName arrive separately so popup is the canonical YAML-assembly tier.
  yamlDoc?: Record<string, unknown>;
  noteName?: string;
  templateId?: string;
};
type PipelineFailure = {
  ok: false;
  error: { message: string; stack?: string; code?: string };
};
type PipelineResult = PipelineSuccess | PipelineFailure;

function toErrorEnvelope(err: unknown): PipelineFailure {
  if (err instanceof Error) {
    return { ok: false, error: { message: err.message, stack: err.stack } };
  }
  return { ok: false, error: { message: String(err) } };
}

// `toWikilinks` extracted to src/lib/destinations/wikilink.ts so the
// regex contract is unit-testable independent of the React component
// (BL-02 / 02-REVIEW.md).

export function ClipTab() {
  const mode = useClipperStore((s) => s.mode);
  const setMode = useClipperStore((s) => s.setMode);
  const status = useClipperStore((s) => s.status);
  const setStatus = useClipperStore((s) => s.setStatus);
  const title = useClipperStore((s) => s.title);
  const setTitle = useClipperStore((s) => s.setTitle);
  const fallbackTriggered = useClipperStore((s) => s.fallbackTriggered);
  const setResult = useClipperStore((s) => s.setResult);
  const setError = useClipperStore((s) => s.setError);
  const reset = useClipperStore((s) => s.reset);

  // Phase 2 state
  const vault = useClipperStore((s) => s.vault);
  const setVault = useClipperStore((s) => s.setVault);
  const imageMode = useClipperStore((s) => s.imageMode);
  const setImageMode = useClipperStore((s) => s.setImageMode);
  const includeFrontmatter = useClipperStore((s) => s.includeFrontmatter);
  const yamlDraft = useClipperStore((s) => s.yamlDraft);
  const yamlError = useClipperStore((s) => s.yamlError);
  const cloudSyncWarning = useClipperStore((s) => s.cloudSyncWarning);
  const setCloudSyncWarning = useClipperStore((s) => s.setCloudSyncWarning);
  const yamlEdited = useClipperStore((s) => s.yamlEdited);
  const prefillFrontmatter = useClipperStore((s) => s.prefillFrontmatter);

  // Phase 3 state
  const selectedTemplateId = useClipperStore((s) => s.selectedTemplateId);
  const appliedTemplateId = useClipperStore((s) => s.appliedTemplateId);
  const setAppliedTemplateId = useClipperStore((s) => s.setAppliedTemplateId);
  const obsidianBridgeWarning = useClipperStore(
    (s) => s.obsidianBridgeWarning,
  );
  const setObsidianBridgeWarning = useClipperStore(
    (s) => s.setObsidianBridgeWarning,
  );
  const setOriginalSavedFilename = useClipperStore(
    (s) => s.setOriginalSavedFilename,
  );
  const applyTemplateAction = useClipperStore((s) => s.applyTemplate);

  // Phase 3 D-09: Select dropdown items + auto-pick label state
  const [availableTemplates, setAvailableTemplates] = useState<Template[]>([]);

  /**
   * Is the active tab a paginating AI-chat surface — i.e. will this clip be
   * HELD and finalized headlessly later (vault-regrant-false-aichat)?
   *
   * Resolved at MOUNT, not at click time, and that is the whole point: reading
   * it must cost no `await` inside a destination handler, because every await
   * before `requestPermission()` spends part of the ~5s transient-activation
   * window the grant depends on.
   */
  const [guidedSurface, setGuidedSurface] = useState(false);

  /**
   * quick-260906-gej — the offer to finish a clip the lapsed-grant degrade
   * left in Downloads.
   *
   * Same mount-not-click discipline as `guidedSurface` above: the stashed
   * markdown is read here, so the rescue click can spend its whole activation
   * window on `ensureGrantedVault()` and nothing else. All of the logic lives
   * in the hook — ClipTab is already 2,000+ lines and backlogged for
   * decomposition (999.1), so this feature gains it two lines, not fifty.
   *
   * `ensureGrantedVault` is a hoisted function declaration in this same scope;
   * passing it (rather than re-implementing the dance) keeps the rescue on the
   * identical query → request → picker chain every destination uses.
   */
  const vaultRescue = useVaultRescue(ensureGrantedVault);

  // Phase 3 D-24 cascade: handle captured during persistPickedVault must
  // survive between cloud-sync ack and the obsidian probe. useRef so the
  // closure passed to <CloudSyncAlert onAcknowledged=...> always reads the
  // most-recent picked handle without re-renders.
  const pendingPickRef = useRef<{
    handle: FileSystemDirectoryHandle;
    handleId: string;
  } | null>(null);

  // quick-261028-kyp (D-2): last known active-tab URL, written by the two
  // existing tabs.query results (mount effect + runPipeline) — no extra
  // query. Read ONLY inside the "Report this problem" click handler, and
  // reduced to a hostname there by siteFromTabUrl.
  const activeTabUrlRef = useRef('');

  // Mount-time vault sync, image-mode load, mode pre-fill, default YAML.
  useEffect(() => {
    void (async () => {
      try {
        const [tab] = await browser.tabs.query({
          active: true,
          currentWindow: true,
        });
        if (tab?.title) setTitle(tab.title);
        const tabUrl = tab?.url ?? '';
        activeTabUrlRef.current = tabUrl;
        setGuidedSurface(isGuidedSurfaceUrl(tabUrl));

        // Per-origin extraction mode (Phase 1).
        if (tab?.id != null) {
          try {
            // Use sendToTabWithInjection so we recover from "extension reloaded
            // with tab already open" by programmatically injecting the CS.
            const res = (await sendToTabWithInjection(tab.id, {
              type: 'GET_LAST_MODE',
            })) as { ok?: boolean; mode?: CaptureMode } | undefined;
            if (res?.ok && res.mode) setMode(res.mode);
          } catch {
            // CS may not be loaded on chrome:// pages — silently keep default
          }
        }

        // Phase 2: load global image mode (D-31).
        const storedMode = await getImageMode();
        setImageMode(storedMode);

        // Phase 2: hydrate vault metadata so PathChip + DestinationRow render
        // correctly on popup open. The handle stays in IDB; only metadata
        // (name + ack flag) is mirrored into the popup store.
        const activeVault = await getActiveVault();
        if (activeVault) {
          setVault({
            configured: true,
            name: activeVault.name,
            cloudSyncWarningAcknowledged:
              activeVault.cloudSyncWarningAcknowledged,
          });
        }

        // Phase 2: pre-fill the 7-key Article default frontmatter (D-16).
        // The post-clip metadata (author/published/description) only arrives
        // in the PROCESS_HTML response — see the second prefill call inside
        // runPipeline. This mount-time pre-fill seeds title/source/created/
        // tags so the editor never shows an empty body.
        prefillFrontmatter({
          title: tab?.title ?? '',
          url: tabUrl,
        });
      } catch {
        // Defensive — chrome.tabs.query might fail if popup opens in an
        // unusual context. Phase 1 keeps default values.
      }
    })();
  }, [setMode, setTitle, setImageMode, setVault, prefillFrontmatter]);

  // Phase 3 D-09: on popup mount, dispatch APPLY_TEMPLATE + GET_TEMPLATE_LIST
  // so the Select label reflects the auto-picked template and the dropdown
  // renders the merged built-in + user list. T-RACE-01 mitigation: the
  // `cancelled` flag gates state-set-after-unmount.
  //
  // NOTE: this effect ONLY sets `appliedTemplateId` for the Select label.
  // YAML materialization happens in `runPipeline` via the `processed.yamlDoc`
  // path (template runs offscreen at clip time). Calling applyTemplateAction
  // here would race the existing mount-time `prefillFrontmatter` (above).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [tab] = await browser.tabs.query({
          active: true,
          currentWindow: true,
        });
        const url = tab?.url ?? '';

        const listRes = (await browser.runtime.sendMessage({
          type: 'GET_TEMPLATE_LIST',
        })) as
          | { ok: true; templates: Template[] }
          | { ok: false; error: { message: string } }
          | undefined;
        if (cancelled) return;
        if (listRes && listRes.ok) setAvailableTemplates(listRes.templates);

        // Auto-pick — SW resolves D-09 chain. schemaOrgTypes is empty here
        // (popup-mount has no extracted ld+json yet); CLIP_REQUEST may
        // re-resolve with the full ld+json context at clip time.
        const applyRes = (await browser.runtime.sendMessage({
          type: 'APPLY_TEMPLATE',
          url,
          schemaOrgTypes: [],
        })) as
          | { ok: true; templateId: string }
          | { ok: false; error: { message: string } }
          | undefined;
        if (cancelled) return;
        if (applyRes && applyRes.ok) setAppliedTemplateId(applyRes.templateId);
      } catch {
        // Defensive — popup may open in unusual contexts where chrome.tabs or
        // runtime.sendMessage transiently fails. Phase 1/2 fallback rendering
        // (the Select renders empty until templates arrive) keeps the popup
        // functional.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [setAppliedTemplateId]);


  // Phase 4 plan-13 (NEW-01 fix per
  // .planning/debug/kbd-shortcut-empty-download-after-fullpage-fallback.md):
  // bridge popup-side setMode flips to chrome.storage.local under
  // clipper:mode:<origin> so the SW keyboard-shortcut handler
  // (entrypoints/background/commands.ts) reads the user's intent via
  // loadLastMode(origin) on the next Alt+Shift+C / Alt+Shift+M.
  //
  // Call sites: the toast-driven Full Page fallback (below) and the user-
  // driven mode toggle group at the bottom of the Clip tab. Mount-time
  // restoration paths (e.g. the GET_LAST_MODE response handler at popup
  // mount) keep using setMode directly — they READ from the same key, so
  // wrapping them would race the value they just read.
  //
  // Best-effort: failure to resolve the active tab's origin (chrome:// tab,
  // no active tab, malformed URL) does NOT block the in-memory flip; the
  // shared saveLastMode helper itself silently no-ops on empty origins.
  async function flipMode(nextMode: CaptureMode): Promise<void> {
    setMode(nextMode);
    try {
      const [activeTab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      const url = activeTab?.url ?? '';
      const origin = url ? new URL(url).origin : '';
      await saveLastMode(origin, nextMode);
    } catch {
      /* best-effort — origin resolution failed, mode flip stays in-memory */
    }
  }

  // DIV-07.1-10 — the exit transition `guided-pending` never had.
  //
  // The guided finalize travels content script → SW and back; the popup is not
  // in that conversation at all, so nothing could move this status on. It
  // cleared only via `reset()` on the NEXT clip attempt. In the normal popup
  // that is invisible (the popup closes the moment the user clicks the page to
  // scroll, which is the very interaction the feature depends on), but in
  // popup-as-tab — the e2e harness's mode, and a real user path via "open in
  // tab" — the status line read "Collecting the conversation…" indefinitely,
  // including long after the clip had saved.
  //
  // CR-04 gave the SW a real outcome to report, so it now broadcasts one. This
  // listens for it.
  //
  // The `guided-pending` guard matters: a broadcast that arrives after the user
  // has started another clip must not stamp a stale result over live progress.
  // `useClipperStore.getState()` rather than the `status` binding, so the
  // subscription is installed once and never re-registers on a status flip.
  useEffect(() => {
    const onGuidedResult = (msg: unknown): undefined => {
      const parsed = GuidedClipResultSchema.safeParse(msg);
      if (!parsed.success) return undefined;
      const store = useClipperStore.getState();
      if (store.status.kind !== 'guided-pending') return undefined;
      if (parsed.data.ok) {
        store.setStatus({ kind: 'success' });
        toast.success(chrome.i18n.getMessage('guided_banner_saved'));
      } else {
        // A real failure this time — unlike GUIDED_PENDING, which rides the
        // same envelope shape but is not one.
        store.setError(
          parsed.data.error?.message ?? chrome.i18n.getMessage('error_unknown'),
        );
        toast.error(chrome.i18n.getMessage('guided_banner_failed'));
      }
      // Never `return true`: this is a broadcast, not a request, and claiming
      // the channel would leave the SW's sendMessage promise pending forever.
      return undefined;
    };
    try {
      browser.runtime.onMessage.addListener(onGuidedResult);
    } catch {
      return undefined;
    }
    return () => {
      try {
        browser.runtime.onMessage.removeListener(onGuidedResult);
      } catch {
        /* the port may already be gone */
      }
    };
  }, []);

  // CONV-07: Defuddle fallback toast (Phase 1 carried forward).
  // Phase 4 plan-13: setMode → flipMode so the popup's Full Page intent
  // persists across the popup → SW boundary.
  useEffect(() => {
    if (fallbackTriggered) {
      toast.info(chrome.i18n.getMessage('toast_defuddle_low_content'));
      void flipMode('full-page');
    }
    // flipMode is a stable closure over setMode; the existing dep list is
    // preserved (eslint-react-hooks may flag flipMode missing — but adding
    // it would change the effect's identity every render and re-fire on
    // unrelated state updates).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fallbackTriggered, setMode]);

  async function runPipeline(
    captureMode: CaptureMode,
    // LIVE-14: the destination this clip is FOR. On a paginating app page the
    // content script HOLDS the clip and finalizes it later, headlessly — the
    // popup is long gone by then, so the intent must travel in the CLIP_TAB
    // envelope or it is lost and the finalize falls back to the last
    // SUCCESSFUL destination on the origin (which a held clip never sets:
    // deadlock, measured live — vault granted, Obsidian clicked, file
    // downloaded). Omitted only for recapture (destination decided later).
    dest?: 'download' | 'copy' | 'vault' | 'obsidian',
  ): Promise<PipelineResult> {
    try {
      setStatus({ kind: 'extracting' });
      const [tab] = await browser.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (!tab?.id) {
        return {
          ok: false,
          error: { message: chrome.i18n.getMessage('error_no_active_tab') },
        };
      }
      const tabUrl = tab.url ?? '';
      activeTabUrlRef.current = tabUrl;

      // Use sendToTabWithInjection so we recover from "extension reloaded
      // with tab already open" by programmatically injecting the CS — without
      // it, this rejects with "Could not establish connection. Receiving end
      // does not exist." on tabs opened before the extension was loaded.
      const capture = (await sendToTabWithInjection(tab.id, {
        type: 'CLIP_TAB',
        mode: captureMode,
        ...(dest ? { dest } : {}),
      })) as
        | {
            ok: true;
            html: string;
            url: string;
            title: string;
            mode: CaptureMode;
          }
        // `code?` widened in quick-260610-097 so the CS's NO_SELECTION
        // error code survives to showErrorToast's friendly-toast branch.
        | { ok: false; error: { message: string; stack?: string; code?: string } }
        | undefined;
      if (!capture) {
        return {
          ok: false,
          error: {
            message: chrome.i18n.getMessage('error_capture_returned_no_response'),
          },
        };
      }
      if (!capture.ok) return capture;

      setStatus({ kind: 'converting' });
      // Forward the popup-resolved template id so user templates'
      // imageMode override reaches the offscreen
      // image pre-pass. Read via getState() rather than the closure-
      // captured slice so a mid-pipeline mount-effect resolution
      // (race window per WR-02) is honored.
      const popupTemplateId =
        useClipperStore.getState().selectedTemplateId ??
        useClipperStore.getState().appliedTemplateId ??
        undefined;
      const processed = (await browser.runtime.sendMessage({
        type: 'CLIP_REQUEST',
        html: capture.html,
        url: capture.url,
        mode: captureMode,
        ...(popupTemplateId ? { templateId: popupTemplateId } : {}),
      })) as
        | {
            ok: true;
            markdown: string;
            title: string;
            wordCount: number;
            fallbackTriggered: boolean;
            metadata?: PipelineMetadata;
            imageStats?: PipelineImageStats;
            imageMap?: Record<string, { filename?: string; base64?: string; error?: string }>;
            // Phase 3 additions (optional for Phase 1/2 back-compat):
            yamlDoc?: Record<string, unknown>;
            noteName?: string;
            templateId?: string;
          }
        | { ok: false; error: { message: string; stack?: string } }
        | undefined;
      if (!processed) {
        return {
          ok: false,
          error: {
            message: chrome.i18n.getMessage('error_sw_returned_no_response'),
          },
        };
      }
      if (!processed.ok) return processed;

      const finalUrl = capture.url || tabUrl;
      const meta: PipelineMetadata = processed.metadata ?? {
        author: '',
        published: '',
        description: '',
        domain: '',
      };

      // Phase 3: prefer the offscreen-resolved yamlDoc (template-driven)
      // when available. Skip if the user has already typed in the YAML
      // editor — their edits are session-only state we shouldn't clobber
      // (D-21 / D-23 carried forward from Phase 2).
      //
      // T-TMPL-01 (T-POPUP-03): runtime-validate the cross-context
      // payload via YamlDocSchema.safeParse BEFORE calling serializeYaml.
      // No unchecked-type-cast assertion. On parse failure, fall through
      // to the legacy prefillFrontmatter path — graceful degradation, not
      // throw.
      if (!yamlEdited) {
        const yamlDocResult =
          processed.yamlDoc !== undefined
            ? YamlDocSchema.safeParse(processed.yamlDoc)
            : null;
        if (yamlDocResult && yamlDocResult.success) {
          // Offscreen returned a template-resolved yamlDoc — serialize and
          // seed yamlDraft. Use store.getState() so this write doesn't
          // depend on stale closure refs of the setter.
          useClipperStore
            .getState()
            .setYamlDraft(serializeYaml(yamlDocResult.data));
          // setYamlDraft flips yamlEdited=true (its existing contract);
          // explicitly reset because the new YAML is template-derived.
          useClipperStore.setState({ yamlEdited: false });
          if (processed.templateId) {
            setAppliedTemplateId(processed.templateId);
          }
        } else {
          // Legacy Phase 1/2 path (taken when offscreen omits yamlDoc OR
          // when YamlDocSchema rejects the cross-context payload).
          prefillFrontmatter({
            title: capture.title || processed.title || title,
            url: finalUrl,
            author: meta.author || undefined,
            published: meta.published || undefined,
            description: meta.description || undefined,
          });
        }
      }

      return {
        ok: true,
        markdown: processed.markdown,
        title: capture.title || processed.title || title || 'clipped-page',
        url: finalUrl,
        fallbackTriggered: processed.fallbackTriggered ?? false,
        metadata: meta,
        imageStats: processed.imageStats ?? {
          fetched: 0,
          failed: 0,
          capped: 0,
          filtered: 0,
        },
        imageMap: processed.imageMap ?? {},
        yamlDoc: processed.yamlDoc,
        noteName: processed.noteName,
        templateId: processed.templateId,
      };
    } catch (err) {
      return toErrorEnvelope(err);
    }
  }

  function showErrorToast(envelope: PipelineFailure | undefined) {
    // quick-260610-097: NO_SELECTION gets a friendly localized toast with NO
    // 'Copy debug log' action — there is nothing to debug (the user simply
    // hadn't selected text); the raw-JSON affordance here was the exact UX
    // defect being fixed. Every other error code falls through to the
    // generic path below, byte-identical to pre-fix behavior.
    if (envelope?.error?.code === 'NO_SELECTION') {
      setError(envelope.error.message);
      toast.error(chrome.i18n.getMessage('toast_no_text_selected'));
      return;
    }
    // Phase 07.1 plan-02 (D-07.1-5): GUIDED_PENDING is not a failure — the
    // clip is being HELD on a paginating AI-chat page while the user scrolls
    // the thread to the top, and the on-page banner is where the live progress
    // lives. So: informational status, informational toast, no error styling,
    // no 'Copy debug log' affordance, and NO setError — which would flip the
    // store to `{kind:'error'}` and tell the user something broke.
    //
    // There is deliberately no retry loop here. Retrying would re-enter the
    // same held state; the completion path is the user's scroll, and the
    // finalize is dispatched by the content script straight to the SW, so it
    // works whether or not this popup is still open.
    if (envelope?.error?.code === 'GUIDED_PENDING') {
      setStatus({ kind: 'guided-pending' });
      toast.info(chrome.i18n.getMessage('toast_guided_pending'));
      return;
    }
    const error: { message: string; stack?: string; code?: string } =
      envelope?.error ?? {
        message: chrome.i18n.getMessage('error_unknown'),
      };
    setError(error.message, error.stack);
    toast.error(chrome.i18n.getMessage('toast_couldnt_clip_this_page'), {
      // quick-261028-kyp: 10s instead of the 4s Toaster default, so there is
      // time to read the error and decide to click "Report this problem".
      duration: 10_000,
      // Two buttons do not fit beside the title in the 300px popup (toast is
      // ~268px). Wrap: icon + content fill row 1, the buttons drop below,
      // right-aligned via justify-end — side by side when they fit, stacked
      // when a locale's labels are too long for one row. Sonner gives EVERY
      // [data-button] margin-left:auto, which would spread the pair apart,
      // so both auto margins are cancelled. Sonner's button rules are
      // 3-attribute specific and unlayered, hence the important modifier.
      classNames: {
        toast: 'flex-wrap justify-end',
        content: 'min-w-0 flex-1 basis-[calc(100%-40px)]',
        cancelButton: 'ml-0!',
        actionButton: 'ml-0!',
      },
      action: {
        label: chrome.i18n.getMessage('toast_action_copy_debug_log'),
        onClick: () => {
          void navigator.clipboard.writeText(JSON.stringify(error, null, 2));
        },
      },
      // D-2 / D-3: secondary "Report this problem" (sonner renders `cancel`
      // before `action`). The URL is built INSIDE onClick so nothing is
      // computed or sent before the click; hostname only, no stack.
      // chrome.tabs.create, not window.open — unreliable from a popup.
      cancel: {
        label: chrome.i18n.getMessage('toast_action_report_problem'),
        onClick: () => {
          void chrome.tabs.create({
            url: buildReportProblemUrl({
              version: browser.runtime.getManifest().version,
              code: error.code,
              message: error.message,
              site: siteFromTabUrl(activeTabUrlRef.current),
            }),
          });
        },
      },
    });
  }

  /**
   * D-18: parseAndValidate the YAML editor draft. Returns true if the draft
   * is valid (or empty / frontmatter disabled). Block clip on invalid.
   */
  function isYamlValid(): boolean {
    if (!includeFrontmatter) return true;
    if (yamlDraft.trim() === '') return true;
    return parseAndValidate(yamlDraft).ok;
  }

  /**
   * The popup-proactive permission dance (D-03 single-click recovery +
   * RESEARCH OQ #3 RESOLVED). EVERY FSA call here runs in the synchronous
   * click handler chain — NO cross-context awaits before them.
   *
   * Returns:
   *   - granted VaultRow → caller dispatches SAVE_TO_VAULT immediately
   *   - null              → user cancelled OR cloud-sync alert is pending
   *                         (caller must NOT proceed)
   *
   * `requestPermission` is called EXACTLY ONCE in this file — both
   * handleVaultSave and handleObsidian funnel through here so the grep
   * gate `requestPermission == 1` holds.
   */
  async function ensureGrantedVault(): Promise<VaultRow | null> {
    const existing = await getActiveVault(); // local IDB read — no activation cost

    if (existing) {
      const state = await existing.handle.queryPermission({ mode: 'readwrite' });
      if (state === 'granted') return existing;

      // D-03 same-click flow: requestPermission, then if still not granted,
      // fall through to showDirectoryPicker. Both stay inside the same
      // synchronous gesture chain.
      const result = await existing.handle.requestPermission({ mode: 'readwrite' });
      if (result === 'granted') return existing;

      // D-03 fall-through — picker in the SAME click. Toast with the
      // UI-SPEC §Vault permission failure recovery copy on success.
      let picked: FileSystemDirectoryHandle;
      try {
        picked = await window.showDirectoryPicker({ mode: 'readwrite' });
      } catch (err) {
        return handlePickerError(err);
      }
      return await persistPickedVault(picked, /*successToast=*/ true);
    }

    // First-time pick (no vault yet). D-07 auto-trigger picker.
    let picked: FileSystemDirectoryHandle;
    try {
      picked = await window.showDirectoryPicker({ mode: 'readwrite' });
    } catch (err) {
      return handlePickerError(err);
    }
    return await persistPickedVault(picked, /*successToast=*/ false);
  }

  /**
   * W-07 / 02-REVIEW.md — distinguish AbortError (user cancelled — silent
   * per D-07) from any other DOMException (SecurityError if the gesture
   * was lost, NotAllowedError if the user disabled FSA in chrome://flags,
   * TypeError on invalid options). The cancel path returns null silently;
   * every other error class surfaces a toast so the user gets feedback
   * instead of the picker silently failing to open.
   */
  function handlePickerError(err: unknown): null {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null; // user cancelled — D-07 silent
    }
    const message = err instanceof Error ? err.message : String(err);
    toast.error(
      chrome.i18n.getMessage('toast_could_not_open_folder_picker', [message]),
    );
    return null;
  }

  /**
   * Phase 3 D-24: probe the picked handle for `.obsidian/` and surface the
   * ObsidianBridgeAlert when absent. Mirrors Phase 2's persist-then-warn
   * pattern: the vault row is ALREADY persisted before this runs; the
   * warning's "Use it anyway" ack just flips a flag on the existing row
   * (matches CloudSyncAlert semantics).
   *
   * Returns true when the probe passes (vault is an Obsidian vault) OR
   * fails open due to a SecurityError; false when `.obsidian/` is absent
   * and we set the warning. Caller treats false as "show the alert; do
   * not fire the success toast yet."
   */
  async function runPostPickChecks(
    handle: FileSystemDirectoryHandle,
    handleId: string,
  ): Promise<boolean> {
    try {
      const isVault = await isObsidianVault(handle);
      if (!isVault) {
        setObsidianBridgeWarning({ handleId });
        return false;
      }
      return true;
    } catch (err) {
      // SecurityError, NotAllowedError, TypeMismatchError, etc. fail open —
      // don't block the vault pick on a probe-side error. Logged so the
      // user can see what happened in DevTools.
      console.warn('Obsidian vault probe failed:', err);
      return true;
    }
  }

  /**
   * Common path for both first-time pick and re-pick fall-through:
   *   - detectCloudSync (D-12) — surface the inline alert when matched
   *   - upsertVault (single-vault constraint, T-FSA-03 mitigation)
   *   - mirror metadata into the popup store
   *   - Phase 3 D-24: when no cloud-sync warning fires, run the
   *     `.obsidian/` probe immediately. When cloud-sync DOES fire, the
   *     probe is deferred to the CloudSyncAlert ack callback so the
   *     alerts cascade sequentially (UI-SPEC §Alert mutex).
   *
   * Returns null when a cloud-sync OR obsidian-bridge alert is pending
   * (caller must not save yet — user has to ack via "Use it anyway" or
   * pick a different folder).
   */
  async function persistPickedVault(
    picked: FileSystemDirectoryHandle,
    successToast: boolean,
  ): Promise<VaultRow | null> {
    const id = crypto.randomUUID();
    const service = detectCloudSync(picked);
    const ackFlag = service ? false : true;
    const row: VaultRow = {
      id,
      handle: picked,
      name: picked.name,
      addedAt: Date.now(),
      cloudSyncWarningAcknowledged: ackFlag,
    };
    await upsertVault(row);
    setVault({
      configured: true,
      name: picked.name,
      cloudSyncWarningAcknowledged: ackFlag,
    });

    // Phase 3 D-24 cascade: capture the handle for the post-cloud-sync
    // probe. CloudSyncAlert's onAcknowledged closure reads this ref.
    pendingPickRef.current = { handle: picked, handleId: id };

    if (service) {
      // D-12 — inline alert mutually exclusive with FrontmatterSection. The
      // user will resolve it by clicking "Use it anyway" (acks IDB row) or
      // "Pick different folder" (re-runs ensureGrantedVault). The obsidian
      // probe runs AFTER cloud-sync ack (sequential cascade — see the
      // <CloudSyncAlert onAcknowledged=...> wiring below).
      setCloudSyncWarning({ service, handleId: id });
      return null; // halt save — wait for user resolution
    }

    // Phase 3 D-24 — no cloud-sync warning, so run obsidian probe inline.
    // When the probe fails (no `.obsidian/`), it sets obsidianBridgeWarning
    // and we halt the save the same way the cloud-sync path does.
    const obsidianOk = await runPostPickChecks(picked, id);
    if (!obsidianOk) {
      return null;
    }

    if (successToast) {
      toast.success(chrome.i18n.getMessage('toast_vault_re_selected'));
    }
    return row;
  }

  /**
   * After a successful vault save, fire the appropriate UI-SPEC toast based
   * on imageStats outcomes. Cap-hit takes precedence over the per-image
   * failure summary because it's a structural limit (D-28) the user might
   * want to act on, not a per-image flake.
   */
  function fireSaveToasts(
    handleName: string,
    savedAs: string,
    imageStats: PipelineImageStats,
  ) {
    if (imageStats.capped > 0) {
      // Cap-hit toast (D-28, UI-SPEC §Toast Notifications "image-cap hit"):
      // "Saved {cap}/{total} images — page exceeded the {cap}-image cap"
      const cap = 100;
      const total = imageStats.fetched + imageStats.capped + imageStats.failed;
      toast.warning(
        chrome.i18n.getMessage('toast_image_cap_exceeded', [
          String(cap),
          String(total),
          String(cap),
        ]),
      );
      return;
    }
    if (imageStats.failed > 0) {
      const total = imageStats.fetched + imageStats.failed;
      // UI-SPEC §Toast Notifications "image errors" — debug-log affordance.
      toast.success(
        chrome.i18n.getMessage('toast_images_kept_as_urls', [
          String(imageStats.failed),
          String(total),
        ]),
      );
      return;
    }
    toast.success(
      chrome.i18n.getMessage('toast_saved_to_vault_format', [
        handleName,
        savedAs,
      ]),
    );
  }

  function assembleMarkdown(rawMarkdown: string): string {
    // Phase 07.1 plan-03 [Rule 1 - Bug]: read LIVE store state, not the
    // render-closure snapshot.
    //
    // Every caller invokes this in the same synchronous continuation as
    // `runPipeline()`, which writes the offscreen-resolved, TEMPLATE-DRIVEN
    // yamlDoc into the store via setYamlDraft. React has not re-rendered by
    // then, so the closure-captured `yamlDraft` still holds the MOUNT-TIME
    // `prefillFrontmatter` Article defaults (title/source/author/published/
    // description/tags:[clippings]).
    //
    // That was the SECOND, independent cause of the 2026-08-26 symptom-1
    // report (.planning/debug/aichat-app-page-clip-broken.md): even after the
    // SW guarantees a correct templateId and offscreen returns an AI-chat
    // yamlDoc + `## `-shaped body, the popup was still prepending Article
    // frontmatter to it on the first clip of a popup session. The mismatch
    // was invisible on ordinary article pages, where both YAMLs look alike.
    const { yamlDraft: liveYamlDraft, includeFrontmatter: liveInclude } =
      useClipperStore.getState();
    if (!liveInclude || liveYamlDraft.trim() === '') return rawMarkdown;
    return liveYamlDraft + '\n' + rawMarkdown;
  }

  async function handleDownload() {
    if (!isYamlValid()) return; // D-18 gate
    reset();
    const res = await runPipeline(mode, 'download');
    if (!res.ok) {
      showErrorToast(res);
      return;
    }
    const filename = sanitizeFilename(title || res.title) + '.md';
    try {
      // P3 Safari: the clipped tab is where the fallback in-page download
      // runs, and the reply says where the file went (savedTo).
      const tabId = import.meta.env.SAFARI
        ? (await browser.tabs.query({ active: true, currentWindow: true }))[0]?.id
        : undefined;
      const dl = (await browser.runtime.sendMessage({
        type: 'DOWNLOAD_MARKDOWN',
        markdown: assembleMarkdown(res.markdown),
        filename: title || res.title,
        ...(tabId !== undefined ? { tabId } : {}),
      })) as
        | ({ ok: true } & Partial<SafariSaveResult>)
        | { ok: false; error?: { message: string } }
        | undefined;
      if (!dl?.ok) {
        const msg =
          (dl && 'error' in dl && dl.error?.message) ||
          chrome.i18n.getMessage('toast_download_failed');
        setError(msg);
        toast.error(chrome.i18n.getMessage('toast_couldnt_save_file'));
        return;
      }
      setResult(res.markdown, res.title, res.fallbackTriggered);
      // Phase 3 D-02 + D-01: enable Edit tab + seed editor draft on first
      // successful clip.
      useClipperStore.getState().setEditTabActive(true);
      useClipperStore.getState().setMdDraft(res.markdown);
      toast.success(
        (import.meta.env.SAFARI && safariSaveToast(dl)) ||
          chrome.i18n.getMessage('toast_saved_as_filename', [filename]),
      );
      const origin = safeOrigin(res.url);
      // V3 (VERIFICATION.md): in addition to writing per-origin sticky last-
      // destination via saveLastDest (cross-session), also write the in-session
      // store slice — EditTab reads `lastDestination` for its Re-save button
      // label/icon (D-03). Without this call, the store stays at null and
      // the label always falls back to "Save new copy" (Download) regardless
      // of original destination.
      if (origin) await saveLastDest(origin, 'download');
      useClipperStore.getState().setLastDestination('download'); // V3
    } catch (err) {
      showErrorToast(toErrorEnvelope(err));
    }
  }

  async function handleCopy() {
    if (!isYamlValid()) return;
    reset();
    // P3 Safari: a clipboard write is allowed only right after the click, and
    // the capture + conversion below can outlast that. So on Safari the write
    // starts now, with the text as a promise filled in when it is ready
    // (ClipboardItem with a Promise value, WebKit's documented pattern).
    const safariCopy = import.meta.env.SAFARI ? startSafariClipboardWrite() : null;
    const res = await runPipeline(mode, 'copy');
    if (!res.ok) {
      safariCopy?.cancel();
      showErrorToast(res);
      return;
    }
    const md = assembleMarkdown(res.markdown);
    try {
      if (safariCopy) await safariCopy.finish(md);
      else await navigator.clipboard.writeText(md);
      setResult(res.markdown, res.title, res.fallbackTriggered);
      // Phase 3 D-02 + D-01: enable Edit tab + seed editor draft.
      useClipperStore.getState().setEditTabActive(true);
      useClipperStore.getState().setMdDraft(res.markdown);
      toast.success(chrome.i18n.getMessage('toast_copied_to_clipboard'));
      // D-38 — clipboard write confirmed.
      await recordSuccessfulClip();
      const origin = safeOrigin(res.url);
      if (origin) await saveLastDest(origin, 'copy');
      useClipperStore.getState().setLastDestination('copy'); // V3
    } catch {
      try {
        await browser.runtime.sendMessage({
          type: 'COPY_TO_CLIPBOARD',
          text: md,
        });
        setResult(res.markdown, res.title, res.fallbackTriggered);
        // Phase 3 D-02 + D-01: enable Edit tab + seed editor draft.
        useClipperStore.getState().setEditTabActive(true);
        useClipperStore.getState().setMdDraft(res.markdown);
        toast.success(chrome.i18n.getMessage('toast_copied_to_clipboard'));
        // D-38 — offscreen COPY_TO_CLIPBOARD fallback also landed the text.
        await recordSuccessfulClip();
        const origin = safeOrigin(res.url);
        if (origin) await saveLastDest(origin, 'copy');
        useClipperStore.getState().setLastDestination('copy'); // V3
      } catch (err) {
        showErrorToast(toErrorEnvelope(err));
      }
    }
  }

  /**
   * LIVE-17 — pre-grant the vault for a clip that is being HELD.
   *
   * A guided clip on a paginating AI-chat page is finalized HEADLESSLY by the
   * service worker, minutes later, with the popup long gone. That path writes
   * through the offscreen document, which has no user activation, so
   * `ensurePermission` there must pass `canRequest:false` and can only report
   * NEEDS_REPROMPT — it can never re-grant. Chrome's persistent FSA permission
   * still degrades to 'prompt' once per browser session (documented in
   * vault/permission.ts), so a perfectly configured vault reaches the finalize
   * un-granted and the clip dies at the LAST step, after the user has done all
   * the scrolling. Measured live on claude/chatgpt/gemini clips: "vault
   * permission failure, I need to regrant".
   *
   * The popup is the only context that can fix this, and only right now: the
   * click's transient activation survives the `runPipeline` await
   * (`requestPermission` does — only a FRESH `showDirectoryPicker` does not),
   * so re-granting HERE makes the later headless write find 'granted'.
   *
   * Best-effort by design. If the user denies or the handle is gone we still
   * return, because the held clip is already running on the page and the
   * banner owns its outcome — the finalize will report its own failure through
   * the CR-04 channel rather than being silently pre-empted here.
   */
  async function pregrantVaultForHeldClip(): Promise<void> {
    try {
      await ensureGrantedVault();
    } catch (err) {
      // Still never breaks the held clip — but it must not vanish either.
      // This catch was empty, and the failure it hides is the actual defect:
      // `requestPermission()` throws SecurityError once the click's transient
      // activation has expired, and `showDirectoryPicker` (the D-03
      // fall-through) cannot survive an await chain at all. Both leave the
      // grant un-obtained, the clip is held anyway, and the user finds out
      // minutes later from the banner. The upfront dance below is what stops
      // this being reached on a guided surface; this line is what makes it
      // visible if it ever is.
      console.warn(
        '[ClipTab] Pre-grant for a held clip failed — the headless finalize ' +
          'may find the vault un-granted and fall back to Downloads.',
        err,
      );
    }
  }

  async function handleVaultSave() {
    if (!isYamlValid()) return;

    // Step 1: popup-proactive permission dance (gesture-bound).
    const granted = await ensureGrantedVault();
    if (!granted) return; // user cancelled OR cloud-sync alert pending

    // Step 2: extract + convert (Phase 1 pipeline).
    reset();
    const res = await runPipeline(mode, 'vault');
    if (!res.ok) {
      // No pre-grant here, deliberately (vault-regrant-false-aichat). LIVE-17
      // added one on this branch, but Step 1 above already granted inside the
      // fresh activation seconds ago, so a second `ensureGrantedVault()` reads
      // 'granted' and returns — it could never change any state. Dead code
      // wearing a fix's comment is worse than none: it is why this bug was
      // believed fixed. The held clip's real exposure is that the grant can
      // lapse before the headless finalize runs minutes later, which no popup
      // call can prevent; the pipeline now degrades to a download instead of
      // destroying the clip (see contextMenus.ts isVaultGrantLapsed).
      showErrorToast(res);
      return;
    }

    // Step 3: dispatch SAVE_TO_VAULT.
    setStatus({ kind: 'saving' });
    const finalMd = assembleMarkdown(res.markdown);
    const images = buildImageRefs(res.imageMap);
    const saveRes = (await browser.runtime.sendMessage({
      type: 'SAVE_TO_VAULT',
      markdown: finalMd,
      title: title || res.title,
      vaultId: granted.id,
      imageMode,
      wikilink: false, // vault destination uses relative-path Markdown
      images,
    })) as
      | { ok: true; savedAs: string; attachmentsRel: string; imagesWritten: number }
      | { ok: false; error: { message: string; code?: string } }
      | undefined;

    if (saveRes?.ok) {
      setResult(res.markdown, res.title, res.fallbackTriggered);
      // Phase 3 RESEARCH Pitfall 8: capture the saved filename so Edit-tab
      // Re-save (plan-05) can true-overwrite even when user edits title in
      // YAML. Set BEFORE editTabActive flip so plan-05 reads it on activation.
      setOriginalSavedFilename(saveRes.savedAs);
      // Phase 3 D-02 + D-01: enable Edit tab + seed editor draft on first
      // successful clip. getState() to write without re-rendering this
      // handler's closure (matches Phase 1/2 destination-handler idiom).
      useClipperStore.getState().setEditTabActive(true);
      useClipperStore.getState().setMdDraft(res.markdown);
      fireSaveToasts(granted.name, saveRes.savedAs, res.imageStats);
      // D-38 — vault write acknowledged by the offscreen handler. The SW
      // never sees SAVE_TO_VAULT, so this is the only place it can count.
      await recordSuccessfulClip();
      const origin = safeOrigin(res.url);
      if (origin) await saveLastDest(origin, 'vault');
      useClipperStore.getState().setLastDestination('vault'); // V3
      return;
    }

    // Defense-in-depth: handle silently revoked between popup grant and
    // offscreen save. Do NOT re-invent a banner or call requestPermission
    // from this nested await context. The user's NEXT click on the vault
    // icon naturally re-runs handleVaultSave from a fresh activation,
    // which re-runs the dance and recovers.
    if (saveRes && !saveRes.ok && saveRes.error?.code === 'NEEDS_REPROMPT') {
      showErrorToast({
        ok: false,
        error: {
          message: chrome.i18n.getMessage('toast_vault_access_lost_mid_save'),
        },
      });
      return;
    }
    showErrorToast(saveRes && !saveRes.ok ? saveRes : undefined);
  }

  /**
   * P2 Firefox (quick-261031-3nw): Obsidian without a folder vault. Firefox
   * has no showDirectoryPicker, so the note cannot be written into the vault
   * first. A short clip goes in the URI (`obsidian://new?content=`, the same
   * route the background uses when no vault is set); a long one goes through
   * the clipboard (`obsidian://new?clipboard`).
   */
  async function handleObsidianWithoutVault() {
    reset();
    // P3 Safari: a long clip goes to Obsidian through the clipboard, and
    // Safari allows that write only right after the click (see handleCopy).
    // Start it now; it is filled for a long clip and dropped for a short one.
    const safariCopy = import.meta.env.SAFARI ? startSafariClipboardWrite() : null;
    const res = await runPipeline(mode, 'obsidian');
    if (!res.ok) {
      safariCopy?.cancel();
      showErrorToast(res);
      return;
    }
    const finalMd = assembleMarkdown(res.markdown);
    const fileHint = title || res.title;
    try {
      let uri: string;
      if (shouldFallback(finalMd, undefined, fileHint)) {
        if (safariCopy) await safariCopy.finish(finalMd);
        else await navigator.clipboard.writeText(finalMd);
        uri = buildObsidianClipboardUri(fileHint);
      } else {
        safariCopy?.cancel();
        uri = buildObsidianDispatch({
          content: finalMd,
          file: fileHint,
          fsaConfigured: false,
        }).uri;
      }
      await browser.runtime.sendMessage({ type: 'OBSIDIAN_OPEN', uri });
      setResult(res.markdown, res.title, res.fallbackTriggered);
      useClipperStore.getState().setEditTabActive(true);
      useClipperStore.getState().setMdDraft(res.markdown);
      toast.success(
        chrome.i18n.getMessage('toast_opened_in_obsidian_format', [
          sanitizeFilename(fileHint) + '.md',
        ]),
      );
      await recordSuccessfulClip();
      const origin = safeOrigin(res.url);
      if (origin) await saveLastDest(origin, 'obsidian');
      useClipperStore.getState().setLastDestination('obsidian');
    } catch (err) {
      showErrorToast(toErrorEnvelope(err));
    }
  }

  async function handleObsidian() {
    if (!isYamlValid()) return;
    if (!isFsaPersistentSupported()) {
      await handleObsidianWithoutVault();
      return;
    }

    // Vault upfront-needed cases (C-8 gesture preservation, quick-260524-t0q):
    //   - !vault.configured (first-time clip; if it turns out to be
    //     long, we need the picker, and showDirectoryPicker cannot survive
    //     the awaited runPipeline). When vault.configured is already true,
    //     we defer the permission dance (requestPermission DOES survive
    //     the await; only the FRESH picker doesn't).
    //   - guidedSurface (NEW — vault-regrant-false-aichat). On a paginating
    //     AI-chat page runPipeline answers GUIDED_PENDING and the clip is
    //     finalized HEADLESSLY minutes later, so the grant has to exist before
    //     we return. Deferring it was the bug: the deferred call ran AFTER the
    //     runPipeline await, and on these DOM-heavy pages that await can
    //     outlast the ~5s transient-activation window `requestPermission()`
    //     needs. "requestPermission DOES survive the await" holds for a fast
    //     article; it is not a guarantee, and this is the one path where
    //     losing the coin flip costs the user minutes of scrolling.
    const obsidianNeedsVaultUpfront = !vault.configured || guidedSurface;

    let granted: VaultRow | null = null;
    if (obsidianNeedsVaultUpfront) {
      // First-time / no-vault path: explanatory toast THEN picker, all in
      // the same synchronous gesture chain (toast.info is sync; sonner
      // doesn't await). The toast tells the user WHY the picker is opening
      // before the OS chooser steals focus.
      if (!vault.configured) {
        toast.info(
          chrome.i18n.getMessage('toast_obsidian_picker_pre_prompt'),
        );
      }
      granted = await ensureGrantedVault();
      if (!granted) {
        // User cancelled the picker (or cloud-sync alert is pending).
        // No pipeline ran yet — there's no markdown to clipboard-fallback
        // with. Just show the cancel toast + bail. The cancel-path
        // clipboard-fallback applies ONLY when runPipeline has produced
        // content; in this "first-time + cancelled" sub-case, the user
        // simply needs to retry after configuring a vault (or pick a
        // different destination).
        if (!vault.configured) {
          toast.info(
            chrome.i18n.getMessage('toast_obsidian_picker_cancelled_no_content'),
          );
        }
        return;
      }
    }

    reset();
    const res = await runPipeline(mode, 'obsidian');
    if (!res.ok) {
      // BACKSTOP, not the main path (vault-regrant-false-aichat). On a guided
      // surface `obsidianNeedsVaultUpfront` already granted above, inside the
      // click, so this call reads 'granted' and returns. It stays for the one
      // case that predicate cannot cover: `guidedSurface` is resolved from the
      // tab URL at popup MOUNT, so a tab that navigated into a conversation
      // afterwards — or whose URL we could not read — reaches GUIDED_PENDING
      // with no upfront grant. Late is worse than early here, but it is far
      // better than never, and it now says so when it fails.
      if (res.error?.code === 'GUIDED_PENDING') await pregrantVaultForHeldClip();
      showErrorToast(res);
      return;
    }

    const finalMd = assembleMarkdown(res.markdown);
    const fileHint = title || res.title;

    // obsidian-opens-nothing-shown CYCLE-2 / Fix B (2026-06-21):
    // ALL clips — short and long — now materialize the note the SAME way:
    // the EXTENSION FSA-writes the .md into the vault's Clippings/ dir
    // (SAVE_TO_VAULT) and then dispatches obsidian://open?file=Clippings/<name>.md
    // to open an ALREADY-EXISTING file. We no longer delegate note CREATION
    // to obsidian://new for short clips — that path focused Obsidian but
    // created no note (no resolvable vault=; the FSA handle.name != the
    // Obsidian vault name, so it cannot be passed as vault=). The large-clip
    // case is the existence proof that the FSA-write + obsidian://open
    // mechanism works end-to-end.
    //
    // Accepted trade-off: short clips now also require a granted vault handle,
    // so a first-time user gets the folder picker on a small clip too. That's
    // acceptable — the destination IS an Obsidian vault. The former size-gated
    // short branch (obsidian://new) is gone; both small and large clips now
    // converge on the SAVE_TO_VAULT + obsidian://open mechanism below.

    // If we don't yet have `granted` (vault was already configured, so we
    // skipped the upfront dance), run ensureGrantedVault now —
    // requestPermission DOES survive the runPipeline await chain (only a
    // fresh showDirectoryPicker doesn't).
    if (!granted) {
      granted = await ensureGrantedVault();
      if (!granted) {
        // Vault was configured but user denied / cancelled re-grant.
        // We DO have content this time — fall back to clipboard with
        // an explanatory toast.
        try {
          await navigator.clipboard.writeText(finalMd);
        } catch {
          try {
            await browser.runtime.sendMessage({
              type: 'COPY_TO_CLIPBOARD',
              text: finalMd,
            });
          } catch (err) {
            showErrorToast(toErrorEnvelope(err));
            return;
          }
        }
        setResult(res.markdown, res.title, res.fallbackTriggered);
        useClipperStore.getState().setEditTabActive(true);
        useClipperStore.getState().setMdDraft(res.markdown);
        toast.info(
          chrome.i18n.getMessage('toast_obsidian_picker_cancelled_clipboard_fallback'),
        );
        console.warn(
          '[obsidian] Long clip + vault-permission denied: content copied to clipboard; ' +
            'obsidian:// NOT dispatched (DEST-04: no plugin requirement).',
        );
        // D-38 — the obsidian:// dispatch was abandoned, but the content
        // DID reach the user's clipboard; that is a destination success.
        await recordSuccessfulClip();
        const origin = safeOrigin(res.url);
        if (origin) await saveLastDest(origin, 'copy');
        useClipperStore.getState().setLastDestination('copy');
        return;
      }
    }

    // Long clip + vault granted → SAVE_TO_VAULT first, then
    // obsidian://open?file=<saved>. Mirrors the SW long+vault flow.
    setStatus({ kind: 'saving' });
    const images = buildImageRefs(res.imageMap);
    const saveRes = (await browser.runtime.sendMessage({
      type: 'SAVE_TO_VAULT',
      markdown: finalMd,
      title: fileHint,
      vaultId: granted.id,
      imageMode,
      images,
    })) as
      | { ok: true; savedAs: string; attachmentsRel: string; imagesWritten: number }
      | { ok: false; error: { message: string; code?: string } }
      | undefined;

    if (saveRes && !saveRes.ok && saveRes.error?.code === 'NEEDS_REPROMPT') {
      showErrorToast({
        ok: false,
        error: {
          message:
            'Vault access lost mid-save — click vault again to retry.',
        },
      });
      return;
    }
    if (!saveRes?.ok) {
      showErrorToast(saveRes && !saveRes.ok ? saveRes : undefined);
      return;
    }

    // quick-260524-ve3: yield ~250 ms for Obsidian's chokidar/fsevents
    // vault watcher to index the .md we just wrote BEFORE we dispatch
    // obsidian://open?file=<savedAs> (which is an INDEX lookup, not a
    // filesystem scan). Without this, first-clip on macOS racey-fails
    // with "File '<name>.md' not found" and Obsidian uniquifies the
    // file on the retry (`-1.md`, `-2.md`, ...). DO NOT REMOVE as
    // "dead code" — the delay is doing real work even though it looks
    // like a no-op. See: src/lib/destinations/vault.ts post-write
    // visibility check (Task 1) which already confirmed the FSA layer
    // sees the file; the delay is for Obsidian's watcher, not FSA.
    await delay(250);

    // Fix B (obsidian-opens-nothing-shown CYCLE-2): build the obsidian://open
    // URI directly from the FSA-written path. We do NOT route through
    // buildObsidianDispatch here because that builder re-probes content size
    // and would emit obsidian://new for SHORT clips — the exact broken
    // create-verb path we are eliminating. Now that every clip is FSA-written
    // to the vault first, the dispatch is always an "open already-existing
    // file" action regardless of size. vault= intentionally omitted (the FSA
    // handle.name != the Obsidian vault name; Obsidian uses the active vault).
    const finalDispatch = buildObsidianDispatch({
      content: finalMd,
      file: fileHint,
      // vault param intentionally omitted — see note above.
      fsaConfigured: true,
      fsaSavedPath: saveRes.savedAs,
      forceOpen: true,
    });
    try {
      await browser.runtime.sendMessage({
        type: 'OBSIDIAN_OPEN',
        uri: finalDispatch.uri,
      });
      setResult(res.markdown, res.title, res.fallbackTriggered);
      // Phase 3 RESEARCH Pitfall 8: capture saved filename for Edit-tab Re-save.
      setOriginalSavedFilename(saveRes.savedAs);
      useClipperStore.getState().setEditTabActive(true);
      useClipperStore.getState().setMdDraft(res.markdown);
      toast.success(chrome.i18n.getMessage('toast_long_clip_saved_obsidian'));
      // D-38 — ONE increment for the whole SAVE_TO_VAULT → obsidian://open
      // sequence, not one per step.
      await recordSuccessfulClip();
      const origin = safeOrigin(res.url);
      if (origin) await saveLastDest(origin, 'obsidian');
      useClipperStore.getState().setLastDestination('obsidian');
    } catch (err) {
      showErrorToast(toErrorEnvelope(err));
    }
  }

  async function handleRecapture() {
    if (!isYamlValid()) return;
    reset();
    const res = await runPipeline(mode);
    if (!res.ok) {
      showErrorToast(res);
      return;
    }
    setResult(res.markdown, res.title, res.fallbackTriggered);
    toast.success(chrome.i18n.getMessage('toast_re_captured'));
  }

  /**
   * "Change folder…" + "Pick different folder": user wants a DIFFERENT
   * folder. Must ALWAYS open showDirectoryPicker — bypassing
   * ensureGrantedVault's queryPermission='granted' early-return (which would
   * just return the existing vault, making "Change folder" a no-op when the
   * current handle is still permitted).
   *
   * Discards any active cloud-sync warning first (it applied to the current
   * handle, not the new one). Cancellation and persistence flow through the
   * same handlePickerError + persistPickedVault helpers as the dance.
   */
  async function handleChangeFolder() {
    // Discard any active alerts — they applied to the previous handle.
    setCloudSyncWarning(null);
    setObsidianBridgeWarning(null);
    let picked: FileSystemDirectoryHandle;
    try {
      picked = await window.showDirectoryPicker({ mode: 'readwrite' });
    } catch (err) {
      handlePickerError(err);
      return;
    }
    await persistPickedVault(picked, /*successToast=*/ false);
  }

  const busy =
    status.kind === 'extracting' ||
    status.kind === 'converting' ||
    status.kind === 'fetching-images' ||
    status.kind === 'saving';

  // Phase 3 plan-05: TooltipProvider lives inside ClipTab now (was in App.tsx
  // wrapping all 3 tabs). The Edit and Settings TabsTriggers no longer use
  // Tooltips ("Coming soon" wrappers were removed when those tabs activated),
  // so the provider serves ClipTab's Re-capture button AND (quick-260610-i3n)
  // the three Zone-4 capture-mode segment tooltips. Scoping it here keeps the
  // App shell tooltip-free and the popup tooltip-functional.
  return (
    <TooltipProvider delayDuration={500}>
    <div className="flex flex-col h-full gap-3">
      {/* Zone 2 (D-05): editable title */}
      <Input
        type="text"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder={chrome.i18n.getMessage('ui_field_page_title')}
        className="h-8 text-sm font-medium"
        disabled={busy}
      />


      {/* Zone 3 (3-way mutex per UI-SPEC §Alert mutex zone 3):
          CloudSyncAlert > ObsidianBridgeAlert > FrontmatterSection.
          Phase 3 D-24 cascade: CloudSyncAlert's onAcknowledged callback
          fires the obsidian probe AFTER cloud-sync is acked, so the
          alerts cascade sequentially on a single FSA pick. */}
      {cloudSyncWarning ? (
        <CloudSyncAlert
          onPickDifferent={handleChangeFolder}
          onAcknowledged={async () => {
            const pending = pendingPickRef.current;
            if (!pending) return;
            await runPostPickChecks(pending.handle, pending.handleId);
          }}
        />
      ) : obsidianBridgeWarning ? (
        <ObsidianBridgeAlert onPickDifferent={handleChangeFolder} />
      ) : (
        <FrontmatterSection busy={busy} />
      )}

      {/* Zone 4 (D-03): mode segmented control + Re-capture */}
      {/* Phase 4 plan-13: user-driven mode flip persists via flipMode so
          the SW keyboard-shortcut handler picks up the user's intent. */}
      {/* quick-260810-01f (amended by quick-260810-ii4) — `min-w-0` on the group
          is still load-bearing. The group root is inline-flex, so its automatic
          minimum size floors at min-content; now that the labels wrap, that floor
          is the longest single WORD rather than the whole nowrap string, but it
          is still a floor. min-w-0 is what lets the group shrink inside this
          276px row instead of shoving Re-capture and the overflow menu outside
          the 300px popup body. */}
      <div className="flex items-center gap-2">
        <ToggleGroup
          type="single"
          value={mode}
          onValueChange={(v) => {
            if (v) void flipMode(v as CaptureMode);
          }}
          className="flex-1 min-w-0 items-stretch"
          disabled={busy}
        >
          {/* quick-260610-i3n — explanatory tooltips per mode segment.
              Composition: ToggleGroupItem asChild wrapping TooltipTrigger
              (INVERTED vs the Re-capture button below). Both Radix primitives
              write `data-state` onto the same rendered button via Slot;
              with TooltipTrigger-outermost (Composition A) the tooltip's
              `data-state="closed"` clobbered the toggle's 'on'/'off' —
              e2e Group A's `toHaveAttribute('data-state', 'on')` failed
              with Received "closed". Making the toggle the OUTER Slot means
              its props are spread LAST onto TooltipTrigger's button, so the
              toggle's data-state wins the merge. */}
          {/* quick-260810-ii4 — long translations WRAP here instead of being
              clipped, so the inner span is `whitespace-normal` + `leading-tight`
              (no truncate: that utility bundles overflow-hidden, text-ellipsis
              AND white-space:nowrap, and all three block wrapping). Keep the
              span block-level, full-width and text-center.
              `items-stretch` on the group is load-bearing: it beats ToggleGroup's
              own `items-center`, and without it only the segment that wraps grows
              tall while its short siblings keep their natural height and float
              centered — that is exactly the misalignment bug this row already
              had once.
              `h-auto` overrides the fixed `h-7` that size="sm" bakes in via
              toggleVariants (a fixed height cannot grow to fit two or three
              lines), and `min-h-7` floors it so single-line locales like English
              stay at the original 28px and render pixel-identical.
              `px-0` is still load-bearing for horizontal room: size="sm" adds
              10px of side padding and a full-width span lays out inside the
              CONTENT box (45px) rather than the padding box (65px).
              All of these are caller-side overrides that win only because cn()
              runs tailwind-merge, which drops the component's conflicting
              utilities in favor of the ones passed in here. */}
          <Tooltip>
            <ToggleGroupItem
              asChild
              value="auto"
              className="flex-1 min-w-0 text-xs px-0 py-1 h-auto min-h-7" size="sm"
            >
              <TooltipTrigger>
                <span className="block w-full text-center leading-tight whitespace-normal">
                  {chrome.i18n.getMessage('ui_extraction_mode_auto')}
                </span>
              </TooltipTrigger>
            </ToggleGroupItem>
            <TooltipContent>
              {chrome.i18n.getMessage('ui_mode_tooltip_auto')}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <ToggleGroupItem
              asChild
              value="full-page"
              className="flex-1 min-w-0 text-xs px-0 py-1 h-auto min-h-7" size="sm"
            >
              <TooltipTrigger>
                <span className="block w-full text-center leading-tight whitespace-normal">
                  {chrome.i18n.getMessage('ui_full_page')}
                </span>
              </TooltipTrigger>
            </ToggleGroupItem>
            <TooltipContent>
              {chrome.i18n.getMessage('ui_mode_tooltip_full_page')}
            </TooltipContent>
          </Tooltip>
          <Tooltip>
            <ToggleGroupItem
              asChild
              value="selection"
              className="flex-1 min-w-0 text-xs px-0 py-1 h-auto min-h-7" size="sm"
            >
              <TooltipTrigger>
                <span className="block w-full text-center leading-tight whitespace-normal">
                  {chrome.i18n.getMessage('ui_selection')}
                </span>
              </TooltipTrigger>
            </ToggleGroupItem>
            <TooltipContent>
              {chrome.i18n.getMessage('ui_mode_tooltip_selection')}
            </TooltipContent>
          </Tooltip>
        </ToggleGroup>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={handleRecapture}
              disabled={busy}
              aria-label={chrome.i18n.getMessage('ui_re_capture')}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {chrome.i18n.getMessage('ui_re_capture')}
          </TooltipContent>
        </Tooltip>

      </div>

      {/* Zone 5: Template selector (Phase 3 D-07 — real Select replaces the
          Phase 1 D-02 disabled placeholder). Items: built-ins first, then user
          templates, each row showing name + [built-in]/[user] badge. The
          active value is `selectedTemplateId` (manual override) ?? `appliedTemplateId`
          (auto-pick) ?? 'builtin:article' (universal fallback). */}
      <Select
        value={
          selectedTemplateId ?? appliedTemplateId ?? 'builtin:article'
        }
        onValueChange={(id) => {
          const t = availableTemplates.find((x) => x.id === id);
          if (!t) return;
          // Build the interpolator ctx from current popup state. Selection /
          // content / wordCount are best-effort here — full ctx is rebuilt
          // in offscreen at clip time. This applyTemplate call only re-pre-fills
          // the YAML editor (D-12) so the user sees the new template's
          // properties immediately.
          const tab0 = '';
          const ctxInput = {
            title,
            url: tab0,
            author: '',
            published: '',
            description: '',
            site: '',
            content: '',
            selection: '',
            tags: 'clippings',
            wordCount: 0,
          };
          const applied = applyTemplateAction(t, ctxInput, false);
          if (!applied) {
            // RESEARCH Open Question 6: yamlEdited === true; require
            // explicit user gesture to overwrite.
            const ok = window.confirm(
              chrome.i18n.getMessage(
                'ui_confirm_switching_templates_will_discard_yaml',
              ),
            );
            if (ok) applyTemplateAction(t, ctxInput, true);
          }
        }}
        // Phase 07.1 plan-03 Task 3 — was `disabled={busy}`, which is the
        // measured cause of the "template dropdown does not open" report.
        //
        // `busy` covers extracting | converting | fetching-images | saving,
        // and runPipeline sets `extracting` BEFORE awaiting CLIP_TAB. On an
        // ordinary page that await is milliseconds, so the lockout is
        // invisible. On chatgpt.com / claude.ai / gemini the content script
        // first runs the AI-chat capture helper, whose scroll sweep is
        // budgeted at 10-12s (timeoutMs in src/lib/site-rules/capture/*.ts) —
        // so on exactly the pages where the regression was reported, every
        // clip attempt killed this control for 10-12 seconds with no visual
        // explanation.
        //
        // The template Select is a pre-clip INPUT, not an action, so it does
        // not need the destination buttons' lockout. It is disabled only from
        // `converting` onward: by then runPipeline has already READ
        // `selectedTemplateId ?? appliedTemplateId` and dispatched
        // CLIP_REQUEST, so a later change could not affect the in-flight clip
        // and would only leave the label disagreeing with the saved file.
        // The long `extracting` window, where a change is still honored, stays
        // interactive.
        disabled={busy && status.kind !== 'extracting'}
      >
        <SelectTrigger
          className="h-8 text-sm"
          aria-label={chrome.i18n.getMessage('ui_template')}
        >
          <SelectValue placeholder={chrome.i18n.getMessage('ui_default')} />
        </SelectTrigger>
        <SelectContent>
          {availableTemplates.map((t) => {
            // quick-260810-1i0 — built-ins render their localized display name;
            // user-authored templates keep their raw name verbatim (user data is
            // never translated). Hoisted to a const because
            // `noUncheckedIndexedAccess` types the bare lookup as
            // `string | undefined` and TS does not narrow a repeated index
            // expression keyed on a property access.
            const labelKey = BUILTIN_TEMPLATE_LABEL_KEYS[t.id];
            return (
              <SelectItem key={t.id} value={t.id}>
                <span className="flex items-center gap-2">
                  <span>
                    {labelKey ? chrome.i18n.getMessage(labelKey) : t.name}
                  </span>
                  <Badge variant="secondary" className="text-[10px]">
                    {t.id.startsWith('builtin:')
                      ? chrome.i18n.getMessage('ui_badge_built_in')
                      : chrome.i18n.getMessage('ui_badge_user')}
                  </Badge>
                </span>
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>

      {/* quick-260906-gej — the rescue offer, immediately above the
          destinations because that is what it is: one more way to get this
          clip into the vault. Renders NOTHING when nothing is pending, so it
          costs an ordinary popup open a single null check. */}
      <VaultRescueRow
        pending={vaultRescue.pending}
        busy={vaultRescue.busy}
        onRescue={() => {
          // Called synchronously from the click so the grant inside `rescue`
          // still holds the activation. `void` rather than await: React's
          // onClick must stay sync, and the hook owns every failure path.
          void vaultRescue.rescue();
        }}
      />

      {/* Zone 6: 4-icon destination row (D-05 Phase 2). Free edition:
          download / copy / vault / obsidian (the Gist destination is Pro
          and is absent). */}
      <DestinationRow
        busy={busy}
        onDownload={handleDownload}
        onCopy={handleCopy}
        onVault={handleVaultSave}
        onObsidian={handleObsidian}
      />

      {/* Zone 7: path chip (only when vault configured) */}
      <PathChip onChangeFolder={handleChangeFolder} />

      {/* Zone 8: inline status line */}
      <StatusLine />

      {/* Spacer pushes token footer to the bottom */}
      <div className="flex-1" />

      {/* Zone 9: token estimator footer (D-06 + D-17) */}
      <TokenFooter />
    </div>
    </TooltipProvider>
  );
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}
