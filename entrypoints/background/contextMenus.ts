// SPA-03 + SPA-04: page / selection / link / image context menus
//
// Phase 2 extension (plan 02-07):
// - runClipPipeline now takes `destination: Destination` instead of a binary
//   download:boolean. Branches on the 4 destinations from D-05/D-06:
//     'download' → existing chrome.downloads path
//     'copy'     → existing offscreen execCommand path
//     'vault'    → SAVE_TO_VAULT via offscreen (D-03 NEEDS_REPROMPT path
//                  surfaces transparently); falls back to download when no
//                  vault is configured (Chrome 122+ or vault not picked yet)
//     'obsidian' → buildObsidianDispatch (plan 02-06) → tabs.update.
//                  Long-clip + clipboard-fallback (D-08) path: write the
//                  markdown to clipboard via offscreen first, then navigate.
//                  Long-clip + FSA-fallback path: SAVE_TO_VAULT first, then
//                  navigate to obsidian://open?file=<saved>.
// - Context-menu 'clip-page' handler resolves the per-origin last-used
//   destination via loadLastDest (D-06 + D-34), so right-click clips honor
//   the user's most recent choice without spawning a sub-menu.
// - After every successful clip, saveLastDest persists the destination so
//   the next invocation infers the right default.

import { delay } from '../../src/lib/utils/delay';
import { sanitizeFilename } from '../../src/lib/utils/filename';
import { safariSave, type SafariSaveResult } from '../../src/lib/utils/safariSave';
import { safariOpenUrl } from '../../src/lib/utils/safariOpenUrl';
import { ensureOffscreenDocument, sendToOffscreen } from './offscreen';
import {
  loadLastDest,
  saveLastDest,
  type Destination,
} from '../../src/lib/destinations/lastUsed';
import { buildObsidianDispatch } from '../../src/lib/destinations/obsidian';
import { shouldFallback } from '../../src/lib/destinations/obsidianThreshold';
import { getActiveVault } from '../../src/lib/vault/store';
import { stashPendingVaultRescue } from '../../src/lib/vault/pendingRescue';
import { getImageMode } from '../../src/lib/images/modes';
import { sendToTabWithInjection } from '../../src/lib/messages/sendToTabWithInjection';
import { resolveTemplateForDispatch } from '../../src/lib/templates/dispatch';
import { resolveSiteRuleForDispatch } from '../../src/lib/site-rules/dispatch';
import { serializeYaml, type YamlDoc } from '../../src/lib/yaml/serialize';
import { recordHeadlessClipSuccess } from './reviewPrompt';

export function setupContextMenus(): void {
  if (!browser.contextMenus) return; // P3: Safari on iOS/iPadOS has no menus
  browser.contextMenus.removeAll(() => {
    browser.contextMenus.create({ id: 'clip-page', title: 'Clip page as Markdown', contexts: ['page'] });
    browser.contextMenus.create({ id: 'copy-selection', title: 'Copy selection as Markdown', contexts: ['selection'] });
    browser.contextMenus.create({ id: 'save-selection', title: 'Save selection as Markdown', contexts: ['selection'] });
    browser.contextMenus.create({ id: 'copy-link', title: 'Copy link as Markdown', contexts: ['link'] });
    browser.contextMenus.create({ id: 'copy-image', title: 'Copy image as Markdown', contexts: ['image'] });
  });
}

