// entrypoints/content.ts
//
// Content script — RUNTIME-REGISTERED (registration: 'runtime', NO `matches`).
// quick-260604-hyh / CWS F1 Option B: the CS is NOT statically registered in
// the manifest's content_scripts array (so no `<all_urls>` install warning).
// WXT still BUNDLES this code to `content-scripts/content.js`; every clip
// entry point injects it ON-DEMAND via chrome.scripting.executeScript on the
// user's clip gesture (activeTab grant), through sendToTabWithInjection's
// connection-error recovery. The CS therefore runs ONLY on tabs the user has
// explicitly chosen to clip — restoring the activeTab-only / no-broad-host
// privacy posture PRIVACY.md + the landing page already claim.
//
// SPA-02 lifecycle: a runtime-injected isolated-world CS stays attached across
// SOFT navigations (history.pushState/replaceState — same Document, listener
// survives). A HARD navigation destroys the Document and the CS with it; the
// next clip gesture re-injects via sendToTabWithInjection's connection-error
// recovery. (Identical to pre-change behavior except the FIRST injection is now
// gesture-driven rather than at page load.)
//
// IMPORTANT (WXT trap): do NOT add a `matches` key here. Under
// registration:'runtime', WXT moves any `matches` patterns into
// host_permissions (manifest.mjs runtime branch), which re-creates the broad-
// host install warning and re-fails PRIV-01. `matches` MUST be omitted.
//
// CONV-02 + SPA-02 message contract:
//   - CLIP_TAB / RECAPTURE → captureForClip(mode), respond with HTML envelope.
//     quick-260610-097: selection mode serializes IMMEDIATELY (no DOM-stability
//     wait — the up-to-4s wait gave blur-driven SPA re-renders time to destroy
//     the selection); auto/full-page keep the wait-then-serialize order. An
//     empty selection responds ok:false code:'NO_SELECTION' instead of an
//     ok:true / html:'' envelope (which produced junk frontmatter-only .md).
//   - GET_LAST_MODE → return the last-used capture mode for this origin.
//   - GET_SELECTION → lightweight selection-range serialize (used by context menus, plan 07).
//   - SHOW_REVIEW_CARD → quick-260928-u9o: show the in-page Chrome Web Store
//     review card after a headless clip (top frame only). Its buttons send
//     REVIEW_CARD_ACTION back to the SW, which owns every state write.
//
// Mode persistence is per-origin via chrome.storage.local under key
// `clipper:mode:<origin>` (CONV-02 last-used per origin).
//
// Phase 4 plan-13 (gap closure NEW-01 per
// .planning/debug/kbd-shortcut-empty-download-after-fullpage-fallback.md):
// the per-origin mode helpers live in src/lib/dom/captureMode.ts so the SW
// commands.ts handler and the popup ClipTab.tsx can read/write the same
// chrome.storage.local key — single source of truth across popup ⇄ SW ⇄ CS.
// Helpers MUST NOT be redefined here; import from the shared module.
//
// Phase 7 plan 07-05 (D-45 scroll-capture, Pitfall 5): on the three AI-chat
// hosts of the D-43 bar, long conversations VIRTUALIZE — off-screen turns are
// not in the DOM, so a one-shot serialize clips the tail of the thread and
// drops everything above it. `runCaptureHelper(location.hostname)` walks the
// conversation container top→bottom (expanding "show more" controls) to force
// every turn into the DOM BEFORE captureForClip serializes. Plan 07-03 made the
// Markdown correct when the full DOM is present; this is what makes it present.
//
// Two invariants the call site must preserve — see the guard in the CLIP_TAB
// branch below:
//   1. It runs ONLY for non-'selection' modes. The quick-260610-097 contract
//      requires ZERO awaits between message receipt and serializeDom in
//      selection mode; an await here would re-open the lost-selection window,
//      and programmatic scrolling can collapse the selection outright.
//   2. It runs ONLY on the three matched AI-chat hosts (the allow-list lives in
//      site-rules/capture/index.ts). Every other page short-circuits on a host
//      lookup — no DOM work, no behavior change. Executes under the EXISTING
//      activeTab grant: no host permission is added (wxt.config.ts untouched).
//
// Phase 07.1 (persistent turn accumulator): on 2026-08-21 chatgpt.com's APP
// pages started server-paginating conversations, and claude.ai's app pages keep
// a ~5-turn window that evicts while it mounts. Measured live on 2026-08-26:
// NO programmatic scroll — `scrollTop=`, `scrollBy`, `scrollIntoView`, a
// synthetic `WheelEvent` — mounts a single additional turn there; only genuinely
// trusted user input does. The sweep above therefore cannot make those pages
// complete, and the clips measured 16/24 and 4/24.
//
// So the content script keeps a DOCUMENT-SCOPED accumulator instead: one
// MutationObserver that clones every turn that ever mounts, for as long as this
// document lives. The USER's own scrolling is the trusted input (D-07.1-5);
// `ensureTurnAccumulator()` below just makes sure something is watching while
// they do it. Plan 02 drives its live counter, plan 04 starts it at document
// load for users who opt in per host.
//
// THE ORDER OF THE THREE CALLS BELOW IS THE WHOLE FEATURE:
//   ensureTurnAccumulator()  → start watching BEFORE the sweep, so anything the
//                              sweep does mount is captured too;
//   runCaptureHelper()       → the D-45 sweep (still complete on share pages
//                              and Gemini, a no-op on paginating app pages);
//   accumulator.reinsert()   → put the accumulated turns back into the LIVE DOM,
//                              in the CONTENT SCRIPT, before captureForClip
//                              serializes. It cannot move to the offscreen
//                              document: `applyPreExtractionShims` runs there
//                              on ALREADY-SERIALIZED HTML, which by definition
//                              no longer contains anything the page unmounted.
//
// ─── PHASE 07.1 PLAN 06 — ONE INSTANCE PER DOCUMENT (CR-05) ────────────────
//
// There are two ways this file can enter a document: the registered content
// script at `document_idle` (observe-from-load) and the clip gesture's
// `executeScript` recovery in sendToTabWithInjection. Until plan 06 only the
// ACCUMULATOR was deduped across those two; the `onMessage` listener and the
// guided controller were plain closure variables, so a second injection added a
// SECOND listener and a SECOND controller. Two listeners answering one CLIP_TAB
// is a race between "held clip" (injection A, controller pending) and "silent
// partial clip" (injection B, fresh controller, fresh completeness state) — the
// exact dichotomy this phase exists to remove. Two controllers also meant two
// poll timers and a possible second GUIDED_CLIP_FINALIZE, i.e. a second file.
//
// So the WHOLE instance now lives behind ONE slot on the isolated world's
// `window` — `__clipperContentScript`, the only place a per-document singleton
// can live when each injection evaluates this module afresh. The record it
// holds is the single source of truth for the accumulator, the controller and
// the registered listener.
//
// Two rules the takeover path must keep, and both are load-bearing:
//
//   1. A LIVE owner wins. `installContentScript` returns null for the second
//      injection and that injection does nothing at all.
//   2. A DEAD owner is replaced WITHOUT losing the accumulator. WXT's
//      `ContentScriptContext` constructor calls `stopOldScripts()`, which
//      invalidates every older context for this entrypoint the moment a newer
//      copy starts — so in practice the second injection usually arrives to find
//      the first one already invalidated. Its listener is still registered
//      though (WXT does not remove it), which is why the owner's release
//      function removes it explicitly before the new owner registers its own.
//      The accumulator is deliberately NOT dropped: it is a page-side
//      MutationObserver that is still collecting, and throwing it away on
//      re-injection would produce the very partial clip this guard prevents.
//
// CRITICAL anti-patterns avoided here:
//   - Pitfall 3 (RESEARCH.md 678-684): defuddle is NEVER imported in this file.
//     The full Defuddle bundle stays in the offscreen document. The capture
//     helpers are pure DOM code with no defuddle dependency, so importing them
//     does not pull the extractor bundle into the content script.
//   - Pitfall 8 (RESEARCH.md 713-718): all `browser.*` / `chrome.*` / `window`
//     / `document` / `location` access happens inside `installContentScript()`,
//     never at module top level. The dependency bag below resolves each of them
//     LAZILY, and only when the caller did not supply one — which is also what
//     makes this entrypoint unit-testable without a DOM (see
//     src/lib/observe/__tests__/fromLoad.test.ts §7 and
//     src/lib/site-rules/capture/__tests__/injection.test.ts).

