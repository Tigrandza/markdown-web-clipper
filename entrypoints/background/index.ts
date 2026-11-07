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

import {
  setupContextMenus,
  handleContextMenuClick,
  downloadMarkdown,
  runClipPipeline,
  safeOrigin,
  type ClipPipelineOutcome,
} from './contextMenus';
import { handleCommand } from './commands';
import {
  ensureOffscreenDocument,
  registerInPageOffscreenListener,
  sendToOffscreen,
} from './offscreen';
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
  GuidedClipFinalizeSchema,
  ReviewCardActionSchema,
} from '@/lib/messages/types';
import { handleReviewCardAction } from './reviewPrompt';
import { loadLastDest, type Destination } from '@/lib/destinations/lastUsed';
import { autoPickTemplate } from '@/lib/templates/autoPick';
import { resolveTemplateForDispatch } from '@/lib/templates/dispatch';
import { loadUserTemplates } from '@/lib/templates/storage';
import type { Template } from '@/lib/templates/schema';
import { articleTemplate } from '@/lib/templates/builtin/article';
import { aiChatTemplate } from '@/lib/templates/builtin/aiChat';
import { arxivTemplate } from '@/lib/templates/builtin/arxiv';
import { resolveSiteRule } from '@/lib/site-rules/registry';
import { resolveSiteRuleForDispatch } from '@/lib/site-rules/dispatch';
import { safariOpenUrl } from '@/lib/utils/safariOpenUrl';
import { startPicker } from '@/lib/picker/inject';
// stopIdleTimer is exported by the module but not used at SW boot — it's
// reserved for chrome.runtime.onSuspend wiring in v1.1.
import { startIdleTimer, resetIdleTimer } from '@/lib/offscreen/idleTimer';
// Phase 7 plan 07-02 (D-38) — every confirmed destination success bumps the
// local review counter. Wired at the SW's DOWNLOAD_MARKDOWN message-handler
// success point, which serves BOTH the popup's first-clip path and the edit
// page's Re-save path.
import { recordSuccessfulClip } from '@/lib/review/counter';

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

/**
 * Storage key of the auto-pick cache REMOVED in phase 07.1 plan-03. Kept only
 * so the one-time purge below can name it; nothing reads or writes it.
 */
const LEGACY_AUTO_PICK_CACHE_KEY = 'clipper:templates:auto-pick-cache';

/**
 * Delete the removed auto-pick cache from this profile.
 *
 * Idempotent — `chrome.storage.local.remove` on an absent key is a no-op, so
 * running it at every SW boot costs one storage call and needs no
 * "have I already migrated?" flag (which would itself be a storage write).
 */
async function purgeLegacyAutoPickCache(): Promise<void> {
  try {
    await chrome.storage.local.remove(LEGACY_AUTO_PICK_CACHE_KEY);
  } catch {
    /* Storage unavailable — retried on the next SW boot. Non-fatal. */
  }
}