export async function handleContextMenuClick(
  info: Browser.contextMenus.OnClickData,
  tab: Browser.tabs.Tab | undefined,
): Promise<void> {
  switch (info.menuItemId) {
    case 'clip-page': {
      // D-34 + D-06: 'Clip page' uses the last-used destination for this
      // origin. Page URL is the canonical source for the origin (info.pageUrl
      // is always the top-frame URL, never the iframe).
      if (tab?.id == null) return;
      const origin = safeOrigin(info.pageUrl ?? tab.url ?? '');
      const dest: Destination = origin
        ? await loadLastDest(origin)
        : 'download';
      await runClipPipeline(tab.id, 'auto', dest);
      return;
    }
    case 'copy-selection':
      // Selection clips: copy is the explicit destination (per the menu
      // label); D-34 only governs the 'clip-page' default.
      if (tab?.id != null) await runClipPipeline(tab.id, 'selection', 'copy');
      return;
    case 'save-selection':
      // Selection clips: save uses Phase 1 download path (Phase 2 vault
      // save for selection clips is out of scope; selection mode bypasses
      // the image pipeline per Reframing 3 anyway).
      if (tab?.id != null) await runClipPipeline(tab.id, 'selection', 'download');
      return;
    case 'copy-link': {
      // SPA-04: link → [text](url) directly without offscreen pipeline
      const text = info.linkUrl ?? '';
      const md = `[${(info.selectionText || info.linkUrl || '').replace(/]/g, '\\]')}](${text})`;
      await copyToClipboardViaOffscreen(md);
      return;
    }
    case 'copy-image': {
      // SPA-04: image → ![alt](url)
      const md = `![image](${info.srcUrl ?? ''})`;
      await copyToClipboardViaOffscreen(md);
      return;
    }
  }
}

/**
 * Which step of the pipeline gave up. Ordered as they run.
 *
 * `capture`  — the content script could not hand us markup (no receiver, an
 *              empty selection, a page that refused to serialize).
 * `process`  — the offscreen document could not extract or convert it.
 * `save`     — extraction succeeded but the write did not (SAVE_TO_VAULT
 *              answered `{ok:false}`; a NEEDS_REPROMPT handle, a full disk).
 */
export type ClipPipelineStage = 'capture' | 'process' | 'save';

export type ClipPipelineOutcome =
  | {
      readonly ok: true;
      readonly destination: Destination;
      /** Vault-relative path of the file written, when one was. */
      readonly savedAs?: string;
    }
  | {
      readonly ok: false;
      readonly stage: ClipPipelineStage;
      /** The underlying error's message when there is a useful one. */
      readonly message?: string;
      /**
       * Replaces the banner's standing failure headline for this ONE outcome
       * (vault-regrant-false-aichat).
       *
       * "Couldn't save this clip" is the right headline for every failure that
       * leaves nothing behind. It is a FALSE statement about a clip that was
       * preserved as a download because the vault grant had lapsed — a file
       * exists, it is just not in the vault. That outcome is still a failure —
       * the destination the user configured has no note in it — so it keeps
       * the failure state (persistent, never auto-dismissed) and corrects only
       * the sentence that would be a lie.
       *
       * quick-260906-gej: it no longer keeps the Retry button. See `retryable`
       * below.
       */
      readonly headline?: string;
      /**
       * `false` WITHDRAWS the banner's Retry button for this outcome
       * (quick-260906-gej). Absent means retryable, which is the banner's
       * standing behaviour and the right default for every failure that wrote
       * nothing: re-running is free and is genuinely the fix.
       *
       * Exactly one outcome sets it — the lapsed vault grant — because Retry
       * re-dispatches the finalize and both of its worlds now end in a
       * duplicate:
       *   - grant still dormant → the degrade fires again → a SECOND file in
       *     Downloads. Measured live on 2026-09-06: the owner followed the old
       *     copy and got exactly that.
       *   - clip already rescued from the popup → the re-run writes the note
       *     again, uniquified to `…-2.md` by src/lib/destinations/vault.ts.
       * The recovery lives in the popup now (useVaultRescue.ts), which writes
       * markdown the service worker already holds and cannot duplicate
       * anything.
       */
      readonly retryable?: boolean;
    };

/**
 * What the banner says when a clip was preserved as a download because the
 * vault grant had lapsed.
 *
 * English-only on purpose, matching the LIVE-17 precedent for this channel: it
 * rides the existing envelope rather than a new locale key (which would mean a
 * fan-out to all 16 catalogs), and the bundle is close to its hard cap. It has
 * to say both halves — where the file actually is, and the one action that
 * restores the vault — because the guided banner is the only surface the user
 * has here and it gets exactly one line.
 */
