// entrypoints/offscreen/main.ts
//
// Offscreen runtime for the SW-orchestrated pipeline. WXT detects
// `entrypoints/offscreen/index.html` as an unlisted-page named "offscreen";
// THIS file is referenced from that HTML via <script type="module" src="./main.ts">
// and is therefore a plain ES module (NOT a WXT-managed entrypoint).
//
// Phase 1 responsibilities (preserved):
//   1. PROCESS_HTML — parse received HTML, run Defuddle (auto ONLY) or skip
//      it (full-page converts the entire <body> minus extension UI per
//      CONV-02 — fix quick-260609-wkl; selection converts the raw fragment),
//      then convert to Markdown via buildTurndown(). Surfaces CONV-07
//      fallbackTriggered (wordCount<200 in 'auto' mode).
//   2. COPY_TO_CLIPBOARD — keyboard-shortcut clipboard path. Uses
//      `document.execCommand('copy')` because offscreen documents lack user
//      activation and `navigator.clipboard.writeText` is rejected here
//      (Pitfall 2, RESEARCH.md 672-677).
//
// Phase 2 additions (plan 02-07):
//   3. Image pre-pass inside PROCESS_HTML — walk Defuddle's cleaned DOM,
//      filter trackers, cap at 100, fetch under createLimiter(4), then build
//      Turndown with the resulting imageMap so the rule emits the right
//      Markdown for every mode.
//
//      Reframing 3 (RESEARCH 122-129): selection mode bypasses Defuddle
//      entirely — srcset/lazy-load/tracker filters never run. To preserve
//      IMG-02 / IMG-03 contracts we COERCE imgMode to 'reference' in
//      selection mode regardless of stored preference. Net effect: selection
//      clips emit `![alt](url)` for every image; no fetch, no co-loc, no
//      base64. The user explicitly selected the fragment so the original
//      tracker URL ending up in the .md is acceptable (T-IMG-04 disposition).
//
//      D-29 per-image filename uniquification (open note from 02-06):
//      we own the per-image dedup loop in this PROCESS_HTML pre-pass — once
//      `imageFilenameFor` returns the candidate name we suffix `-1`, `-2`, …
//      against an in-memory Set so saveToVault (which writes filenames as-is)
//      sees a collision-free batch. The dedup MUST happen here, not in
//      saveToVault, because the markdown body is built from this same
//      imageMap and a write-time rename would break the embedded link.
//
//   4. SAVE_TO_VAULT — receives the assembled markdown + image refs from the
//      popup, looks up the active vault via getActiveVault(), looks up the
//      per-URL Blob from the in-memory _imageBlobs cache populated during
//      the prior PROCESS_HTML run, and dispatches saveToVault() (plan 02-06).
//      On {ok:false, code:'NEEDS_REPROMPT'} the envelope is forwarded back
//      to the popup so it can re-trigger showDirectoryPicker (D-03).
//
// FETCH_IMAGE_BATCH is INLINED into PROCESS_HTML's pre-pass rather than
// registered as a separate handler. Rationale: a separate handler would
// require a per-batch ID + a second cross-context round-trip, whereas the
// blobs are needed in this same offscreen scope to build the imageMap +
// hand off to saveToVault. The cleaner split is "PROCESS_HTML returns
// imageStats + filenames; SAVE_TO_VAULT consumes the cached blobs." Keeps
// the IPC surface minimal.
//
// CRITICAL invariant (Pitfall 4, T-DOS-01): image bytes NEVER round-trip
// through the SW. Co-located mode keeps Blobs in `_imageBlobs` here in
// offscreen until SAVE_TO_VAULT writes them straight to FSA. Base64 mode
// keeps the data URLs in `imageMap[url].base64` which travels back through
// the SW once (≤200KB per image — well under the 64MB chrome.runtime cap).
//
// CRITICAL message-handling rule: every inbound message is validated via Zod
// (ProcessHtmlSchema / CopyToClipboardSchema / SaveToVaultSchema) BEFORE the
// handler logic executes — T-1-MSG-CHK / T-IPC-01 mitigation.

