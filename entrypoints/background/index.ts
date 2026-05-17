// entrypoints/background/index.ts
//
// SW orchestration. Phase 1 baseline (DOWNLOAD_MARKDOWN, CLIP_REQUEST)
// extended with Phase 2 message kinds:
//
//   - OBSIDIAN_OPEN  → chrome.tabs.update({url}) directly. Does NOT touch
//                      offscreen — Obsidian URI dispatch is a tab navigation,
//                      not a Defuddle/Turndown task.
//   - PICK_VAULT_FOLDER → defensive completeness only. The popup MUST call
//                      showDirectoryPicker() directly inside its click
//                      handler to preserve transient activation; SW returns
//                      a NEEDS_REPROMPT envelope so any stray relay attempt
//                      surfaces gracefully rather than silently failing.
//
// SAVE_TO_VAULT and COPY_TO_CLIPBOARD are NOT relayed by the SW (BL-01 /
// 02-REVIEW.md). Both are received DIRECTLY by the offscreen document via
// browser.runtime.sendMessage broadcast — MV3 delivers the message to
// every extension context with an onMessage listener except the sender.
// Pre-fix the SW listener also matched these types and re-fired them at
// offscreen, causing a duplicate save (`-2.md` suffix on the second pass)
// and a wasted clipboard write. The SW-context senders in contextMenus.ts
// also use runtime.sendMessage; SWs don't receive their own messages, so
// those callers continue to reach offscreen unchanged.
//
// Offscreen-document liveness: the popup ALWAYS dispatches CLIP_REQUEST
// before SAVE_TO_VAULT or the clipboard fallback. CLIP_REQUEST goes
// through this SW which calls ensureOffscreenDocument(), so by the time
// the popup fires SAVE_TO_VAULT / COPY_TO_CLIPBOARD the offscreen page is
// guaranteed to be alive.
//
// Each new branch calls `Schema.safeParse(msg)` BEFORE acting (continuation
// of the Phase 1 T-1-MSG-CHK / T-IPC-01 mitigation pattern).

import { setupContextMenus, handleContextMenuClick, downloadMarkdown } from './contextMenus';
import { handleCommand } from './commands';
import { ensureOffscreenDocument } from './offscreen';
import { getImageMode } from '@/lib/images/modes';
import {
  ClipperMessageSchema,
  DownloadMarkdownSchema,
  ObsidianOpenSchema,
  PickVaultFolderSchema,
} from '../../src/lib/messages/types';
// Phase 3 imports — `@/...` alias per plan-03 convention decision (existing
// `../../src/...` lines for Phase 1/2 are intentionally untouched).
import {
  ApplyTemplateSchema,
  GetTemplateListSchema,
  RunPickerSchema,
  PickerResultSchema,
  RunSiteRuleSchema,
} from '@/lib/messages/types';
import { autoPickTemplate } from '@/lib/templates/autoPick';
import { loadUserTemplates } from '@/lib/templates/storage';
import type { Template } from '@/lib/templates/schema';
import { articleTemplate } from '@/lib/templates/builtin/article';
import { aiChatTemplate } from '@/lib/templates/builtin/aiChat';
import { arxivTemplate } from '@/lib/templates/builtin/arxiv';
import { resolveSiteRule } from '@/lib/site-rules/registry';
import { startPicker } from '@/lib/picker/inject';
// stopIdleTimer is exported by the module but not used at SW boot — it's
// reserved for chrome.runtime.onSuspend wiring in v1.1.
import { startIdleTimer, resetIdleTimer } from '@/lib/offscreen/idleTimer';

const OFFSCREEN_IDLE_MS = 60_000; // D-22

/**
 * D-22: arm the offscreen idle-close timer and wire its expiry to
 * chrome.offscreen.closeDocument. Idempotent — multiple calls re-arm
 * with the same threshold + callback. Called on SW boot AND on every
 * branch that touches the offscreen document; resetIdleTimer() pushes
 * the close out by another 60s on each PROCESS_HTML / SAVE_TO_VAULT
 * dispatch. The race-safe ensureOffscreenDocument from plan-01 reopens
 * cleanly on the next clip.
 */
function armIdleTimer(): void {
  startIdleTimer(() => {
    void closeOffscreenSilently();
  }, OFFSCREEN_IDLE_MS);
}

async function closeOffscreenSilently(): Promise<void> {
  try {
    const off = (browser as unknown as {
      offscreen?: { closeDocument?: () => Promise<void> };
    }).offscreen;
    if (off?.closeDocument) {
      await off.closeDocument();
    }
  } catch {
    // No-op — closeDocument throws if no offscreen exists or one is
    // already closing. The race-safe ensureOffscreenDocument helper
    // will re-create on the next clip.
  }
}