export const VAULT_GRANT_LAPSED_HEADLINE = 'Saved to Downloads, not your vault';

/**
 * The recovery — ONE step, in the one place that can perform it.
 *
 * ─── WHAT THIS SENTENCE USED TO SAY, AND WHY IT WAS WRONG ────────────────
 * "Open Clipper and click the vault button once, then Try again to put it in
 * your vault." That was written from a code-reading assumption, and live UAT
 * on 2026-09-06 falsified it. The popup's vault button is `handleVaultSave`,
 * which is not a re-grant button: it grants, then runs a WHOLE NEW pipeline on
 * the current tab, then saves. The owner followed the instruction exactly and
 * got a "couldn't save this clip" toast plus a second downloaded file, because
 * on a guided AI-chat page that second clip degrades all over again.
 *
 * The recovery moved into the popup (quick-260906-gej): the service worker
 * stashes the markdown it is holding at the degrade, and one popup button
 * writes that stash to the vault inside a real user gesture. No page, no
 * accumulator, no second pipeline run, and no way to produce a duplicate.
 * So the copy names that button, verbatim, and nothing else — the banner gets
 * one line and the user has to be able to find the thing it mentions.
 *
 * English-only on purpose, matching the LIVE-17 precedent for this channel: it
 * rides the existing envelope rather than a new locale key (which would mean a
 * fan-out to all 16 catalogs), and the bundle is close to its hard cap.
 */
export const VAULT_GRANT_LAPSED_MESSAGE =
  'Vault access was not available, so the clip went to Downloads. ' +
  'Open Clipper and click "Put it in your vault".';

/**
 * What the banner says when the vault folder itself is gone — renamed, moved,
 * or deleted since the user picked it.
 *
 * Chrome's own sentence for this is "A requested file or directory could not
 * be found at the time an operation was processed." It reached a user's screen
 * on 2026-09-06 (quick-260906-g46). It names no folder, no cause and no
 * action, and it reads like a crash report. The recovery is one step — open
 * Clipper and pick the folder again — so the copy says exactly that.
 *
 * English-only on purpose, matching the LIVE-17 precedent above: it rides the
 * existing envelope rather than a new locale key (which would mean a fan-out
 * to all 16 catalogs), and the bundle is close to its hard cap.
 */
export const VAULT_FOLDER_MISSING_MESSAGE =
  'Your vault folder was moved or renamed, so the clip could not be written. ' +
  'Open Clipper and pick the folder again, then Try again.';

/**
 * Chrome's `NotFoundError` wording for a File System Access handle whose
 * directory no longer resolves.
 *
 * Matched on the MESSAGE and not on `DOMException.name`, because the name does
 * not survive the trip: the offscreen catch-all forwards `{message, stack}`
 * only (entrypoints/offscreen/main.ts), so by the time the reply reaches this
 * service worker the message text is the only evidence left. Deliberately
 * narrow — "could not be found" plus the FSA-specific "requested file or
 * directory" — so an unrelated failure that happens to contain "not found"
 * keeps its own raw message.
 */
const NOT_FOUND_SHAPE = /requested file or directory could not be found/i;

/**
 * Plain copy for the write failures we can recognise; the raw message for
 * everything else.
 *
 * The fallback is deliberate. An unknown error the user can paste into an
 * issue is more useful than a vague sentence we invented to cover it, and
 * masking unrecognised failures is how the silent-failure class of bug
 * (CR-04) comes back. Only shapes with live evidence get mapped here.
 */
function friendlyWriteFailure(reply: unknown): string | undefined {
  const raw = (reply as { error?: { message?: unknown } } | undefined)?.error
    ?.message;
  const message = typeof raw === 'string' ? raw : undefined;
  if (message && NOT_FOUND_SHAPE.test(message)) {
    return VAULT_FOLDER_MISSING_MESSAGE;
  }
  return message;
}