import { runDefuddle, type DefuddleResult } from '@/lib/pipeline/defuddle';
import { buildTurndown } from '@/lib/pipeline/turndown';
import { shapeAiChatTurns } from '@/lib/site-rules/aichat/headings';
import { AI_CHAT_TEMPLATE_ID } from '@/lib/templates/builtin/aiChat';
import {
  ProcessHtmlSchema,
  CopyToClipboardSchema,
  SaveToVaultSchema,
  type ImageMode,
} from '@/lib/messages/types';
import { resolveCanonicalSrc } from '@/lib/images/resolveCanonicalSrc';
import { isTrackingPixel } from '@/lib/images/trackingFilter';
import { createLimiter } from '@/lib/images/concurrency';
import { fetchImage } from '@/lib/images/fetcher';
import { blobToDataUrl } from '@/lib/images/blobToDataUrl';
import { resolveImgMode } from '@/lib/images/modes';
import { imageFilenameFor } from '@/lib/images/filename';
import type { ImageMapEntry } from '@/lib/images/turndownRule';
import { sanitizeFilename } from '@/lib/utils/filename';
import { saveToVault } from '@/lib/destinations/vault';
import { getActiveVault } from '@/lib/vault/store';
import { resolveAgainstBase } from '@/lib/images/resolveAgainstBase';
// Phase 3 — interpolator runs in OFFSCREEN (RESEARCH Open Question 3 RESOLVED).
// Keep the templates/yaml join point close to Defuddle metadata + Turndown
// output. Popup is the canonical YAML-assembly tier (Phase 2 D-21 invariant);
// offscreen returns yamlDoc separately so popup seeds yamlDraft via
// serializeYaml(yamlDoc) — NO YAML pre-wrap here.
import { interpolate, buildInterpolatorCtx } from '@/lib/templates/interpolator';
import { buildPropertiesFromTemplate } from '@/lib/yaml/fromTemplate';
import { articleTemplate } from '@/lib/templates/builtin/article';
import { aiChatTemplate } from '@/lib/templates/builtin/aiChat';
import { arxivTemplate } from '@/lib/templates/builtin/arxiv';
import { loadUserTemplates } from '@/lib/templates/storage';
import { receiveDispatchedTemplateId } from '@/lib/templates/dispatch';
import type { Template } from '@/lib/templates/schema';

const IMAGE_CAP = 100;             // D-28 — 100 images per page
const CONCURRENCY = 4;             // D-37 + IMG-03 — max simultaneous fetches
const BASE64_CAP = 200 * 1024;     // D-30 — 200KB per image (data-URL string length)

interface ImageStats {
  fetched: number;   // successful fetches
  failed: number;    // fetch errors (network, SSRF, oversize)
  capped: number;    // dropped before fetch (over the 100 cap)
  filtered: number;  // dropped before fetch (tracking-pixel filter)
}

browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // W-04 / 02-REVIEW.md — defense-in-depth sender check. Same rationale
  // as the SW listener (entrypoints/background/index.ts). The offscreen
  // page handles privileged operations (SAVE_TO_VAULT writes to disk via
  // the FSA handle) so we explicitly reject anything that doesn't
  // originate from our own extension's contexts. The check is a no-op
  // today (the manifest has no externally_connectable block), but it
  // hard-stops accidental privilege exposure on any future loosening.
  if (sender.id !== browser.runtime.id) return false;
  (async () => {
    try {
      // PROCESS_HTML: Defuddle + image pre-pass (Phase 2) + Turndown
      const processed = ProcessHtmlSchema.safeParse(msg);
      if (processed.success) {
        const { html, url, mode, imageMode: msgImageMode } = processed.data;
        const doc = new DOMParser().parseFromString(html, 'text/html');
        // Inject base URL so relative/protocol-relative URLs resolve against the
        // original page's origin, not chrome-extension://
        const base = doc.createElement('base');
        base.href = url;
        doc.head.prepend(base);

        // Reframing 3 coercion (RESEARCH lines 122-129): selection mode
        // bypasses Defuddle entirely — srcset/lazy-load/tracker filters never
        // run. Selection mode coerces imgMode to 'reference' so we emit
        // `![alt](url)` only, matching the spirit of "selection is a quick
        // fragment-grab, not a full clip." The stored preference is
        // overridden silently for this clip; it persists for non-selection
        // clips. (T-IMG-04 disposition: tracker URLs may end up in the .md
        // for selection clips — accepted because the user explicitly selected
        // the fragment.)
        // imageMode arrives in the message envelope from the popup/background
        // sender (chrome.storage is not reliably available in offscreen
        // documents — see ProcessHtmlSchema comment). Fallback to the D-25
        // default 'reference' if the sender omitted it.
        let imgMode: ImageMode = msgImageMode ?? 'reference';
        if (mode === 'selection') {
          // Selection-mode coerce: explicit assignment so the Reframing 3
          // gate is grep-discoverable (`imgMode = 'reference'`).
          imgMode = 'reference';
        }

        // Selection mode: skip Defuddle (the fragment IS the target) and
        // skip the image pre-pass — selection mode bypasses fetch/co-loc/
        // base64 per Reframing 3. Keep the Phase 1 bare-buildTurndown
        // overload to preserve default `<img>` handling on the raw fragment.
        if (mode === 'selection') {
          const td = buildTurndown();
          const markdown = td.turndown(html);
          sendResponse({
            ok: true,
            markdown,
            title: doc.title || '',
            wordCount: countWords(html),
            fallbackTriggered: false,
            metadata: { author: '', published: '', description: '', domain: safeDomain(url) },
            imageStats: { fetched: 0, failed: 0, capped: 0, filtered: 0 },
            imageMap: {},
          });
          return;
        }

        // Mode branch (fix quick-260609-wkl):
        //   auto      — run Defuddle (with optional Phase 3 selector pre-pass).
        //   full-page — SKIP Defuddle entirely. CONV-02: full-page = entire
        //               document.body minus extension UI. Pre-fix, full-page
        //               ran Defuddle and produced output identical to auto,
        //               making the mode switch a no-op AND breaking the
        //               CONV-07 "re-clip in Full Page" recovery flow.
        // Then (both modes): the image pre-pass, then Turndown.
        //
        // Phase 3 — selector pre-pass (auto only): when the SW resolved a
        // site rule and attached it to the envelope, threaded
        // contentSelector + removeSelectors into runDefuddle. The pre-pass
        // clones the doc (no caller mutation) and applies removeSelectors
        // BEFORE contentSelector narrowing per RESEARCH Modification 2
        // ordering. No site rule → undefined options → Phase 1/2 fast path.
        // Site rules intentionally do NOT apply to full-page: they exist to
        // tune EXTRACTION, and full-page means "give me everything".
        const siteRule = processed.data.siteRule;
        let result: DefuddleResult;
        if (mode === 'full-page') {
          // Build a synthetic DefuddleResult-shaped object from the parsed
          // doc so ALL downstream code (image pre-pass, buildTurndown,
          // template interpolation, yamlDoc, noteName, sendResponse) runs
          // byte-unchanged.
          //
          // script/style/noscript/template strip is REQUIRED here (T-wkl-01):
          // Turndown emits the text content of <script>/<style> nodes unless
          // removed, and unlike the auto path this content is not
          // Defuddle-cleaned. The strip is scoped to this branch — a global
          // td.remove(...) in buildTurndown would change behavior for the
          // 30+ snapshot fixtures. [data-clipper-ui] is belt-and-braces: the
          // CS serializer already removed it from its clone.
          const bodyClone = doc.body.cloneNode(true) as HTMLElement;
          bodyClone
            .querySelectorAll('script, style, noscript, template, [data-clipper-ui]')
            .forEach((el) => el.remove());
          const content = bodyClone.innerHTML;
          result = {
            content,
            title: doc.title ?? '',
            author:
              doc.querySelector('meta[name="author"]')?.getAttribute('content') ?? '',
            published: '',
            description:
              doc.querySelector('meta[name="description"]')?.getAttribute('content') ??
              '',
            site: safeDomain(url),
            domain: safeDomain(url),
            wordCount: countWords(content),
          };
        } else {
          result = runDefuddle(
            doc,
            url,
            siteRule
              ? {
                  contentSelector: siteRule.contentSelector,
                  removeSelectors: siteRule.removeSelectors,
                }
              : undefined,
          );
        }
        // CONV-07 detection — fallbackTriggered surfaced in payload; UI toast is plan 09's job
        const fallbackTriggered = result.wordCount < 200 && mode === 'auto';

        // Phase 3 — template resolution. The SW auto-picks the template id
        // (D-09 chain in autoPickTemplate) and threads it through the
        // envelope.
        //
        // Phase 07.1 plan-03 — this line used to read
        //   const templateId = processed.data.templateId ?? 'builtin:article'
        // which turned a sender-contract violation into a SILENT Article
        // clip. Every app-page conversation clipped on 2026-08-26 came out
        // that way. Since plan-03 every dispatch site resolves an id via
        // resolveTemplateForDispatch(), so an absent field is now a BUG in
        // the sender and is reported as one: console.error naming the
        // contract plus a `templateIdMissing` flag on the response envelope.
        // We still fall back to Article rather than throwing — a clip must
        // never be lost to a logging improvement (07.1 success criterion 4).
        const { templateId, templateIdMissing } = receiveDispatchedTemplateId(
          processed.data.templateId,
          url,
        );
        // Prefer the pre-resolved Template object the SW forwarded
        // (chrome.storage is unreliable here — see comment above and
        // ~line 160). For builtin:* ids the SW does NOT pre-resolve;
        // loadTemplateById uses static imports so storage isn't touched.
        // The processed.data.template type is structural (passthrough)
        // because messages/types.ts can't import the strict TemplateSchema
        // without a circular import — the SW has already validated user
        // templates via TemplateRecordSchema.safeParse on storage read,
        // so the cast is a runtime invariant.
        const template = (processed.data.template ??
          (await loadTemplateById(templateId))) as Template;

        // imgMode resolution (Phase 3 D-11 + D-25 carry-forward —
        // REVERSED 2026-05-24 quick-260524-wxv):
        //   message.imageMode > template.imageMode > 'reference'
        // User's explicit popup choice wins over template default; templates
        // still provide the default when the user hasn't picked. Selection
        // mode forced earlier in this branch (line ~168) — auto/full-page
        // honours user intent first, then template recommendation.
        imgMode = resolveImgMode(msgImageMode, template.imageMode);

        // D-44 (plan 07-03) — AI-chat turn shaping, BEFORE Turndown.
        //
        // Defuddle's ConversationExtractor emits speaker markers as flat
        // `<p><strong>You</strong></p>` paragraphs separated by `<hr>`.
        // `shapeAiChatTurns` rewrites those into `<h2>` elements so the
        // Markdown gets a `## User` / `## Assistant` (or model name) heading
        // per turn — outline folding + per-turn deep links.
        //
        // Keyed on the RESOLVED template id rather than on the site rule so it
        // covers both dispatch paths: the chatgpt/claude/gemini site rules
        // (which bind `template: 'builtin:ai-chat'`) AND the template's own
        // URL/`schema:@Conversation` triggers when no site rule matched.
        //
        // Mutating `result.content` here — not just the Turndown input — is
        // deliberate: the image pre-pass below reads the same string, so both
        // consumers must see identical markup.
        //
        // Non-AI-chat clips never reach this branch, and the transform is a
        // no-op on markup that is not conversation-shaped, so a mis-resolved
        // template cannot corrupt an article clip.
        if (template.id === AI_CHAT_TEMPLATE_ID) {
          result.content = shapeAiChatTurns(result.content);
        }

        // Image pre-pass: walk Defuddle's cleaned DOM, build the imageMap,
        // optionally fetch bytes for base64 mode.
        // W-03 / 02-REVIEW.md — pass `url` so the inner DOMParser run can
        // inject `<base>` and resolve relative `<img src>` URLs against
        // the original page origin (Defuddle does NOT absolutize URLs in
        // the cleaned content string it returns).
        //
        const { imageMap, stats, attachmentsRel } = await runImagePrePass(
          result.content,
          imgMode,
          result.title,
          url,
        );

        // Build Turndown with the populated imageMap. PROCESS_HTML is
        // destination-agnostic and produces relative-path Markdown by
        // default (skip/reference/base64 image modes only).
        const td = buildTurndown({
          imgMode,
          imageMap,
          attachmentsRel,
        });
        const turndownOutput = td.turndown(result.content);

        // Phase 3 — template interpolation (RESEARCH Open Question 4 RESOLVED:
        // {{content}} resolves to Turndown output, not raw HTML).
        //
        // The interpolator runs HERE in offscreen (Open Question 3 RESOLVED)
        // because Defuddle metadata + Turndown markdown + image map are all
        // local — re-serializing back to the SW would cost a round-trip.
        //
        // CRITICAL — Phase 2 D-21 invariant: offscreen returns BODY +
        // yamlDoc SEPARATELY. The popup is the canonical YAML-assembly tier
        // and prepends `${yamlDraft}\n\n${markdown}` at SAVE time. Returning
        // pre-wrapped YAML here would cause the popup to double-wrap on save.
        // Wikilink rewrite (Phase 2 D-27) also stays popup-side — it only
        // applies to image links inside the body, which already live inside
        // {{content}} after this interpolation pass.
        const ctx = buildInterpolatorCtx({
          title: result.title,
          url,
          author: result.author ?? '',
          published: result.published ?? '',
          description: result.description ?? '',
          site: result.site || safeDomain(url),
          content: turndownOutput,
          selection: '',
          tags: 'clippings',
          wordCount: result.wordCount ?? 0,
        });
        // Body is template.noteContentFormat with placeholders resolved.
        const interpolatedBody = interpolate(template.noteContentFormat, ctx);
        // yamlDoc is the template.properties array materialized against ctx,
        // with type coercion (multitext → string[], number → number, …).
        const yamlDoc = buildPropertiesFromTemplate(template, ctx);
        // noteName drives the on-disk filename downstream (popup applies
        // sanitizeFilename when it builds the SAVE_TO_VAULT envelope).
        const noteName = interpolate(template.noteNameFormat, ctx);

        sendResponse({
          ok: true,
          markdown: interpolatedBody,        // BODY only — popup assembles YAML at save
          title: result.title,
          wordCount: result.wordCount,
          fallbackTriggered,
          metadata: {
            author: result.author,
            published: result.published,
            description: result.description,
            domain: result.domain || safeDomain(url),
          },
          imageStats: stats,
          imageMap,
          // Phase 3 additions — popup seeds yamlDraft via
          // serializeYaml(yamlDoc); save-time assembly stays popup-side.
          yamlDoc,
          noteName,
          templateId: template.id,
          // Phase 07.1 plan-03 — machine-readable contract-violation flag.
          // Present (and true) ONLY when the sender omitted templateId. A
          // consumer that wants to surface "this note may be mis-templated"
          // reads this rather than parsing console output.
          ...(templateIdMissing ? { templateIdMissing: true } : {}),
        });
        return;
      }

      // SAVE_TO_VAULT: write the assembled markdown + cached image blobs
      // to the user's picked vault folder. Permission gate enforced inside
      // saveToVault() with canRequest:false; on 'needs-reprompt' the envelope
      // forwards back unchanged so the popup can re-trigger showDirectoryPicker.
      const save = SaveToVaultSchema.safeParse(msg);
      if (save.success) {
        const vault = await getActiveVault();
        if (!vault) {
          sendResponse({
            ok: false,
            error: { message: 'No vault configured', code: 'NEEDS_REPROMPT' },
          });
          return;
        }

        // Free edition: co-located image-on-disk writes were removed, so
        // there are never image blobs/filenames to thread through. The
        // skip/reference/base64 modes embed image data inline in the
        // markdown (or leave reference URLs), so saveToVault receives empty
        // maps and the overwriteExact/empty-images contract applies (no
        // orphan cleanup when images is empty).
        const result = await saveToVault({
          vaultHandle: vault.handle,
          rawTitle: save.data.title,
          markdown: save.data.markdown,
          imageBlobs: new Map<string, Blob>(),
          imageFilenames: new Map<string, string>(),
          // Phase 3 plan-05: Edit-tab Re-save threads the bare leaf
          // filename through so saveToVault skips uniquify + orphan
          // cleanup. Phase 1/2 callers omit this field (Zod default).
          overwriteExact: save.data.overwriteExact,
        });

        sendResponse(result);
        return;
      }

      // COPY_TO_CLIPBOARD: keyboard-shortcut path uses execCommand
      // (Pitfall 2: navigator.clipboard.writeText is rejected in offscreen)
      const copy = CopyToClipboardSchema.safeParse(msg);
      if (copy.success) {
        const textarea = document.createElement('textarea');
        textarea.value = copy.data.text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        const ok = document.execCommand('copy');
        textarea.remove();
        sendResponse(ok ? { ok: true } : { ok: false, error: { message: 'execCommand copy failed' } });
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
  return true; // keep channel open for async sendResponse
});

/**
 * Walk the cleaned HTML for `<img>` elements, resolve canonical src, apply
 * the tracker filter, enforce the 100-image cap, and (for base64 mode)
 * fetch the bytes under a 4-concurrency limiter.
 *
 * Free edition: co-located image-on-disk mode was removed, so no blob
 * cache is populated — base64 mode embeds the data URL inline in the
 * returned imageMap; reference/skip modes leave reference URLs.
 */
async function runImagePrePass(
  cleanedHtml: string,
  imgMode: ImageMode,
  rawTitle: string,
  pageUrl: string,
  outerSignal?: AbortSignal,
): Promise<{
  imageMap: Record<string, ImageMapEntry>;
  stats: ImageStats;
  attachmentsRel: string;
}> {
  const imageMap: Record<string, ImageMapEntry> = {};
  const stats: ImageStats = { fetched: 0, failed: 0, capped: 0, filtered: 0 };

  // attachmentsRel mirrors the saveToVault layout (D-13 hardcoded
  // `attachments/<safe-title>`). It is returned in the PROCESS_HTML
  // response so the vault save path can reuse the same layout convention;
  // sanitize the raw title here (matches saveToVault's T-FSA-01 mitigation).
  const safeTitle = sanitizeFilename(rawTitle);
  const attachmentsRel = `attachments/${safeTitle}`;

  // Skip and reference modes never need bytes — return an empty imageMap.
  // The Turndown image rule's `mode === 'reference'` branch emits
  // `![alt](src)` from the raw resolved src; `mode === 'skip'` drops the
  // image. No fetch, no SSRF surface, no concurrency limiter spin-up.
  // (The drain above already cleared any stragglers from a previous
  // co-located run, so `skip`/`reference` modes correctly leave the cache
  // empty.)
  if (imgMode === 'skip' || imgMode === 'reference') {
    return { imageMap, stats, attachmentsRel };
  }

  // base64: walk imgs, build the candidate URL list.
  //
  // W-03 / 02-REVIEW.md — inject `<base href="${pageUrl}">` into the
  // re-parsed document so relative URLs have a base for resolution. The
  // OUTER PROCESS_HTML parse already injects `<base>` (lines 124-127),
  // and we mirror the same treatment here for symmetry, but
  // resolveCanonicalSrc reads `getAttribute('src')` (the literal string)
  // rather than the IDL `.src` property, so we ALSO absolutize each
  // resolved candidate against pageUrl below before fetch. Defuddle
  // 0.18.1 does NOT absolutize URLs in the content string it returns.
  const doc = new DOMParser().parseFromString(cleanedHtml, 'text/html');
  const baseEl = doc.createElement('base');
  baseEl.href = pageUrl;
  doc.head.prepend(baseEl);
  const imgs = Array.from(doc.querySelectorAll('img'));

  // Resolve canonical src + apply tracker filter; cap at IMAGE_CAP=100 (D-28).
  //
  // W-03 / 02-REVIEW.md — absolutize the resolved src against pageUrl so
  // a relative `/photo.jpg` becomes `https://origin/photo.jpg` BEFORE
  // tracker filter / cap / fetch. resolveCanonicalSrc returns the
  // attribute literal (which may be relative); resolveAgainstBase below
  // is a no-op for absolute URLs and only kicks in for relative ones.
  const candidates: { url: string; index: number }[] = [];
  for (const img of imgs) {
    const literalSrc = resolveCanonicalSrc(img as HTMLElement);
    if (!literalSrc) continue;
    const src = resolveAgainstBase(literalSrc, pageUrl);
    if (!src) continue; // un-resolvable (malformed both relative and base)
    if (isTrackingPixel(src)) {
      stats.filtered++;
      continue; // silent drop per D-28
    }
    if (candidates.length >= IMAGE_CAP) {
      // Surplus: surface as imageMap[url].error='cap' so the rule falls back
      // to the reference URL (D-30 fall-back semantics generalized for D-28).
      imageMap[src] = { error: 'cap' };
      stats.capped++;
      continue;
    }
    candidates.push({ url: src, index: candidates.length });
  }

  // D-29 per-image uniquification: dedup filenames in source order against
  // an in-memory Set BEFORE handing off to saveToVault. saveToVault writes
  // filenames as-is; the markdown body references these same filenames via
  // the imageMap, so a write-time rename would break the link.
  const usedFilenames = new Set<string>();
  function uniquifyInBatch(stem: string, ext: string): string {
    let candidate = `${stem}${ext}`;
    if (!usedFilenames.has(candidate)) {
      usedFilenames.add(candidate);
      return candidate;
    }
    for (let i = 1; i < 1000; i++) {
      candidate = `${stem}-${i}${ext}`;
      if (!usedFilenames.has(candidate)) {
        usedFilenames.add(candidate);
        return candidate;
      }
    }
    // Pathological fallback (mirrors uniquifyName in vault/paths.ts).
    candidate = `${stem}-${Date.now()}${ext}`;
    usedFilenames.add(candidate);
    return candidate;
  }

  // Phase 4 plan-11 (gap closure Test 2 BLOCKER): overall pre-pass cap.
  // Even if every per-image 15s timer fires, the cumulative serialization
  // across the 4-concurrent limiter could in pathological cases drag far
  // beyond a reasonable PROCESS_HTML budget. Cap the whole pre-pass at 60s.
  const prePassController = new AbortController();
  const prePassTimer = setTimeout(() => prePassController.abort(), 60_000);

  // Manual signal composition — Chrome 116+ floor compatible. Inner
  // controller forwards aborts from BOTH the outer caller signal (if any)
  // AND the pre-pass timeout controller. The shorter `AbortSignal[.]any`
  // helper requires Chrome 124+ and is FORBIDDEN here per CLAUDE.md.
  const composedController = new AbortController();
  const onOuterAbort = (): void => {
    const reason = outerSignal?.reason;
    if (reason instanceof Error) composedController.abort(reason);
    else composedController.abort(new DOMException('Aborted', 'AbortError'));
  };
  const onPrePassAbort = (): void =>
    composedController.abort(new DOMException('Pre-pass timeout', 'TimeoutError'));
  outerSignal?.addEventListener('abort', onOuterAbort, { once: true });
  prePassController.signal.addEventListener('abort', onPrePassAbort, { once: true });
  const composedSignal = composedController.signal;

  // Fetch under the IMG-03 concurrency limiter (max 4 simultaneous).
  const limiter = createLimiter(CONCURRENCY);
  try {
    await Promise.all(
      candidates.map(({ url, index }) =>
        limiter(async () => {
          try {
            const fetched = await fetchImage(url, { signal: composedSignal });
            // Derive a unique filename per D-29 (offscreen-owned dedup).
            const candidateName = imageFilenameFor(url, fetched.ext, index);
            // imageFilenameFor returns "<stem><ext>"; split for dedup so the
            // suffix lands between stem and ext, not after the extension.
            const dotIdx = candidateName.lastIndexOf('.');
            const stem = dotIdx > 0 ? candidateName.slice(0, dotIdx) : candidateName;
            const ext = dotIdx > 0 ? candidateName.slice(dotIdx) : '';
            // (co-located image-on-disk mode removed in the free edition;
            // uniquifyInBatch is retained for the dedup helper's contract.)
            void uniquifyInBatch(stem, ext);

            if (imgMode === 'base64') {
              // D-30: 200KB per-image cap on the data URL string. Falls back
              // to reference URL on overflow (the Turndown rule maps
              // entry.error='oversize' to `![alt](src)`).
              // Pass fetched.mime explicitly: opaque-response blobs have
              // blob.type === '' (no-cors policy), so FileReader would
              // otherwise emit data:application/octet-stream which Obsidian
              // + most viewers will not render. fetched.mime is the
              // fetcher-resolved value (blob.type || mimeFromUrl(url) ||
              // 'application/octet-stream') from fetcher.ts:276.
              const dataUrl = await blobToDataUrl(fetched.blob, fetched.mime);
              if (dataUrl.length > BASE64_CAP) {
                imageMap[url] = { error: 'oversize' };
                stats.failed++;
              } else {
                imageMap[url] = { base64: dataUrl };
                stats.fetched++;
              }
            }
          } catch {
            // SSRF rejection, network failure, or oversize from fetcher's
            // 10MB cap (base64 mode, via the fetchImage primitive). Map to
            // D-30 'fetch' error so the rule falls back to the reference URL.
            imageMap[url] = { error: 'fetch' };
            stats.failed++;
          }
        }),
      ),
    );
  } finally {
    // Phase 4 plan-11 — clean up the 60s pre-pass timer + the manual-
    // composition listeners regardless of how Promise.all settled. T-4-
    // TIMEOUT-LEAK in the threat register: paired addEventListener /
    // removeEventListener keeps listener count bounded across the SW
    // idle-suspension contract from plan 04-10. clearTimeout makes the
    // fast happy path (every image resolves quickly) leave no live timer
    // behind.
    clearTimeout(prePassTimer);
    outerSignal?.removeEventListener('abort', onOuterAbort);
    prePassController.signal.removeEventListener('abort', onPrePassAbort);
  }

  return { imageMap, stats, attachmentsRel };
}

function countWords(html: string): number {
  // Lightweight count for selection mode (Defuddle wasn't run)
  const text = html.replace(/<[^>]*>/g, ' ');
  const words = text.match(/\S+/g);
  return words ? words.length : 0;
}

function safeDomain(url: string): string {
  try { return new URL(url).hostname; } catch { return ''; }
}

/**
 * Phase 3 — resolve a template id to its fully-formed Template object.
 *
 * Order: built-ins first (cheap, no IDB hit), then user templates from
 * chrome.storage.local. Unknown id → universal Article fallback (graceful;
 * never throws). Same loadUserTemplates contract as the background SW so
 * built-ins and user templates rank identically wherever the id resolves.
 */
async function loadTemplateById(id: string): Promise<Template> {
  if (id === 'builtin:article') return articleTemplate;
  if (id === 'builtin:ai-chat') return aiChatTemplate;
  if (id === 'builtin:arxiv') return arxivTemplate;
  const userMap = await loadUserTemplates();
  return userMap[id] ?? articleTemplate;
}
