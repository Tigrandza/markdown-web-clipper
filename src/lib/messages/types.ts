// src/lib/messages/types.ts
// PATTERNS.md lines 618-685, RESEARCH.md lines 211-244.
//
// Zod-validated cross-context message envelopes for the extension's four
// origin contexts (popup, content script, service worker, offscreen document).
//
// Every message handler in plans 06/07/08/09 MUST call
// `ClipperMessageSchema.safeParse(msg)` before acting on the payload —
// this is the T-1-MSG-01 mitigation in the threat register. Returning an
// `ErrorResponse` on parse failure prevents malformed input from crashing
// the service worker.
//
// `ClipperMessage` = the discriminated union of all request shapes.
// `ClipperResponse` = the union of result shapes (`ProcessResult`,
//   `ErrorResponse`, `OkResponse`).

import { z } from 'zod';
import { SiteRuleSchema } from '@/lib/site-rules/schema';

// Hoisted: ImageModeEnum is referenced inside ProcessHtmlSchema's inline
// `template` field below as well as the dedicated SaveToVault image
// validation further down. Defining it once at the top of the file
// avoids a "used before declaration" TS error and keeps the canonical
// list in a single place. (Original definition was below; it's the
// same enum, just hoisted.)
export const ImageModeEnum = z.enum(['skip', 'reference', 'base64']);
export type ImageMode = z.infer<typeof ImageModeEnum>;

// --- Error vocabulary (hoisted; reused across requests + responses) -------
//
// `ErrorCodeEnum` is the canonical error-code vocabulary. Hoisted up here
// (originally declared in the Responses section) because the inner-error
// shape (`ErrorResponseSchemaInner`) is reused by the canonical
// ErrorResponseSchema below; declaring once and reusing keeps the two
// surfaces in lockstep.

export const ErrorCodeEnum = z.enum([
  'NEEDS_REPROMPT',     // FSA queryPermission returned 'prompt' — popup must re-trigger gesture
  'CAP_HIT',            // 100-image cap exceeded (D-28)
  'IMAGE_FETCH_FAIL',   // individual image fetch failed (aggregated in summary toast per D-11)
  'YAML_INVALID',       // hand-rolled YAML parser rejected the editor input (D-18)
  // Phase 3 additions:
  'TEMPLATE_INVALID',   // template Zod parse / auto-pick threw
  'PICKER_CANCELLED',   // user pressed Esc, or active-tab snapshot stale (T-PICK-02)
  'SITE_RULE_INVALID',  // site rule Zod parse / resolve threw
  'NO_SELECTION',       // CLIP_TAB selection-mode serialize returned '' (selection lost or never made) — quick-260610-097
  // Phase 07.1 plan-02 (REQ-AICHAT-02 / D-07.1-5). NOT an error in the usual
  // sense — the clip is being HELD, not failed. It rides the error envelope for
  // exactly the reason NO_SELECTION does: the CS's CLIP_TAB response has only
  // two shapes, and `{ok:false, error:{code}}` is the one the popup already
  // knows how to branch on. ClipTab renders it as an informational status with
  // no debug affordance, never as a failure toast.
  'GUIDED_PENDING',
  // Phase 07.1 plan-07 (CR-04). The headless finalize pipeline gave up. THIS
  // one is a real failure, and it exists because `GUIDED_CLIP_FINALIZE` used to
  // answer `{ok:true}` unconditionally: `runClipPipeline` was `Promise<void>`
  // and early-returned on capture, offscreen and save failures alike, so a
  // clip that never reached disk was indistinguishable on the wire from one
  // that did. The banner reads this code's message as its failure line.
  'GUIDED_FINALIZE_FAILED',
]);
export type ErrorCode = z.infer<typeof ErrorCodeEnum>;

// Inner-error shape (the `error` field of an ErrorResponse). Hoisted so it
// can be reused without an outer ok:false envelope where needed.
export const ErrorResponseSchemaInner = z.object({
  message: z.string(),
  stack: z.string().optional(),
  code: ErrorCodeEnum.optional(),
});

// --- Requests (CS -> SW, SW -> Offscreen) ----------------------------------