/**
 * True when an offscreen write failed because the FSA grant is not usable from
 * a headless context — the ONE class of failure this path can recover from, by
 * choosing a destination that needs no permission at all.
 *
 * Covers BOTH gesture-bound outcomes `saveToVault` can return with
 * `canRequest:false`: `NEEDS_REPROMPT` (queryPermission said 'prompt' — the
 * dormant-grant case that started this investigation) and `DENIED`
 * (queryPermission said 'denied'). Neither can be resolved without a Window
 * and a user gesture, and the popup is closed by construction here, so
 * treating either as terminal costs the user a finished clip. A `DENIED`
 * handle is arguably the worse one to lose the clip over: it will keep saying
 * 'denied' on every retry until the user intervenes in the popup.
 *
 * Reads the code rather than the message: the message is user-facing copy and
 * has already been rewritten once (LIVE-17), while these are `ErrorCodeEnum`
 * members. `NO_HANDLE` is deliberately absent — the no-vault case is already
 * degraded upstream, before any write is attempted.
 */
function isVaultGrantLapsed(reply: unknown): boolean {
  const code = (reply as { error?: { code?: unknown } } | undefined)?.error
    ?.code;
  return code === 'NEEDS_REPROMPT' || code === 'DENIED';
}

/**
 * quick-260906-gej — hold THIS clip so the popup can finish it.
 *
 * Called at both degrade sites, immediately after the file reaches Downloads.
 * The markdown passed here is byte-identical to what `downloadMarkdown` just
 * wrote, which is the point: the rescued note and the safety-net file must not
 * differ.
 *
 * The alternative — having the popup re-dispatch the finalize — was rejected.
 * The accumulator lives in the PAGE; close or navigate the tab and it is gone,
 * and a re-run on a guided AI-chat surface degrades a second time (which is
 * exactly the failure live UAT hit on 2026-09-06: a failure toast plus a
 * second downloaded file). Writing a string we already hold needs no page, no
 * accumulator and no second pipeline run, and cannot produce a duplicate
 * download.
 *
 * ONE pending rescue at a time — the most recent. A second degrade in the same
 * session overwrites the first rather than growing a queue.
 *
 * Never throws (`stashPendingVaultRescue` swallows its own failures) and the
 * result is deliberately not fatal: the clip is ALREADY in Downloads, so a
 * quota rejection on a very long conversation costs the user the button, not
 * the clip.
 */
async function stashDegradedClip(markdown: string, title: string): Promise<void> {
  if (!(await stashPendingVaultRescue({ markdown, title }))) {
    console.warn('[rescue] stash failed; clip is in Downloads');
  }
}

/**
 * Run the capture → process → dispatch pipeline. `destination` selects the
 * final action; the capture + offscreen-process steps are identical across
 * destinations.
 *
 * Re-exported for keyboard-shortcut handler (commands.ts) which performs the
 * same destination-resolution dance for `clip_default` (D-06 / D-34).
 *
 * ─── CR-04: THIS FUNCTION REPORTS ─────────────────────────────────────────
 *
 * It used to be `Promise<void>` and swallowed every failure by early return
 * (`if (!capture?.ok) return;`, `if (!processed?.ok) return;`), which is why
 * `GUIDED_CLIP_FINALIZE` could answer `{ok:true}` for a capture failure, an
 * offscreen failure and a save failure alike — the envelope carried no failure
 * information BY CONSTRUCTION, so no amount of care at the receiving end could
 * have helped. It now returns a `ClipPipelineOutcome`.
 *
 * Every pre-existing caller (context menus, keyboard commands) ignores the
 * return value and is unaffected: nothing about WHEN this function stops has
 * changed, only whether it says so on the way out.
 */