import { defineContentScript } from 'wxt/utils/define-content-script';
import { captureForClip } from '@/lib/dom/captureForClip';
import { serializeDom, type CaptureMode } from '@/lib/dom/serializeDom';
import { loadLastMode, saveLastMode } from '@/lib/dom/captureMode';
import {
  runCaptureHelper as runCaptureHelperImpl,
  createTurnAccumulator,
  resolveCaptureConfig,
  createGuidedClipController,
  isGuidedSurface,
  GUIDED_PENDING_CODE,
  type GuidedCaptureMode,
  type GuidedClipController,
  type ScrollCaptureConfig,
  type TurnAccumulator,
} from '@/lib/site-rules/capture';
import {
  isObserveEnabled,
  resolveObserveSite,
  type ObserveChromeFacade,
} from '@/lib/observe/fromLoad';
import { removeReviewCards, showReviewCard } from '@/lib/review/card';
import { reviewRateMessageKey } from '@/lib/review/listing';

/**
 * Where the per-DOCUMENT instance record lives (phase 07.1 plan 06, CR-05).
 *
 * A plain string constant — reading or writing `window` happens only inside
 * `installContentScript()`, so this declaration still touches no globals
 * (Pitfall 8). Exported so the e2e double-injection probe can read it from the
 * isolated world via `chrome.scripting.executeScript({func})`.
 */