export const ClipRequestSchema = z.object({
  type: z.literal('CLIP_REQUEST'),
  html: z.string(),
  url: z.string(),
  mode: z.enum(['auto', 'full-page', 'selection']),
  // Optional popup-resolved template id (selectedTemplateId ?? appliedTemplateId).
  // Forwarded by the SW into PROCESS_HTML so a template's imageMode override
  // is honored at offscreen image-pre-pass time. Absent → offscreen falls
  // back to 'builtin:article', which forces imageMode='reference' regardless
  // of the global STORAGE_KEY preference (article.ts:16).
  templateId: z.string().optional(),
});
export type ClipRequest = z.infer<typeof ClipRequestSchema>;

export const ProcessHtmlSchema = z.object({
  type: z.literal('PROCESS_HTML'),
  html: z.string(),
  url: z.string(),
  mode: z.enum(['auto', 'full-page', 'selection']),
  // Image mode is read by the SENDER (popup/background) — chrome.storage is not
  // reliably available in offscreen documents, so the value travels in the
  // message envelope. Optional with default 'reference' (D-25) for back-compat.
  imageMode: z.enum(['skip', 'reference', 'base64']).optional(),
  // Phase 3 additions (optional for Phase 1/2 back-compat):
  // - templateId: resolved by SW from APPLY_TEMPLATE auto-pick before relay.
  // - template: pre-resolved Template object — required for USER templates
  //   because chrome.storage is not reliably available in offscreen
  //   documents (see comment ~line 160 in offscreen/main.ts). The SW
  //   resolves user templates (which live in chrome.storage.local) and
  //   forwards the full object so offscreen can skip its own storage
  //   read. Built-ins (templateId='builtin:*') are imported statically in
  //   offscreen and don't need this field.
  // - siteRule: resolved by the SW via resolveSiteRuleForDispatch() on every
  //   PROCESS_HTML (quick-261102-2ew); offscreen uses contentSelector
  //   / removeSelectors as a Defuddle pre-pass (RESEARCH Modification 2).
  templateId: z.string().optional(),
  // Pre-resolved Template object — structural shape mirrors
  // src/lib/templates/schema.ts TemplateSchema. Defined inline here to
  // avoid the messages/types ↔ templates/schema circular import (the
  // template schema itself uses ImageModeEnum from this file). The SW
  // has already validated the user-template payload via the
  // chrome.storage read path's TemplateRecordSchema.safeParse, so this
  // is a structural type guard rather than a re-validation.
  template: z
    .object({
      id: z.string(),
      schemaVersion: z.literal('0.1.0'),
      name: z.string(),
      behavior: z.string(),
      noteNameFormat: z.string(),
      path: z.string(),
      noteContentFormat: z.string(),
      properties: z.array(z.unknown()),
      triggers: z.array(z.string()),
      imageMode: ImageModeEnum.optional(),
    })
    .passthrough()
    .optional(),
  siteRule: SiteRuleSchema.optional(),
  // Phase 4 plan-10 (gap closure DEF-04-01) — per-clip cache key for the
  // offscreen blobCache. Required for batch-mode (SW pipeline passes
  // String(tabId)); optional for single-clip back-compat (popup callers
  // omit it; offscreen handler treats undefined → '' bucket).
  nonce: z.string().optional(),
});
export type ProcessHtml = z.infer<typeof ProcessHtmlSchema>;

export const CopyToClipboardSchema = z.object({
  type: z.literal('COPY_TO_CLIPBOARD'),
  text: z.string(),
});
export type CopyToClipboard = z.infer<typeof CopyToClipboardSchema>;

export const DownloadMarkdownSchema = z.object({
  type: z.literal('DOWNLOAD_MARKDOWN'),
  markdown: z.string(),
  filename: z.string(),
  // P3 Safari: the clipped page, where the fallback in-page download runs.
  tabId: z.number().int().optional(),
});
export type DownloadMarkdown = z.infer<typeof DownloadMarkdownSchema>;

// --- Phase 2 message schemas (FSA + image co-location) ---------------------

export const PickVaultFolderSchema = z.object({
  type: z.literal('PICK_VAULT_FOLDER'),
});
export type PickVaultFolder = z.infer<typeof PickVaultFolderSchema>;

export const ImageRefSchema = z.object({
  url: z.string(),
  filename: z.string(),                  // sanitized + uniquified per D-29
  base64: z.string().optional(),         // populated only for imageMode='base64'
});
export type ImageRef = z.infer<typeof ImageRefSchema>;