export async function runClipPipeline(
  tabId: number,
  mode: 'auto' | 'full-page' | 'selection',
  destination: Destination,
): Promise<ClipPipelineOutcome> {
  const captureMsgType = mode === 'selection' ? 'GET_SELECTION' : 'CLIP_TAB';
  // Use sendToTabWithInjection so the SW-initiated path (right-click /
  // keyboard) recovers from "extension reloaded with tab already open"
  // by programmatically injecting the CS and retrying once.
  const capture: any = await sendToTabWithInjection(tabId, { type: captureMsgType, mode });
  if (!capture?.ok) {
    return { ok: false, stage: 'capture', message: capture?.error?.message };
  }
  await ensureOffscreenDocument();
  const imageMode = await getImageMode();
  // Phase 07.1 plan-03 — this path sent NO templateId at all before, so a
  // right-click clip of a chatgpt.com/c/ conversation always landed on
  // offscreen's silent `?? 'builtin:article'`. There is no popup in this
  // flow to supply an override, so auto-pick is the only source: pass the
  // CAPTURE url and let resolveTemplateForDispatch run the D-09 chain once.
  const dispatchTemplate = await resolveTemplateForDispatch(capture.url);
  const processed: any = await sendToOffscreen({
    type: 'PROCESS_HTML',
    html: capture.html,
    url: capture.url,
    mode,
    imageMode,
    templateId: dispatchTemplate.templateId,
    ...(dispatchTemplate.template ? { template: dispatchTemplate.template } : {}),
    // quick-261102-2ew — site rule for the capture url (see site-rules/dispatch.ts).
    ...(await resolveSiteRuleForDispatch(capture.url)),
  });
  if (!processed?.ok) {
    return { ok: false, stage: 'process', message: processed?.error?.message };
  }

  const title = capture.title || processed.title || 'clipped-page';
  const origin = safeOrigin(capture.url);

  // CR-04: set by any destination branch whose WRITE failed. Collected rather
  // than returned inline so the `switch`'s `break`-based control flow — and the
  // per-origin destination memory below it — stay exactly as they were.
  let saveFailure: {
    message?: string;
    headline?: string;
    retryable?: boolean;
  } | null = null;
  /** Where the file landed, when the destination wrote one we can name. */
  let savedAs: string | undefined;

  // LIVE-03 — ASSEMBLE THE FRONTMATTER. Once, here, for every destination.
  //
  // Offscreen deliberately returns `yamlDoc` SEPARATELY and never pre-wraps it
  // (see its header: "the popup is the canonical YAML-assembly tier"). That
  // makes assembly the caller's job — and this caller never did it, so every
  // clip through this function was written as a bare body. The popup path calls
  // `assembleMarkdown`; `background/index.ts` does these same two lines; this
  // path did neither.
  //
  // The 2026-08-27 live clip surfaced it: the popup displayed "Frontmatter
  // (YAML, 7 keys)" for a file that reached disk with none. Pre-existing for the
  // right-click context menu, which routes through here too and has silently had
  // this bug; newly visible because guided finalize now routes through here as
  // well.
  //
  // Assembled BEFORE the switch on purpose. Nine call sites consume this value,
  // and patching them one by one leaves the tenth — the next destination someone
  // adds — with the original bug.
  const yaml = processed.yamlDoc
    ? serializeYaml(processed.yamlDoc as YamlDoc)
    : '';
  const markdown: string = yaml
    ? `${yaml}\n\n${processed.markdown}`
    : processed.markdown;

  switch (destination) {
    case 'download':
      await downloadMarkdown(markdown, title, tabId);
      break;

    case 'copy': {
      // quick-260928-u9o — CR-04 applied to the last branch that reported ok
      // for a write it never confirmed. The offscreen document answers
      // COPY_TO_CLIPBOARD with {ok:false} when execCommand fails; that reply
      // was discarded, so a failed copy still said "copied" (and, since this
      // exit now counts toward the review ask, would have counted too).
      // English-only on purpose: same channel and reasoning as the VAULT_*
      // messages (LIVE-17 precedent).
      const copied = await copyToClipboardViaOffscreen(markdown);
      if (!copied) {
        saveFailure = { message: 'Could not copy the clip to the clipboard.' };
      }
      break;
    }

    case 'vault': {
      // No vault → fall back to download. The popup-driven vault flow can
      // pick a folder mid-flight via showDirectoryPicker (gesture-bound);
      // SW-initiated flows (keyboard / context menu) cannot, so we degrade
      // gracefully rather than failing silently.
      const vault = await getActiveVault();
      if (!vault) {
        await downloadMarkdown(markdown, title, tabId);
        // TODO(02-08): surface a toast via chrome.notifications when popup is
        // closed — D-04 / D-07 path. Not implementable here without a
        // notifications permission expansion (PRIV-01 preserved per plan).
        break;
      }
      await ensureOffscreenDocument();
      // Free edition: the image-on-disk mode is not shipped, so no
      // per-image filenames are produced — images is always empty here.
      const saved: any = await sendToOffscreen({
        type: 'SAVE_TO_VAULT',
        markdown: markdown,
        title,
        vaultId: vault.id,
        // imageMode is a placeholder for SW-initiated paths — the offscreen
        // handler embeds image data inline during PROCESS_HTML.
        imageMode: 'reference',
        images: [],
      });
      // CR-04: the reply was discarded before, so a NEEDS_REPROMPT handle or a
      // failed write reported as a saved clip.
      if (!saved?.ok) {
        // vault-regrant-false-aichat — an EXPIRED GRANT MUST NOT DESTROY THE
        // CLIP. This branch is reached headlessly, minutes after the popup
        // closed, for a guided AI-chat clip the user has just spent minutes
        // scrolling. The offscreen document cannot re-grant by construction
        // (no user activation → canRequest:false → it can only REPORT
        // NEEDS_REPROMPT), so failing here throws that work away and asks the
        // user to do it all again. Downloads needs no permission and always
        // works — the same degradation the no-vault branches
        // already make. Scoped to NEEDS_REPROMPT on purpose: a full disk or a
        // deleted folder is a real failure the user has to see.
        if (isVaultGrantLapsed(saved)) {
          await downloadMarkdown(markdown, title, tabId);
          await stashDegradedClip(markdown, title);
          saveFailure = {
            message: VAULT_GRANT_LAPSED_MESSAGE,
            headline: VAULT_GRANT_LAPSED_HEADLINE,
            // quick-260906-gej — withdraw Retry for THIS outcome only. See
            // the `retryable` doc on ClipPipelineOutcome: re-running the
            // finalize can now only produce a duplicate, in either direction.
            retryable: false,
          };
          console.warn(
            '[contextMenus.vault] Vault grant had lapsed at headless write time: ' +
              'clip preserved as a Download. The offscreen document cannot re-grant ' +
              '(no user activation); open the popup once to restore vault access.',
          );
          break;
        }
        saveFailure = { message: friendlyWriteFailure(saved) };
        break;
      }
      savedAs = typeof saved.savedAs === 'string' ? saved.savedAs : undefined;
      break;
    }

    case 'obsidian': {
      const vault = await getActiveVault();

      // Pre-flight the size probe so we can decide whether to SAVE first.
      // The pure builder (post-quick-260524-t0q) throws on
      // long+!fsaConfigured, so the SW MUST branch on shouldFallback()
      // BEFORE invoking the builder — otherwise the no-vault long path
      // would crash the SW.
      const needsFallback = shouldFallback(markdown, vault?.name, title);

      if (vault && needsFallback) {
        await ensureOffscreenDocument();
        // Free edition: no per-image filenames (see the vault branch above).
        const saved: any = await sendToOffscreen({
          type: 'SAVE_TO_VAULT',
          markdown: markdown,
          title,
          vaultId: vault.id,
          imageMode: 'reference',
          images: [],
        });
        if (!saved?.ok) {
          // vault-regrant-false-aichat — the guided AI-chat clip that started
          // this investigation lands HERE, not in `case 'vault'`: an Obsidian
          // user presses the Obsidian button, and a full conversation is
          // always long enough for `needsFallback`. Same rule as the vault
          // branch: a lapsed grant degrades to a download that keeps the
          // clip, everything else is a real failure. `obsidian://open` is
          // correctly NOT dispatched either way — there is no vault file to
          // open.
          if (isVaultGrantLapsed(saved)) {
            await downloadMarkdown(markdown, title, tabId);
            await stashDegradedClip(markdown, title);
            saveFailure = {
              message: VAULT_GRANT_LAPSED_MESSAGE,
              headline: VAULT_GRANT_LAPSED_HEADLINE,
              // quick-260906-gej — same withdrawal as `case 'vault'`. The
              // guided AI-chat clip that started all of this lands HERE.
              retryable: false,
            };
            console.warn(
              '[contextMenus.obsidian] Vault grant had lapsed at headless write time: ' +
                'clip preserved as a Download instead of the vault. Open the popup once ' +
                'to restore vault access.',
            );
            break;
          }
          // CR-04: same silence as the vault branch — the clip never reached
          // disk, and `obsidian://open?file=` was correctly not dispatched, but
          // the caller was told nothing.
          saveFailure = { message: friendlyWriteFailure(saved) };
          break;
        }
        savedAs = typeof saved.savedAs === 'string' ? saved.savedAs : undefined;
        // quick-260524-ve3: yield ~250 ms for Obsidian's chokidar/fsevents
        // vault watcher to index the .md we just wrote BEFORE we dispatch
        // obsidian://open?file=<savedAs>. Same race the popup path guards
        // against (entrypoints/popup/components/ClipTab.tsx). DO NOT REMOVE.
        await delay(250);
        const finalDispatch = buildObsidianDispatch({
          content: markdown,
          file: title,
          // vault param omitted — FSA handle.name is NOT the Obsidian vault
          // name; passing it produces "Vault not found" when the names
          // differ. Without vault=, Obsidian uses the active vault.
          fsaConfigured: true,
          fsaSavedPath: saved.savedAs,
        });
        await openObsidianUri(finalDispatch.uri);
        break;
      }

      if (!vault && needsFallback) {
        // Long clip + no vault: SW has no picker (Window-only,
        // gesture-bound). Downgrade to Download (mirrors the 'vault'
        // destination's no-vault downgrade above). PRIV-01: no
        // notifications permission, so user discovers the .md in the
        // downloads UI; this is consistent with the existing right-click
        // vault-destination no-vault degradation (quick-260524-t0q).
        await downloadMarkdown(markdown, title, tabId);
        console.warn(
          '[contextMenus.obsidian] Long clip + no vault from SW path: downgraded to Download. ' +
            'Pick an Obsidian vault folder in Settings (or trigger from the popup) to enable obsidian://open for large clips.',
        );
        break;
      }

      // Short clip path — buildObsidianDispatch returns the 'short'
      // variant (obsidian://new with content embedded). Reachable when
      // !needsFallback regardless of vault state.
      const dispatch = buildObsidianDispatch({
        content: markdown,
        file: title,
        fsaConfigured: !!vault,
      });
      await openObsidianUri(dispatch.uri);
      break;
    }

    default: {
      // Exhaustiveness backstop: a future Destination member that is not
      // handled above must fail the COMPILE, not silently save nowhere.
      const unhandled: never = destination;
      saveFailure = { message: `Unhandled destination: ${String(unhandled)}` };
      break;
    }
  }

  // CR-04: a destination that could not write is NOT a clip the user made, so
  // it must neither be reported as one nor remembered as this origin's default.
  if (saveFailure) {
    return {
      ok: false,
      stage: 'save',
      message: saveFailure.message,
      ...(saveFailure.headline ? { headline: saveFailure.headline } : {}),
      // Only ever emitted as `false`. Absence means retryable, which keeps
      // every other failure's banner exactly as it was.
      ...(saveFailure.retryable === false ? { retryable: false } : {}),
    };
  }

  // Persist the destination (D-06) so the next clip from this origin uses
  // it as the default. Only persists for the destinations the user actually
  // exercises through this code path — link/image context-menu items are
  // explicit one-off actions that don't update the inferred default.
  if (origin) await saveLastDest(origin, destination);

  // quick-260928-u9o (LD-1) — COUNT THE CLIP TOWARD THE REVIEW ASK. Here, once.
  //
  // Why here: this line is the single exit every ok headless outcome passes
  // through — Alt+Shift+C, Alt+Shift+X, right-click clip-page / copy-selection /
  // save-selection, and GUIDED_CLIP_FINALIZE (whose index.ts handler routes
  // through this function and must NOT add a count of its own). Every failure
  // returned above, so nothing that failed can reach it.
  //
  // The lapsed-grant degrade is deliberately NOT counted. It is reported as a
  // failure (ok:false): the destination the user configured got nothing, and
  // asking for a review right after a failure banner would be wrong.
  //
  // Deliberately outside this function, and so never counted: the copy-link /
  // copy-image menu items (one-off helpers, not clips).
  //
  // recordHeadlessClipSuccess never throws, so a counter problem cannot turn
  // this finished clip into a reported failure.
  await recordHeadlessClipSuccess(tabId);

  return savedAs ? { ok: true, destination, savedAs } : { ok: true, destination };
}