export const CONTENT_SCRIPT_INSTANCE_SLOT = '__clipperContentScript';

/** How often the soft-navigation watcher re-reads `location.pathname`. */
export const SOFT_NAV_POLL_MS = 1000;

/**
 * The slice of WXT's `ContentScriptContext` this entrypoint uses.
 *
 * `ctx.setInterval` is deliberately preferred over a bare `setInterval`
 * (WR-04): it auto-clears on invalidation, so no orphaned poll can outlive the
 * injection that started it and keep calling `chrome.storage` on a dead
 * context once per second, forever.
 */
export interface ContentScriptCtx {
  setInterval(handler: () => void, timeout?: number): number;
  onInvalidated(cb: () => void): () => void;
}

/** The `location` fields this file reads. */
export interface ContentScriptLocation {
  readonly hostname: string;
  readonly pathname: string;
  readonly origin: string;
  readonly href: string;
}

type MessageListener = (
  msg:
    | {
        type?: string;
        mode?: CaptureMode;
        dest?: string;
        // SHOW_REVIEW_CARD (quick-260928-u9o) — validated at runtime.
        count?: unknown;
        offerNever?: unknown;
      }
    | undefined,
  sender: unknown,
  sendResponse: (response?: unknown) => void,
) => boolean | undefined;

/**
 * The per-DOCUMENT singleton record (CR-05).
 *
 * Shared across every injection into this document. `installs` and `owners`
 * are not bookkeeping for its own sake: they are what an out-of-process probe
 * can read to prove that N injections produced exactly one live listener.
 */
export interface ContentScriptRecord {
  /** True while an injection owns this document and its listener is live. */
  alive: boolean;
  /** How many injections have evaluated this module in this document. */
  installs: number;
  /** How many of those took ownership. */
  owners: number;
  /** Registered `onMessage` listeners belonging to this file. MUST be ≤ 1. */
  listeners: number;
  accumulator: TurnAccumulator | null;
  guided: GuidedClipController | null;
  /** Tear down the current owner: remove its listener, drop its controller. */
  release: (() => void) | null;
}

/**
 * Everything this entrypoint touches that is not pure.
 *
 * Every field is optional and resolves to the real browser API when omitted.
 * They exist so the gates, the lifecycle and the single-instance guard can be
 * asserted in vitest without a DOM — the three things plan 06 fixes are all
 * about WHEN and HOW OFTEN something is constructed, which no lower-level
 * module can observe.
 */
