// src/lib/edit-handoff/handoff.ts
//
// quick-260519-p8a Task 2 — edit-handoff session util.
//
// The popup's "Open in full tab" button hands the CURRENT Re-save buffer to
// the new full-tab edit page (entrypoints/edit/) through a ONE-TIME
// chrome.storage.session key:
//   - writeHandoff(buf)  → validate, write under `clipper:edit-handoff:<uuid>`,
//                           return the uuid. Awaited by the caller BEFORE
//                           chrome.tabs.create so the edit page can read it.
//   - readAndConsumeHandoff(id) → read the key, DELETE it unconditionally
//                           (one-time — a page refresh then shows the empty
//                           state, not a stale re-render), then return the
//                           parsed buffer or null WITHOUT throwing.
//
// chrome.storage.session is covered by the existing 'storage' manifest
// permission. Defensive Zod posture: `.strict()` + `safeParse` so a
// corrupt/tampered entry degrades to null instead of crashing the edit page.

import { z } from 'zod';
import { ImageModeEnum } from '@/lib/messages/types';

// `Destination` literal union mirrored from src/lib/destinations/lastUsed.ts
// (download | copy | vault | obsidian). Free edition: the Gist destination
// is Pro and is absent here. Modeled as the exact literal union — NOT
// loosened to z.string() — so an invalid stored destination is rejected by
// safeParse.
const DestinationEnum = z.enum([
  'download',
  'copy',
  'vault',
  'obsidian',
]);

/**
 * The MINIMAL subset SharedEditorCore needs to reconstruct the Re-save
 * surface on the edit page — derived strictly from the store slices the
 * editor reads (Task 1 interface list). The heavy `markdown` / `tokenCount`
 * are intentionally excluded: the edit page recomputes tokens via the store
 * hydrate (setResult) in Task 3.
 *
 * `mdDraft` is `z.string()` (NON-nullable): the handoff button is gated on
 * `editTabActive` (post-clip ⇒ the store's mdDraft is guaranteed populated)
 * and the popup coerces with `?? ''` at serialize time, so the schema always
 * receives a string and SharedEditorCore's `setMdDraft(buf.mdDraft)`
 * type-checks without a null guard.
 *
 * `.strict()` rejects unknown keys (prototype-pollution / drift hardening).
 */
export const EditHandoffBufferSchema = z
  .object({
    mdDraft: z.string(),
    yamlDraft: z.string(),
    includeFrontmatter: z.boolean(),
    imageMode: ImageModeEnum,
    lastDestination: DestinationEnum.nullable(),
    originalSavedFilename: z.string().nullable(),
    vault: z
      .object({
        configured: z.boolean(),
        name: z.string().optional(),
      })
      .strict(),
    title: z.string(),
  })
  .strict();

export type EditHandoffBuffer = z.infer<typeof EditHandoffBufferSchema>;

const KEY_PREFIX = 'clipper:edit-handoff:';

/**
 * Serialize + persist the buffer under a fresh UUID in
 * chrome.storage.session. Returns the UUID. The caller MUST `await` this
 * before chrome.tabs.create so the edit page can read the key.
 */
export async function writeHandoff(buf: EditHandoffBuffer): Promise<string> {
  // Validate before persisting so a malformed buffer fails fast at the
  // write site (the popup), not silently on the read side.
  const parsed = EditHandoffBufferSchema.parse(buf);
  const id = crypto.randomUUID();
  await chrome.storage.session.set({ [KEY_PREFIX + id]: parsed });
  return id;
}

/**
 * One-time read: fetch the key, DELETE it unconditionally (so a refresh of
 * the edit page renders the empty state rather than a stale buffer), then
 * return the parsed buffer or null. Never throws — corrupt/missing values
 * degrade to null (safeParse posture).
 */
export async function readAndConsumeHandoff(
  id: string,
): Promise<EditHandoffBuffer | null> {
  const k = KEY_PREFIX + id;
  const got = await chrome.storage.session.get(k);
  // Remove unconditionally — one-time semantics regardless of validity.
  await chrome.storage.session.remove(k);
  const parsed = EditHandoffBufferSchema.safeParse(got[k]);
  return parsed.success ? parsed.data : null;
}