/**
 * Write `text` to the clipboard through the offscreen document.
 *
 * Resolves true only when the offscreen COPY_TO_CLIPBOARD handler replied
 * `{ok:true}` — i.e. the copy really happened. quick-260928-u9o: the reply used
 * to be discarded. Callers that ignore the value (copy-link, copy-image) are
 * unaffected.
 */
export async function copyToClipboardViaOffscreen(text: string): Promise<boolean> {
  await ensureOffscreenDocument();
  const reply: any = await sendToOffscreen({ type: 'COPY_TO_CLIPBOARD', text });
  return reply?.ok === true;
}

/** Open an obsidian:// link. P3: Safari ignores tabs.update to it. */
async function openObsidianUri(uri: string): Promise<void> {
  if (import.meta.env.SAFARI) await safariOpenUrl(uri);
  else await browser.tabs.update({ url: uri });
}

export async function downloadMarkdown(
  markdown: string,
  rawTitle: string,
  tabId?: number,
): Promise<SafariSaveResult | void> {
  // DEST-01: data: URL approach — blob URLs created in a SW context are not
  // accessible by chrome.downloads (SW context isolation in MV3), so we
  // encode the content directly as a base64 data URL which always works.
  const filename = (sanitizeFilename(rawTitle) || 'clipped-page') + '.md';
  if (import.meta.env.FIREFOX) {
    await downloadMarkdownFirefox(markdown, filename);
    return;
  }
  if (import.meta.env.SAFARI) {
    // P3: no downloads API; see src/lib/utils/safariSave.ts.
    return safariSave(markdown, filename, tabId);
  }
  const base64 = btoa(unescape(encodeURIComponent(markdown)));
  await browser.downloads.download({
    url: `data:text/markdown;base64,${base64}`,
    filename,
    conflictAction: 'uniquify',
  });
}