export const SaveToVaultSchema = z.object({
  type: z.literal('SAVE_TO_VAULT'),
  markdown: z.string(),                  // assembled MD (YAML + body)
  title: z.string(),                     // raw title — sanitized in offscreen via sanitizeFilename
  vaultId: z.string(),                   // IDB vault row id (D-36)
  imageMode: ImageModeEnum,
  // W-08 / 02-REVIEW.md — refine: image URLs must be unique within the
  // batch. The offscreen handler builds a `Map<string, string>` from
  // url → filename; duplicate keys silently keep the LAST entry, and the
  // orphan-cleanup pass would then delete files that belonged to the
  // earlier-keyed entry of the same URL. Not currently exploitable from
  // a trusted popup (PROCESS_HTML's per-image dedup keys on URL anyway),
  // but a stricter schema catches developer error in Phase 3 when more
  // producers gain access to the message channel.
  images: z.array(ImageRefSchema).refine(
    (arr) => new Set(arr.map((r) => r.url)).size === arr.length,
    'images must have unique urls (W-08)',
  ),
  // Phase 3 plan-05: when set, saveToVault skips uniquifyName + orphan
  // cleanup and writes the .md to this exact bare leaf filename inside
  // Clippings/. Used by Edit-tab Re-save (RESEARCH Pitfall 8) so a
  // user-edited title doesn't produce Article-2.md / Article-3.md and so
  // the Re-save path doesn't delete existing image attachments (with
  // images=[] the cleanup loop would otherwise wipe attachments/<slug>/).
  // Optional — Phase 1/2 SAVE_TO_VAULT callers omit it and keep first-clip
  // semantics (uniquify + orphan cleanup).
  overwriteExact: z.string().optional(),
  // Phase 4 plan-10 (gap closure DEF-04-01) — per-clip cache key for the
  // offscreen blobCache. MUST match the nonce passed in the same clip's
  // PROCESS_HTML so SAVE_TO_VAULT consumes the same bucket PROCESS populated.
  // Optional for single-clip back-compat (popup callers omit it; offscreen
  // handler treats undefined → '' bucket).
  nonce: z.string().optional(),
});
export type SaveToVault = z.infer<typeof SaveToVaultSchema>;

export const FetchImageBatchSchema = z.object({
  type: z.literal('FETCH_IMAGE_BATCH'),
  urls: z.array(z.string()),
  maxConcurrency: z.number().int().positive(),  // D-37 caller passes 4
  cap: z.number().int().positive(),             // D-28 caller passes 100
});
export type FetchImageBatch = z.infer<typeof FetchImageBatchSchema>;