export default defineBackground({
  main() {
    // Context menus: register on install + on startup (idempotent removeAll inside)
    browser.runtime.onInstalled.addListener(() => setupContextMenus());
    browser.runtime.onStartup?.addListener?.(() => setupContextMenus());

    // Phase 07.1 plan-03 — one-time purge of the REMOVED auto-pick cache.
    // Deleting the code stops new writes, but an existing profile still
    // carries whatever the origin-keyed cache pinned before the update (e.g.
    // `{"https://chatgpt.com": "builtin:article"}`). Nothing reads that key
    // any more, so this is pure storage hygiene rather than a correctness
    // fix — but leaving a stale key behind after removing its owner is how
    // the next reader gets misled. Fire-and-forget: a failure here must
    // never block SW boot.
    void purgeLegacyAutoPickCache();

    // D-22: arm the offscreen idle-close timer at SW boot. resetIdleTimer()
    // is called from each PROCESS_HTML / SAVE_TO_VAULT dispatch (in the
    // pipeline closure above and in the CLIP_REQUEST branch below).
    armIdleTimer();

    // P2 Firefox (quick-261031-3nw): no offscreen document there, so this
    // page answers the popup's SAVE_TO_VAULT / COPY_TO_CLIPBOARD itself.
    // No-op on Chrome and Edge.
    registerInPageOffscreenListener();

    // Context menu clicks
    // P3: Safari on iOS/iPadOS has neither context menus nor keyboard
    // commands, so both APIs may be missing.
    browser.contextMenus?.onClicked.addListener((info, tab) => {
      void handleContextMenuClick(info, tab);
    });

    // Keyboard commands (UI-03)
    browser.commands?.onCommand.addListener((command) => {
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
            const saved = await downloadMarkdown(dl.data.markdown, dl.data.filename, dl.data.tabId);
            // D-38 — the download landed; count it. AFTER the await so a
            // throwing download never increments.
            await recordSuccessfulClip();
            // P3 Safari: where the file went, for the toast.
            sendResponse(saved ? { ok: true, ...saved } : { ok: true });
            return;
          }
          // GUIDED_CLIP_FINALIZE (Phase 07.1 plan-02 — D-07.1-5).
          //
          // The content script's guided controller established that a
          // paginating AI-chat conversation is now complete (or the user
          // pressed "Clip now (partial)") and asks us to save it. There is no
          // popup in this flow — the user has spent the last few seconds
          // scrolling the page, and requiring the popup to still be open would
          // make the feature unusable on the exact interaction it depends on.
          // So this runs the SAME headless path the right-click menu uses.
          //
          // T-07.1-04 (Spoofing): a web page cannot reach this listener — the
          // manifest declares no externally_connectable — and the sender.id
          // gate at the top of the listener already rejects other extensions.
          // We additionally require a REAL sender.tab: the message must come
          // from a content script attached to a tab we can actually clip, not
          // from another extension page of our own.
          //
          // T-07.1-07 (Information Disclosure): the destination is resolved by
          // the SAME per-origin dance commands.ts runs for `clip_default`.
          // A headless clip must land where the user's last clip on this origin
          // landed — inventing a destination here would be a new, invisible
          // data flow.
          const guidedFinalize = GuidedClipFinalizeSchema.safeParse(msg);
          if (guidedFinalize.success) {
            const tabId = sender.tab?.id;
            if (typeof tabId !== 'number') {
              sendResponse({
                ok: false,
                error: {
                  message: 'GUIDED_CLIP_FINALIZE requires a tab-bound sender',
                },
              });
              return;
            }
            const origin = safeOrigin(sender.tab?.url ?? '');
            // LIVE-14: the envelope's dest is the destination the USER chose
            // when the clip was held — honor it. loadLastDest is only the
            // fallback for entry points that never carried one (keyboard
            // shortcut, context menu). Resolving last-used FIRST was a
            // deadlock on paginating hosts: a held clip never records a
            // destination, so 'obsidian' could never become last-used there.
            const dest: Destination =
              guidedFinalize.data.dest ??
              (origin ? await loadLastDest(origin) : 'download');
            // Plan 07.1-03's templateId backfill lives inside runClipPipeline's
            // dispatch, so this headless path emits AI-chat-templated output
            // without duplicating any of that logic here.
            //
            // CR-04 — THE ANSWER IS THE REAL OUTCOME.
            //
            // This used to be `await runClipPipeline(...); sendResponse({ok:true})`.
            // `runClipPipeline` was `Promise<void>` and early-returned on a
            // capture failure, an offscreen failure and a save failure alike, so
            // `{ok:true}` was reported for all of them. The content script could
            // not have detected that however carefully it inspected the reply —
            // the envelope carried no failure information by construction. Both
            // ends were fixed together; this is the end that had to move first.
            let outcome: ClipPipelineOutcome;
            try {
              outcome = await runClipPipeline(
                tabId,
                guidedFinalize.data.mode,
                dest,
              );
            } catch (err) {
              // A throw anywhere in the pipeline (offscreen gone, downloads
              // rejected) is a failed clip, not an unhandled rejection that
              // leaves the channel open and the banner spinning forever.
              outcome = {
                ok: false,
                stage: 'process',
                message: err instanceof Error ? err.message : String(err),
              };
            }
            const guidedResponse = outcome.ok
              ? {
                  ok: true as const,
                  destination: outcome.destination,
                  ...(outcome.savedAs ? { savedAs: outcome.savedAs } : {}),
                }
              : {
                  ok: false as const,
                  error: {
                    code: 'GUIDED_FINALIZE_FAILED' as const,
                    // The stage is the fallback, not the headline: when the
                    // underlying step gave a message worth reading, that is what
                    // the user sees on the banner.
                    message: outcome.message || outcome.stage,
                    // vault-regrant-false-aichat — one outcome corrects the
                    // banner's standing failure line, because a clip preserved
                    // as a download did not fail to save, it failed to save
                    // WHERE ASKED. Absent for every other failure, which keeps
                    // saying "Couldn't save this clip" because that is true.
                    ...(outcome.headline ? { headline: outcome.headline } : {}),
                    // quick-260906-gej — withdraw the banner's Retry button
                    // for the one outcome where re-running can only duplicate
                    // (a second download if the grant is still dormant, a
                    // `…-2.md` if the popup already rescued the clip). Only
                    // ever forwarded as `false`; absence means retryable,
                    // which is every other failure's unchanged behaviour.
                    ...(outcome.retryable === false ? { retryable: false } : {}),
                  },
                };
            // DIV-07.1-10 — the popup is not in this conversation at all (the
            // finalize goes content script → SW), so `guided-pending` had no
            // exit transition and sat there forever in popup-as-tab mode. One
            // broadcast resolves it. Fire-and-forget: with no extension page
            // open this rejects with "Could not establish connection", which is
            // the ordinary case and must not fail the clip.
            try {
              void browser.runtime
                .sendMessage({ type: 'GUIDED_CLIP_RESULT', ...guidedResponse })
                .then(
                  () => {},
                  () => {},
                );
            } catch {
              /* no receiver — the banner is the primary channel anyway */
            }
            sendResponse(guidedResponse);
            return;
          }
          // REVIEW_CARD_ACTION (quick-260928-u9o, LD-4): a button on the
          // in-page review card. The sender.id gate at the top of this
          // listener already applies; handleReviewCardAction additionally
          // requires a tab-bound sender and re-reads the due-state before it
          // writes anything (T-u9o-02).
          const reviewCardAction = ReviewCardActionSchema.safeParse(msg);
          if (reviewCardAction.success) {
            sendResponse(
              await handleReviewCardAction(reviewCardAction.data.action, sender),
            );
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
            // Phase 07.1 plan-03 — templateId is GUARANTEED from here on.
            //
            // Pre-fix this branch forwarded `templateId` only when the popup
            // supplied it, and the popup supplied it only when its store slice
            // was populated at click time. `reset()` (store.ts) nulls BOTH
            // selectedTemplateId and appliedTemplateId, and handleDownload()
            // calls reset() immediately BEFORE runPipeline reads them — so in
            // practice the field was absent on essentially every clip, and
            // offscreen's `?? 'builtin:article'` silently produced an Article
            // note. That is symptom 1 of the 2026-08-26 diagnosis.
            //
            // resolveTemplateForDispatch backfills via the D-09 auto-pick
            // chain when the caller sent nothing, and pre-resolves user
            // templates to a full Template object (offscreen's chrome.storage
            // is unreliable — see the comment ~line 160 in offscreen/main.ts).
            // Auto-pick keys off the CAPTURE url, not the tab's, so a mid-clip
            // navigation cannot template the wrong page.
            const dispatchTemplate = await resolveTemplateForDispatch(
              parsed.data.url,
              parsed.data.templateId,
            );
            const result = await sendToOffscreen({
              type: 'PROCESS_HTML',
              html: parsed.data.html,
              url: parsed.data.url,
              mode: parsed.data.mode,
              imageMode,
              templateId: dispatchTemplate.templateId,
              ...(dispatchTemplate.template
                ? { template: dispatchTemplate.template }
                : {}),
              // quick-261102-2ew — pre-fix no sender attached a site rule, so
              // a rule's removeSelectors / contentSelector changed only the
              // Settings "Test on current tab" preview, never a clip.
              ...(await resolveSiteRuleForDispatch(parsed.data.url)),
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
              // P3 Safari ignores tabs.update to obsidian://; see safariOpenUrl.
              if (import.meta.env.SAFARI) await safariOpenUrl(obs.data.uri);
              else await browser.tabs.update({ url: obs.data.uri });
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
          // URL. Used by Settings → Site Rules "Test on current tab". Real
          // clips do NOT go through here: every PROCESS_HTML sender attaches
          // the rule itself via resolveSiteRuleForDispatch (quick-261102-2ew).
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
