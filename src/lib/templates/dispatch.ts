// src/lib/templates/dispatch.ts
//
// Phase 07.1 plan-03 Task 1 — the PROCESS_HTML `templateId` contract, in one
// place, for both ends of the wire.
//
// THE BUG THIS EXISTS TO KILL (.planning/debug/aichat-app-page-clip-broken.md,
// symptom 1 + live suspect S1): four call sites dispatched PROCESS_HTML and
// only ONE of them ever set `templateId` — and even that one set it
// conditionally. Offscreen closed the gap with
//     const templateId = processed.data.templateId ?? 'builtin:article'
// so every absent field became a SILENT Article clip. On a chatgpt.com/c/
// conversation that means Article frontmatter, `tags: [clippings]`, and zero
// `## ` turn headings, while the popup had shown "AI chat" a moment earlier.
//
// TWO HALVES:
//   resolveTemplateForDispatch()  — SENDER side. Every dispatch site calls
//     this, so the D-09 auto-pick chain runs exactly once per clip and the
//     envelope ALWAYS carries an id.
//   receiveDispatchedTemplateId() — RECEIVER side. Absence is now a logged
//     contract violation with a machine-readable envelope flag, not a
//     default (07.1 success criterion 4).
//
// WHY THE SENDER RESOLVES USER TEMPLATES TO A FULL OBJECT:
//   The offscreen document's chrome.storage access is unreliable (see the
//   comment at entrypoints/offscreen/main.ts ~160). The SW has reliable
//   storage, so it pre-resolves user templates and forwards the whole
//   Template. `builtin:*` ids need no pre-resolution — offscreen static-
//   imports those three, so forwarding the bare id is both cheaper and
//   immune to a storage failure.

import type { Template } from './schema';
import { autoPickTemplate } from './autoPick';
import { loadUserTemplates } from './storage';
import { articleTemplate } from './builtin/article';

export interface DispatchTemplate {
  /** ALWAYS present. Never undefined, never empty. */
  templateId: string;
  /**
   * Pre-resolved Template object for user-authored ids only. Undefined for
   * `builtin:*` (offscreen static-imports those) and for a user id whose
   * record could not be read — offscreen degrades to Article in that case,
   * which is the pre-existing contract.
   */
  template?: Template;
}

/**
 * Resolve the template for one PROCESS_HTML dispatch.
 *
 * @param url The URL of the page being clipped — the auto-pick input. Use the
 *   CAPTURE envelope's url, not the tab's, so a mid-clip navigation cannot
 *   pick a template for a different page than the one we serialized.
 * @param explicitTemplateId An id the caller already resolved (the popup's
 *   manual override / applied auto-pick). When present it WINS — a user's
 *   explicit choice is never overwritten by a re-run of the auto-pick chain.
 * @param schemaOrgTypes ld+json types when the caller has them. SW-initiated
 *   paths (context menu, keyboard, batch) do not, and the D-09 chain degrades
 *   to URL-trigger matching, which is what those paths did implicitly before.
 */
export async function resolveTemplateForDispatch(
  url: string,
  explicitTemplateId?: string,
  schemaOrgTypes: string[] = [],
): Promise<DispatchTemplate> {
  let templateId = explicitTemplateId;

  if (!templateId) {
    try {
      templateId = await autoPickTemplate(url, schemaOrgTypes);
    } catch {
      // Storage corruption / parse failure. Article is the universal
      // fallback and is what offscreen would have picked anyway — the
      // difference is that the id is now EXPLICIT on the wire, so
      // receiveDispatchedTemplateId() does not have to log a violation
      // for a case the sender handled correctly.
      templateId = articleTemplate.id;
    }
  }

  // Defensive: autoPickTemplate is typed to return a string, but this
  // function's whole contract is "never dispatch without an id", so the
  // invariant is asserted rather than assumed.
  if (!templateId) templateId = articleTemplate.id;

  let template: Template | undefined;
  if (!templateId.startsWith('builtin:')) {
    try {
      const userMap = await loadUserTemplates();
      template = userMap[templateId];
    } catch {
      // Leave undefined — offscreen's loadTemplateById falls back to
      // Article for an id it cannot resolve.
    }
  }

  return template ? { templateId, template } : { templateId };
}

/**
 * Message prefix logged when PROCESS_HTML arrives with no templateId.
 * Exported so a test can assert on the exact contract text rather than a
 * loose regex.
 */
export const MISSING_TEMPLATE_ID_MESSAGE =
  '[clipper] PROCESS_HTML arrived without a templateId. Every sender ' +
  '(popup CLIP_REQUEST, context menu, keyboard shortcut, batch, guided ' +
  'finalize) MUST resolve one via resolveTemplateForDispatch() before ' +
  'dispatching. Falling back to builtin:article so the clip is not lost — ' +
  'but the produced note WILL be mis-templated.';

export interface ReceivedTemplateId {
  templateId: string;
  /**
   * True when the sender violated the contract. Surfaced on the PROCESS_HTML
   * response envelope so the failure is machine-readable, not just a console
   * line a user would never see.
   */
  templateIdMissing: boolean;
}

/**
 * Receiver-side guard for the templateId contract.
 *
 * Deliberately does NOT throw: a clip must never be lost to a logging
 * improvement. It returns Article — the same output the old silent `??`
 * produced — but makes the violation visible in the console AND on the wire.
 */
export function receiveDispatchedTemplateId(
  templateId: string | undefined,
  url: string,
): ReceivedTemplateId {
  if (typeof templateId === 'string' && templateId.length > 0) {
    return { templateId, templateIdMissing: false };
  }
  console.error(MISSING_TEMPLATE_ID_MESSAGE, { url });
  return { templateId: articleTemplate.id, templateIdMissing: true };
}