export const ImageFetchProgressSchema = z.object({
  type: z.literal('IMAGE_FETCH_PROGRESS'),
  current: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type ImageFetchProgress = z.infer<typeof ImageFetchProgressSchema>;

export const ObsidianOpenSchema = z.object({
  type: z.literal('OBSIDIAN_OPEN'),
  uri: z.string().startsWith('obsidian://'),    // T-OBSIDIAN-01 mitigation: prefix check
});
export type ObsidianOpen = z.infer<typeof ObsidianOpenSchema>;

// --- Phase 3 message schemas (templates + site rules + picker) -------------
// Wired into the dispatcher via plan-03 (Wave 1 IPC). The discriminated union
// below carries them across all four extension contexts (popup, CS, SW,
// offscreen) under the same Zod-validated boundary as Phase 1/2 messages.

export const ApplyTemplateSchema = z.object({
  type: z.literal('APPLY_TEMPLATE'),
  url: z.string(),
  // schema.org @type list extracted by the popup before sending. Default to
  // an empty array so callers that don't yet wire schema.org parsing still
  // hit the URL-pattern leg of D-09 auto-pick.
  schemaOrgTypes: z.array(z.string()).default([]),
});
export type ApplyTemplate = z.infer<typeof ApplyTemplateSchema>;

export const GetTemplateListSchema = z.object({
  type: z.literal('GET_TEMPLATE_LIST'),
});
export type GetTemplateList = z.infer<typeof GetTemplateListSchema>;

export const RunPickerSchema = z.object({
  type: z.literal('RUN_PICKER'),
  tabId: z.number().int().positive(),
  mode: z.enum(['content', 'remove']),
});
export type RunPicker = z.infer<typeof RunPickerSchema>;

export const PickerResultSchema = z.object({
  type: z.literal('PICKER_RESULT'),
  // Empty string is the cancel signal (D-15: Esc cancel). Non-empty strings
  // are CSS selectors produced by inferSelector — the receiver MUST treat
  // selector === '' as "user cancelled" before any DOM lookup.
  selector: z.string(),
  mode: z.enum(['content', 'remove']),
});
export type PickerResult = z.infer<typeof PickerResultSchema>;

export const RunSiteRuleSchema = z.object({
  type: z.literal('RUN_SITE_RULE'),
  url: z.string(),
});
export type RunSiteRule = z.infer<typeof RunSiteRuleSchema>;

// --- Phase 4 message schemas (Gist destination + permissions) -------------
//
// Wire-protocol additions for the PRIV-01 surface area. Receivers MUST
// safeParse before acting (T-1-MSG-01 mitigation preserved).
// (BATCH-01 multi-tab batch + DEST-05 Gist were removed in the free
// edition — single-page clip only, no Gist destination.)

// PERMISSION_STATE_CHANGED (SW → popup): broadcast on
// chrome.permissions.onAdded / onRemoved for `<all_urls>`. Popup uses this
// to enable/disable the overflow menu items live without polling
// chrome.permissions.contains on every render (D-20).
export const PermissionStateChangedSchema = z.object({
  type: z.literal('PERMISSION_STATE_CHANGED'),
  granted: z.boolean(),
});
export type PermissionStateChanged = z.infer<typeof PermissionStateChangedSchema>;

// --- Phase 07.1 plan-02 (REQ-AICHAT-02 / D-07.1-5) -------------------------
//
// GUIDED_CLIP_FINALIZE (content script → SW): the guided-completion controller
// has established that the conversation is complete (or the user pressed
// "Clip now (partial)"), and asks the service worker to run the ordinary
// headless clip pipeline against the tab it came from.
//
// NO HTML RIDES IN THIS MESSAGE, deliberately, and for two reasons:
//
//   1. Size. A fully-recovered 24-turn conversation with re-inserted turns is
//      megabytes of markup. Keeping the payload to two fields means this can
//      never approach the 64MB runtime-message ceiling, whatever the thread
//      length.
//   2. Trust (T-07.1-04). The SW re-captures via its own CLIP_TAB rather than
//      accepting markup a page-adjacent context handed it. Anything a content
//      script could forge here, it could equally forge in the capture response
//      — but this way there is exactly ONE place that markup enters the
//      pipeline, and it is the same place every other clip uses.
//
// `.strict()` so an unexpected field is a parse failure rather than a silently
// ignored one.
export const GuidedClipFinalizeSchema = z
  .object({
    type: z.literal('GUIDED_CLIP_FINALIZE'),
    mode: z.enum(['auto', 'full-page']),
    // LIVE-14 — the destination the user REQUESTED when the clip was held.
    //
    // Without it the SW resolved the finalize destination from
    // loadLastDest(origin), i.e. the last clip that SUCCEEDED on this origin —
    // and a guided-held clip never records its own destination, because
    // saveLastDest runs only after a successful dispatch. On a paginating host
    // that is a DEADLOCK: the only way to make 'obsidian' the last destination
    // for claude.ai is a successful obsidian clip on claude.ai, and every
    // app-page clip there is held and finalized to the OLD destination. Live
    // UAT hit exactly this: vault granted, Obsidian clicked, file downloaded.
    //
    // Optional for the shortcut/context-menu entry points, which genuinely
    // mean "whatever I used last". All four destinations are dispatchable
    // headlessly.
    dest: z.enum(['download', 'copy', 'vault', 'obsidian']).optional(),
  })
  .strict();
export type GuidedClipFinalize = z.infer<typeof GuidedClipFinalizeSchema>;

// --- quick-260928-u9o (LD-4) -----------------------------------------------
//
// REVIEW_CARD_ACTION (content script → SW): the user clicked a button on the
// in-page review card (src/lib/review/card.ts) that the SW offered after a
// headless clip with SHOW_REVIEW_CARD.
//
// The card lives in an UNTRUSTED page, so this message is a request, not a
// fact. The SW (entrypoints/background/reviewPrompt.ts handleReviewCardAction)
// re-reads the review state and accepts the action only when the sender is a
// tab, the ask is due right now, and — for 'never' — "Never ask again" is on
// offer. The Rate URL is never carried here; the SW builds it from the
// hardcoded published listing id.
//
// `.strict()` so an unexpected field is a parse failure.
export const ReviewCardActionSchema = z
  .object({
    type: z.literal('REVIEW_CARD_ACTION'),
    action: z.enum(['rate', 'not-now', 'never']),
  })
  .strict();
export type ReviewCardActionMessage = z.infer<typeof ReviewCardActionSchema>;
export type ReviewCardAction = ReviewCardActionMessage['action'];

// GUIDED_CLIP_RESULT (SW → every open extension page) — DIV-07.1-10.
//
// The finalize travels content script → SW and back, so the popup is not in the
// conversation at all. Its `guided-pending` status therefore had no exit
// transition and cleared only on the NEXT clip attempt: invisible in the normal
// popup (which closes the moment the user clicks the page to scroll), but in
// popup-as-tab it read "Collecting the conversation…" indefinitely, including
// long after the clip had saved.
//
// This is a BROADCAST, not a request: the SW fires it once per finalize and
// ignores both the reply and the "no receiver" rejection that is the ordinary
// case. Deliberately NOT a member of `ClipperMessageSchema` — that union is the
// SW's inbound dispatcher, and this message only ever travels outward.
//
// Deliberately NOT `.strict()`: `savedAs` and `destination` ride along on the
// success shape, and a future field must not make older receivers reject the
// whole message.
export const GuidedClipResultSchema = z.object({
  type: z.literal('GUIDED_CLIP_RESULT'),
  ok: z.boolean(),
  destination: z.string().optional(),
  savedAs: z.string().optional(),
  error: ErrorResponseSchemaInner.optional(),
});
export type GuidedClipResult = z.infer<typeof GuidedClipResultSchema>;

export const ClipperMessageSchema = z.discriminatedUnion('type', [
  ClipRequestSchema,
  ProcessHtmlSchema,
  CopyToClipboardSchema,
  DownloadMarkdownSchema,
  PickVaultFolderSchema,
  SaveToVaultSchema,
  FetchImageBatchSchema,
  ImageFetchProgressSchema,
  ObsidianOpenSchema,
  // Phase 3 additions:
  ApplyTemplateSchema,
  GetTemplateListSchema,
  RunPickerSchema,
  PickerResultSchema,
  RunSiteRuleSchema,
  // Phase 4 additions (PRIV-01):
  PermissionStateChangedSchema,
  // Phase 07.1 addition (REQ-AICHAT-02):
  GuidedClipFinalizeSchema,
]);
export type ClipperMessage = z.infer<typeof ClipperMessageSchema>;

// --- Responses -------------------------------------------------------------

export const ProcessResultSchema = z.object({
  ok: z.literal(true),
  // Phase 3: BODY-only markdown. The popup is the canonical YAML-assembly
  // tier (Phase 2 D-21 invariant) and prepends `${yamlDraft}\n\n${markdown}`
  // at SAVE time. Offscreen no longer pre-wraps YAML.
  markdown: z.string(),
  title: z.string(),
  wordCount: z.number(),
  fallbackTriggered: z.boolean(),
  metadata: z.object({
    author: z.string(),
    published: z.string(),
    description: z.string(),
    domain: z.string(),
  }),
  // Phase 3 additions (optional for Phase 1/2 back-compat — selection mode
  // omits these entirely; auto/full-page populates them after template
  // resolution + interpolator).
  yamlDoc: z.record(z.string(), z.unknown()).optional(),
  noteName: z.string().optional(),
  templateId: z.string().optional(),
});
export type ProcessResult = z.infer<typeof ProcessResultSchema>;

// `ErrorCodeEnum` and `ErrorResponseSchemaInner` are hoisted to the top of
// this file (above the request schemas). The canonical ErrorResponseSchema
// envelope reuses them so the wire vocabulary stays single-sourced.

export const ErrorResponseSchema = z.object({
  ok: z.literal(false),
  error: ErrorResponseSchemaInner,      // OPTIONAL `code` — preserves Phase 1 back-compat
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

export const OkResponseSchema = z.object({ ok: z.literal(true) });
export type OkResponse = z.infer<typeof OkResponseSchema>;

export type ClipperResponse = ProcessResult | ErrorResponse | OkResponse;