export interface ContentScriptDeps {
  readonly ctx: ContentScriptCtx;
  readonly win?: Record<string, unknown>;
  readonly doc?: Document;
  readonly loc?: ContentScriptLocation;
  readonly addMessageListener?: (listener: MessageListener) => void;
  readonly removeMessageListener?: (listener: MessageListener) => void;
  readonly sendRuntimeMessage?: (msg: unknown) => Promise<unknown>;
  readonly observeFacade?: ObserveChromeFacade;
  readonly getMessage?: (key: string, substitutions?: string | string[]) => string;
  readonly createAccumulator?: (config: ScrollCaptureConfig) => TurnAccumulator;
  readonly createGuided?: (
    options: Parameters<typeof createGuidedClipController>[0],
  ) => GuidedClipController | null;
  readonly sweep?: (host: string) => Promise<unknown>;
}

export interface ContentScriptInstance {
  /** The opt-in load-time start (plan 04). Never throws. */
  startObservingFromLoad(): Promise<void>;
  /** The shared per-document record this injection owns. */
  readonly record: ContentScriptRecord;
}

function newRecord(): ContentScriptRecord {
  return {
    alive: false,
    installs: 0,
    owners: 0,
    listeners: 0,
    accumulator: null,
    guided: null,
    release: null,
  };
}

/**
 * Install this content script into a document, or decline because a live
 * injection already owns it.
 *
 * Returns null when — and only when — another injection is currently the
 * owner. A null return means "do nothing": no listener, no controller, no
 * timer, and above all no teardown of the owner's state.
 */