export default defineBackground({
  main() {
    // Context menus: register on install + on startup (idempotent removeAll inside)
    browser.runtime.onInstalled.addListener(() => setupContextMenus());
    browser.runtime.onStartup?.addListener?.(() => setupContextMenus());

    // D-22: arm the offscreen idle-close timer at SW boot. resetIdleTimer()
    // is called from each PROCESS_HTML / SAVE_TO_VAULT dispatch (in the
    // pipeline closure above and in the CLIP_REQUEST branch below).
    armIdleTimer();

    // Context menu clicks
    browser.contextMenus.onClicked.addListener((info, tab) => {
      void handleContextMenuClick(info, tab);
    });

    // Keyboard commands (UI-03)
    browser.commands.onCommand.addListener((command) => {
      void handleCommand(command);
    });

    // Message orchestration: popup -> SW -> offscreen / downloads / tabs
    browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      // W-04 / 02-REVIEW.md — defense-in-depth sender check. The
      // extension's manifest declares no `externally_connectable` block,
      // so in-browser only our own contexts (popup, content script,
      // offscreen) can send messages here. But if a future PR adds an
      // externally_connectable origin for some unrelated reason, every
      // listed origin would gain access to privileged handlers
      // (DOWNLOAD_MARKDOWN writes to disk, SAVE_TO_VAULT used to). The
      // sender.id check ignores any inbound that doesn't originate from
      // our own extension, regardless of how loose the manifest grows.
      if (sender.id !== browser.runtime.id) return false;
      (async () => {
        try {
          // DOWNLOAD_MARKDOWN: popup-triggered download (DEST-01)
          const dl = DownloadMarkdownSchema.safeParse(msg);
          if (dl.success) {
            await downloadMarkdown(dl.data.markdown, dl.data.filename);
            sendResponse({ ok: true });
            return;
          }
          // CLIP_REQUEST: popup-triggered full pipeline run
          const parsed = ClipperMessageSchema.safeParse(msg);
          if (parsed.success && parsed.data.type === 'CLIP_REQUEST') {
            await ensureOffscreenDocument();
            // D-22: every offscreen-touching dispatch resets the idle close
            // countdown. Single call site at the top of the branch keeps the
            // dispatcher's surface area tight.
            resetIdleTimer();
            const imageMode = await getImageMode();
            // Resolve user templates here (SW context has reliable
            // chrome.storage; offscreen does NOT — see comment ~line 160
            // in offscreen/main.ts). For builtin:* ids we forward
            // templateId only and let offscreen pick the static import;
            // for user-defined ids we resolve via loadUserTemplates and
            // forward the full Template object so offscreen never
            // touches chrome.storage on the clip path.
            let resolvedTemplate: Template | undefined;
            const templateId = parsed.data.templateId;
            if (templateId && !templateId.startsWith('builtin:')) {
              try {
                const userMap = await loadUserTemplates();
                resolvedTemplate = userMap[templateId];
              } catch {
                // Storage corruption / parse failure → defer to
                // offscreen's builtin:article fallback by leaving
                // resolvedTemplate undefined.
              }
            }
            const result = await browser.runtime.sendMessage({
              type: 'PROCESS_HTML',
              html: parsed.data.html,
              url: parsed.data.url,
              mode: parsed.data.mode,
              imageMode,
              ...(templateId ? { templateId } : {}),
              ...(resolvedTemplate ? { template: resolvedTemplate } : {}),
            });
            sendResponse(result);
            return;
          }
          // SAVE_TO_VAULT and COPY_TO_CLIPBOARD intentionally have NO
          // SW-side relay branch (BL-01 / 02-REVIEW.md). MV3 broadcasts
          // browser.runtime.sendMessage to every extension context with
          // an onMessage listener except the sender, so the offscreen
          // document already receives these messages directly from the
          // popup. A relay here would cause the offscreen handler to fire
          // twice — duplicate .md write with a `-2.md` suffix, wasted
          // clipboard round-trip. SW-context callers in contextMenus.ts
          // use the same broadcast and continue to reach offscreen because
          // SWs don't receive their own messages.

          // OBSIDIAN_OPEN (Phase 2 — DEST-04). Direct tab navigation; no
          // offscreen involvement. The URI prefix has already been
          // verified by ObsidianOpenSchema (`startsWith('obsidian://')`,
          // T-OBSIDIAN-01 mitigation).
          const obs = ObsidianOpenSchema.safeParse(msg);
          if (obs.success) {
            try {
              await browser.tabs.update({ url: obs.data.uri });
              sendResponse({ ok: true });
            } catch (err) {
              sendResponse({
                ok: false,
                error: { message: err instanceof Error ? err.message : String(err) },
              });
            }
            return;
          }

          // PICK_VAULT_FOLDER (defensive — popup owns the actual gesture).
          // SWs cannot call showDirectoryPicker (no Window context); if a
          // caller mis-routes the request, surface NEEDS_REPROMPT so the
          // popup can re-trigger from its own click handler.
          const pick = PickVaultFolderSchema.safeParse(msg);
          if (pick.success) {
            sendResponse({
              ok: false,
              error: {
                message: 'Vault picker must be invoked from popup',
                code: 'NEEDS_REPROMPT',
              },
            });
            return;
          }

          // --- Phase 3 dispatcher branches ----------------------------------
          // Each safeParses its own schema BEFORE acting (T-IPC-03 mitigation).
          // The sender-ID gate at the top of the listener (line 72) already
          // hard-stops cross-extension messages.

          // APPLY_TEMPLATE: SW resolves template id from URL + schema.org @types
          // (D-09 auto-pick chain runs in autoPickTemplate).
          const applyT = ApplyTemplateSchema.safeParse(msg);
          if (applyT.success) {
            try {
              const id = await autoPickTemplate(
                applyT.data.url,
                applyT.data.schemaOrgTypes,
              );
              sendResponse({ ok: true, templateId: id });
            } catch (err) {
              sendResponse({
                ok: false,
                error: {
                  message: err instanceof Error ? err.message : String(err),
                  code: 'TEMPLATE_INVALID',
                },
              });
            }
            return;
          }

          // GET_TEMPLATE_LIST: built-ins + user templates merged. Used by the
          // Options page Templates section to populate the editor list.
          const getList = GetTemplateListSchema.safeParse(msg);
          if (getList.success) {
            try {
              const userMap = await loadUserTemplates();
              const all = [
                articleTemplate,
                aiChatTemplate,
                arxivTemplate,
                ...Object.values(userMap),
              ];
              sendResponse({ ok: true, templates: all });
            } catch (err) {
              sendResponse({
                ok: false,
                error: {
                  message: err instanceof Error ? err.message : String(err),
                  code: 'TEMPLATE_INVALID',
                },
              });
            }
            return;
          }

          // RUN_SITE_RULE: resolve which site rule (user > builtin) matches the
          // URL. Used by the popup before it sends PROCESS_HTML so the rule's
          // contentSelector / removeSelectors can ride along in the envelope.
          const runSR = RunSiteRuleSchema.safeParse(msg);
          if (runSR.success) {
            try {
              const rule = await resolveSiteRule(runSR.data.url);
              sendResponse({ ok: true, rule });
            } catch (err) {
              sendResponse({
                ok: false,
                error: {
                  message: err instanceof Error ? err.message : String(err),
                  code: 'SITE_RULE_INVALID',
                },
              });
            }
            return;
          }

          // RUN_PICKER: inject the picker overlay into the user's content tab.
          //
          // T-PICK-02 (G4 UAT.md update) — re-fetch the caller-supplied tab
          // id by RE-QUERYING it in this same SW invocation (within ~100ms
          // of the user click) and verify it's still in the user's current
          // window AND has an http(s) URL. The original "active tab matches
          // caller-supplied id" assertion was correct for popup-driven
          // picker but false-positive for Options-driven picker (where
          // active = Options, target = sibling content tab — by design per
          // G4 fix). The new invariant actually IMPROVES security posture:
          // browser.tabs.get throws if the tab no longer exists, and the
          // explicit scheme check catches the chrome://, chrome-extension://,
          // file:// surfaces that chrome.scripting.executeScript would
          // otherwise reject with a raw "Cannot access" error.
          const runP = RunPickerSchema.safeParse(msg);
          if (runP.success) {
            try {
              const target = await browser.tabs.get(runP.data.tabId);
              const okScheme =
                typeof target.url === 'string' &&
                /^https?:\/\//i.test(target.url);
              const okWindow = typeof target.windowId === 'number';
              if (!okScheme || !okWindow) {
                sendResponse({
                  ok: false,
                  error: {
                    message:
                      'Target tab is no longer eligible (closed, navigated to chrome://, or moved to another window)',
                    code: 'PICKER_CANCELLED',
                  },
                });
                return;
              }
              await startPicker(runP.data.tabId, runP.data.mode);
              sendResponse({ ok: true });
            } catch (err) {
              sendResponse({
                ok: false,
                error: {
                  message: err instanceof Error ? err.message : String(err),
                  code: 'PICKER_CANCELLED',
                },
              });
            }
            return;
          }

          // PICKER_RESULT: relay from the active tab's injected overlay to the
          // Options page. The SW does NOT receive its own broadcasts, so a
          // separate runtime.sendMessage here re-fans the message out to all
          // other extension contexts (the open Options tab listens for it).
          const pickRes = PickerResultSchema.safeParse(msg);
          if (pickRes.success) {
            // The Options page listens for PICKER_RESULT directly via
            // browser.runtime.onMessage; the overlay's runtime.sendMessage is
            // already broadcast-style and reaches the Options page without
            // needing an SW relay. We acknowledge here so the OVERLAY's
            // sendMessage call doesn't hang awaiting a response.
            sendResponse({ ok: true });
            return;
          }
        } catch (err) {
          sendResponse({
            ok: false,
            error: {
              message: err instanceof Error ? err.message : String(err),
              stack: err instanceof Error ? err.stack : undefined,
            },
          });
        }
      })();
      return true; // async sendResponse
    });
  },
});