/**
 * P2 Firefox (quick-261031-3nw): Firefox refuses `data:` URLs in
 * downloads.download ("Access denied", bug 1622986). Its background is an
 * event page, so a Blob URL works there. The URL is revoked once the download
 * finishes or fails — revoking earlier would cancel it.
 */
async function downloadMarkdownFirefox(markdown: string, filename: string): Promise<void> {
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown' }));
  let id: number;
  try {
    id = await browser.downloads.download({ url, filename, conflictAction: 'uniquify' });
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
  const onChanged = (delta: { id: number; state?: { current?: string } }) => {
    const state = delta.state?.current;
    if (delta.id !== id || (state !== 'complete' && state !== 'interrupted')) return;
    URL.revokeObjectURL(url);
    browser.downloads.onChanged.removeListener(onChanged);
  };
  browser.downloads.onChanged.addListener(onChanged);
}

/**
 * The origin of `url`, or '' when it has none we can use (chrome://, about:,
 * a malformed string). '' is the "no per-origin memory for this page" signal
 * every caller already branches on.
 *
 * Exported since phase 07.1 plan-02: the SW's GUIDED_CLIP_FINALIZE handler runs
 * the same per-origin destination dance as `clip_default`, and it lives next to
 * `runClipPipeline`, which it also imports from here. Sharing the one that
 * already sits next to the pipeline beat adding a fourth copy of five lines.
 */
export function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}