export function installContentScript(
  deps: ContentScriptDeps,
): ContentScriptInstance | null {
  // These three deliberately SHADOW the browser globals they stand in for, so
  // the body below reads exactly as it did when it used them directly — and so
  // the source-level wiring assertions in
  // src/lib/site-rules/capture/__tests__/{capture,guided}.test.ts still describe
  // the code they are pinning. `globalThis.x` rather than bare `x` on the right
  // of `??`, because a bare `document` there would resolve to the shadowing
  // declaration itself and hit the temporal dead zone.
  const ctx = deps.ctx;
  const win =
    deps.win ?? (globalThis.window as unknown as Record<string, unknown>);
  const document: Document = deps.doc ?? globalThis.document;
  const location: ContentScriptLocation = deps.loc ?? globalThis.location;
  const addMessageListener =
    deps.addMessageListener ??
    ((l: MessageListener) =>
      browser.runtime.onMessage.addListener(l as unknown as never));
  const removeMessageListener =
    deps.removeMessageListener ??
    ((l: MessageListener) =>
      browser.runtime.onMessage.removeListener(l as unknown as never));
  const sendRuntimeMessage =
    deps.sendRuntimeMessage ?? ((msg: unknown) => browser.runtime.sendMessage(msg));
  const getMessage =
    deps.getMessage ??
    ((key: string, substitutions?: string | string[]) => {
      try {
        return chrome.i18n.getMessage(key, substitutions);
      } catch {
        return '';
      }
    });
  const createAccumulator = deps.createAccumulator ?? createTurnAccumulator;
  const createGuided = deps.createGuided ?? createGuidedClipController;
  // Shadows the import for the same reason as `document`/`location` above.
  const runCaptureHelper = deps.sweep ?? runCaptureHelperImpl;

  // ── The per-document singleton (CR-05) ──────────────────────────────────
  const record =
    (win[CONTENT_SCRIPT_INSTANCE_SLOT] as ContentScriptRecord | undefined) ??
    newRecord();
  win[CONTENT_SCRIPT_INSTANCE_SLOT] = record;
  record.installs += 1;

  // Rule 1: a live owner wins outright. This injection is inert — and, in
  // particular, touches NONE of the owner's state on its way out.
  if (record.alive) return null;

  // Rule 2: take over from a dead owner without losing what it collected.
  // `release()` is idempotent, so this is a no-op when WXT's stopOldScripts
  // already invalidated the previous context (the usual case).
  try {
    record.release?.();
  } catch {
    /* a dead context can throw on the way out; it is still dead */
  }
  record.release = null;
  record.guided = null; // the previous owner's controller dispatched over a dead port
  record.alive = true;
  record.owners += 1;

  let softNavigationTimer: number | null = null;
  /** Set by `release()` below. Declared here so no closure reads it in TDZ. */
  let released = false;

  /**
   * Start watching this page's conversation, once, if it is an AI-chat host.
   *
   * Returns null on every other page after a single host lookup — no DOM
   * work, no observer, no behaviour change. Never throws: a failure here must
   * degrade to "clip what is mounted", not break the user's clip.
   *
   * The accumulator lives on the shared record rather than in this closure, so
   * a later injection that takes over this document inherits the turns this
   * one already collected instead of starting blind.
   */
  function ensureTurnAccumulator(): TurnAccumulator | null {
    if (record.accumulator) return record.accumulator;

    const config = resolveCaptureConfig(location.hostname);
    if (!config) return null;
    try {
      const created = createAccumulator(config);
      created.start();
      record.accumulator = created;
    } catch {
      record.accumulator = null;
    }
    return record.accumulator;
  }

  /**
   * Phase 07.1 plan 04 — start accumulating at LOAD, for opted-in sites only.
   * Phase 07.1 plan 06 — with the gates in the order CR-03 requires.
   *
   * Three gates, all of which must pass, and all of which fail closed:
   *   1. the host is one of the two registry sites (exact match);
   *   2. the user turned this site on, read from `clipper:observe:<site>`;
   *   3. the path is a conversation on that host — `isGuidedSurface` is the
   *      same predicate the guided flow uses, so the two can never disagree
   *      about what counts as a conversation.
   *
   * WHY GATE 3 MOVED LAST (CR-03). Host and opt-in are settled facts: neither
   * can change under us without a hard navigation or an Options visit. The
   * PATH can, and moving into a conversation is the commonest navigation on
   * both of these sites — the user opens `chatgpt.com/` and clicks a thread in
   * the sidebar, which is a pushState to `/c/<id>`. While the path gate ran
   * SECOND, that entry path armed nothing at `document_idle`, nothing noticed
   * the transition, and the whole opt-in feature did nothing unless the user
   * landed directly on a conversation URL. So the watcher is armed as soon as
   * the host and the opt-in are established, and the path gate is re-evaluated
   * by the watcher on every soft navigation.
   *
   * What did NOT widen: gate 2 still comes first and still gates everything,
   * so "off" still means off. Arming a 1s `location.pathname` read on a host
   * the user explicitly opted into is not observation of that page — nothing
   * is read from the DOM, and no accumulator exists, until gate 3 passes.
   *
   * On every other page — including these hosts with the toggle off — this
   * costs one host lookup and, at most, one storage read. It never throws:
   * a failure here must leave the page exactly as it was.
   */
  async function startObservingFromLoad(): Promise<void> {
    try {
      const site = resolveObserveSite(location.hostname);
      if (!site) return;
      if (!(await isObserveEnabled(site, deps.observeFacade))) return;
      armSoftNavigationReset();
      if (!isGuidedSurface(location.hostname, location.pathname)) return;
      ensureTurnAccumulator();
    } catch {
      /* never break the page the user is reading */
    }
  }

  /**
   * The guided-completion controller for this page, or null when this page
   * is not a paginating app surface (share pages, gemini, every other host).
   *
   * Constructed lazily and only once per document, for the same reason as the
   * accumulator: importing this file must touch no globals (Pitfall 8), and a
   * page that is never clipped must pay nothing.
   */
  function ensureGuidedController(
    accumulator: TurnAccumulator | null,
  ): GuidedClipController | null {
    if (record.guided) return record.guided;
    if (!accumulator) return null;
    if (!isGuidedSurface(location.hostname, location.pathname)) return null;
    const config = resolveCaptureConfig(location.hostname);
    if (!config) return null;
    try {
      record.guided =
        createGuided({
          config,
          accumulator,
          doc: document,
          // NO sweep hook (LIVE-13): the guided flow never scrolls the page
          // programmatically — the kill chain proved it mounts nothing on
          // these surfaces, and the self-scroll at finalize disoriented a live
          // UAT user. The accumulator already holds everything.
          // T-07.1-04: this crosses into the privileged pipeline. Web pages
          // cannot reach it — the extension declares no externally_connectable
          // match for these hosts — and the service worker re-checks
          // sender.id + a real sender.tab before running anything.
          dispatchFinalize: (msg) => sendRuntimeMessage(msg),
        }) ?? null;
    } catch {
      record.guided = null;
    }
    if (record.guided) armSoftNavigationReset();
    return record.guided;
  }

  /**
   * SPA-02, applied to the guided state.
   *
   * A HARD navigation destroys this document outright, so nothing survives it.
   * A SOFT (pushState) navigation does not — and moving from one conversation
   * to the next is the most common soft navigation on both of these sites.
   * Left alone, a banner raised for conversation A would keep counting while B
   * loaded, and — worse — A's accumulated turns would be re-inserted into B's
   * clip, because the accumulator is deliberately document-scoped and would
   * happily outlive the conversation it observed.
   *
   * So a path change resets BOTH: the controller (banner, poll, pending clip)
   * and the accumulator (turns and their reconstructed order), then re-runs the
   * gates for the new path. That re-run is what makes CR-03's fix complete: the
   * watcher is armed on an opted-in HOST, and it is this handler that decides,
   * per path, whether anything should be accumulated.
   *
   * WR-04: the timer belongs to WXT's context, so it is cleared when the
   * injection is invalidated. There is no path on which it can outlive us.
   */
  function armSoftNavigationReset(): void {
    if (softNavigationTimer !== null) return;
    let lastPath = location.pathname;
    softNavigationTimer = ctx.setInterval(() => {
      if (released) return;
      if (location.pathname === lastPath) return;
      lastPath = location.pathname;
      resetConversationState();
      // A soft navigation to another conversation on an opted-in site is
      // still an opted-in conversation: start watching the new one at once,
      // exactly as a hard load would. On a path that is NOT a conversation
      // this re-runs the gates and correctly stops at gate 3, leaving the
      // watcher armed for the next click.
      void startObservingFromLoad();
    }, SOFT_NAV_POLL_MS);
  }

  /** Drop everything scoped to the conversation we were just looking at. */
  function resetConversationState(): void {
    try {
      record.guided?.destroy();
    } catch {
      /* ignore */
    }
    record.guided = null;
    try {
      record.accumulator?.stop();
    } catch {
      /* ignore */
    }
    record.accumulator = null;
  }

  const listener: MessageListener = (msg, _sender, sendResponse) => {
    // Async response pattern: handler returns Promise → sendResponse called when promise resolves
    (async () => {
      try {
        if (msg?.type === 'CLIP_TAB' || msg?.type === 'RECAPTURE') {
          const requestedMode: CaptureMode | undefined = msg.mode;
          const mode: CaptureMode = requestedMode ?? (await loadLastMode(location.origin));

          // WR-03: set when this clip re-inserts recovered turns, so the
          // capture below can run inside `withReinserted` and the clones are
          // removed again on BOTH the success and the throw path.
          let reinsertOwner: ReturnType<typeof ensureTurnAccumulator> = null;

          // D-45 scroll-capture (plan 07-05): de-virtualize AI-chat turns
          // BEFORE serializing. Guarded on mode !== 'selection' so the
          // quick-260610-097 zero-awaits-before-serialize contract below
          // still holds for selection clips; runCaptureHelper itself
          // short-circuits to a no-op on every non-AI-chat host and never
          // throws, so a capture failure degrades to the pre-D-45 behavior
          // (clip what is on screen) rather than failing the clip.
          if (mode !== 'selection') {
            const accumulator = ensureTurnAccumulator();

            // Phase 07.1 plan 02 — the guided gate (D-07.1-5).
            //
            // On a paginating app surface where completeness cannot be
            // established, HOLD the clip instead of returning whatever
            // happens to be mounted. The 2026-08-26 diagnosis measured that
            // "whatever happens to be mounted" as 4 turns of a 24-turn
            // conversation, written to a file with no indication anything was
            // missing. Success criterion 2 makes that outcome the bug.
            //
            // Returns 'proceed' on every non-guided page (the controller is
            // null there), on a short thread that is already whole, and on
            // the service worker's own capture during finalize.
            //
            // CR-05: there is exactly ONE controller per document, so this
            // decision cannot be raced by a second injection answering the
            // same CLIP_TAB from a fresh completeness state.
            const guided = ensureGuidedController(accumulator);
            // LIVE-14: forward the popup's explicit destination so a HELD clip
            // finalizes where the user asked, not where the last successful
            // clip on this origin happened to land. Validated against the set
            // the SW pipeline can dispatch headlessly; anything else (absent,
            // garbage) leaves it undefined and the SW falls back to
            // loadLastDest exactly as before.
            const GUIDED_DESTS = ['download', 'copy', 'vault', 'obsidian'] as const;
            const requestedDest = GUIDED_DESTS.includes(
              msg?.dest as (typeof GUIDED_DESTS)[number],
            )
              ? (msg.dest as (typeof GUIDED_DESTS)[number])
              : undefined;
            const decision =
              guided?.requestClip(mode as GuidedCaptureMode, requestedDest) ??
              'proceed';
            if (decision === 'pending') {
              // Mirrors the NO_SELECTION envelope shape (quick-260610-097) so
              // the popup can branch on `error.code` and show a friendly,
              // non-error state rather than a "couldn't clip" toast.
              sendResponse({
                ok: false,
                error: {
                  code: GUIDED_PENDING_CODE,
                  message: getMessage('error_guided_pending'),
                },
              });
              return;
            }

            // The finalize path has JUST run this sweep (guided.ts
            // `finalize()`), and each run owns a 10s budget — doing it twice
            // would double the wait for nothing. Every other path sweeps
            // exactly as before.
            if (!guided || guided.state() !== 'finalizing') {
              await runCaptureHelper(location.hostname);
            }
            // Re-insert HERE, in the content script, while the live DOM is
            // still the thing that will be serialized. Never in offscreen.
            //
            // WR-03: insertion is PAIRED with removal via `withReinserted`
            // below, rather than left in the page. The clones are our nodes,
            // not the page's, and before this pairing they stayed in the
            // thread the user was reading after the clip finished.
            reinsertOwner = accumulator ?? null;
          }

          // Capture FIRST (quick-260610-097): in selection mode,
          // captureForClip serializes synchronously on receipt — no awaits
          // (saveLastMode included) may run before it, or SPA re-renders
          // get a tick to destroy the selection. Auto/full-page still
          // wait for DOM stability inside captureForClip.
          // WR-03: when turns were recovered, serialize INSIDE the paired
          // insert/remove scope. A reinsert failure still degrades to "clip
          // what is mounted" rather than failing the clip, exactly as the
          // bare `reinsert()` call it replaces did.
          let capture: Awaited<ReturnType<typeof captureForClip>>;
          if (reinsertOwner) {
            try {
              capture = await reinsertOwner.withReinserted(
                () => captureForClip(mode),
                document,
              );
            } catch {
              capture = await captureForClip(mode);
            }
          } else {
            capture = await captureForClip(mode);
          }
          if (!capture.ok) {
            sendResponse({ ok: false, error: capture.error });
            return;
          }

          // With option-2 commands.ts (Phase 4 plan-13), shortcut-driven
          // CLIP_TAB envelopes carry the SW-resolved value (loadLastMode
          // result), so this save-back is a no-op overwrite of the same
          // value — preserving the user's just-flipped popup intent.
          // Manual-popup flows (where the popup sends an explicit mode)
          // continue to behave as before. (Moved AFTER capture in
          // quick-260610-097 to remove one more await from the selection
          // window; persistence semantics unchanged.)
          if (requestedMode) await saveLastMode(location.origin, requestedMode);

          sendResponse({
            ok: true,
            html: capture.html,
            url: location.href,
            title: document.title,
            mode,
          });
          return;
        }
        if (msg?.type === 'GET_LAST_MODE') {
          sendResponse({ ok: true, mode: await loadLastMode(location.origin) });
          return;
        }
        if (msg?.type === 'SHOW_REVIEW_CARD') {
          // quick-260928-u9o (LD-4) — the in-page review card after a
          // headless clip. The SW decided the ask is due; this only renders.
          // Top frame only, and a malformed envelope is ignored rather than
          // half-rendered.
          const count = msg.count;
          const offerNever = msg.offerNever;
          if (
            !isTopFrame() ||
            typeof count !== 'number' ||
            !Number.isFinite(count) ||
            typeof offerNever !== 'boolean'
          ) {
            sendResponse({ ok: false });
            return;
          }
          showReviewCard(document, {
            count,
            offerNever,
            strings: {
              body: getMessage('review_banner_body', [String(count)]),
              rate: getMessage(reviewRateMessageKey()),
              notNow: getMessage('review_banner_not_now'),
              never: getMessage('review_banner_dismiss'),
            },
            // The SW re-checks the due-state and writes; the card never does.
            onAction: (action) => {
              try {
                void sendRuntimeMessage({ type: 'REVIEW_CARD_ACTION', action }).catch(
                  () => {},
                );
              } catch {
                /* a dead runtime: the popup banner still carries the ask */
              }
            },
          });
          sendResponse({ ok: true });
          return;
        }
        if (msg?.type === 'GET_SELECTION') {
          // Lightweight read for context-menu selection capture (no waitForDomStable).
          // When the user invokes the selection-clip shortcut/menu with no text
          // selected, serializeDom('selection') returns '' — pre-fix, the empty
          // string flowed all the way through PROCESS_HTML and produced a 0-byte
          // .md download. Short-circuit here so runClipPipeline's existing
          // !capture?.ok early-return (contextMenus.ts:107) silently no-ops.
          // We can't surface a toast from the SW (chrome.notifications would
          // require a permission expansion PRIV-01 forbids), so a silent
          // no-op + absent-download is the user-visible signal.
          const html = serializeDom('selection');
          if (!html) {
            sendResponse({
              ok: false,
              error: { code: 'PICKER_CANCELLED', message: 'No text selected' },
            });
            return;
          }
          sendResponse({
            ok: true,
            html,
            url: location.href,
            title: document.title,
          });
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
    return true; // keep the message channel open for async sendResponse
  };

  addMessageListener(listener);
  record.listeners += 1;

  /**
   * Hand this document back.
   *
   * Idempotent via its own flag rather than via `record.alive`, because WXT
   * invalidates the previous context BEFORE the newer injection runs — so by
   * takeover time `alive` is already false and a guard on it would skip the
   * one thing that actually matters here: removing the listener.
   *
   * The accumulator is deliberately left running. It is a page-side
   * MutationObserver, it is still collecting, and the next owner adopts it.
   */
  const release = (): void => {
    if (released) return;
    released = true;
    record.alive = false;
    try {
      removeMessageListener(listener);
    } catch {
      /* the port may already be dead; the listener is gone either way */
    }
    record.listeners -= 1;
    try {
      record.guided?.destroy();
    } catch {
      /* ignore */
    }
    record.guided = null;
    // quick-260928-u9o — a review card from an invalidated context has a dead
    // runtime: its buttons could no longer reach the SW.
    try {
      removeReviewCards(document);
    } catch {
      /* ignore */
    }
    if (record.release === release) record.release = null;
  };
  record.release = release;
  ctx.onInvalidated(release);

  return { startObservingFromLoad, record };
}

/**
 * true in the top frame. The content script is registered for the top frame
 * only, so this is a second fence for SHOW_REVIEW_CARD. A cross-origin parent
 * makes `window.top` access throw on some engines; that is "not top".
 */
function isTopFrame(): boolean {
  try {
    if (typeof window === 'undefined') return true;
    return window.top === window.self;
  } catch {
    return false;
  }
}

export default defineContentScript({
  registration: 'runtime',
  main(ctx) {
    const instance = installContentScript({ ctx });
    // A live injection already owns this document (CR-05). Do nothing — not
    // even a teardown: the owner's accumulator is what makes its clip complete.
    if (!instance) return;

    // Phase 07.1 plan 04 — the opt-in load-time start. Fire-and-forget AFTER
    // the listener is wired, so a clip that arrives during the storage read is
    // never dropped. On a non-observed page this resolves after one host
    // lookup and does nothing at all.
    void instance.startObservingFromLoad();
  },
});
