// src/lib/vault/pendingRescue.ts
//
// quick-260906-gej — one degraded clip, held so the popup can finish it.
//
// ─── WHY ──────────────────────────────────────────────────────────────────
// `vault-regrant-false-aichat` established that a lapsed FSA grant must not
// destroy a clip: the service worker writes the assembled markdown to
// Downloads instead. Confirmed live on 2026-09-06. What that fix does NOT do
// is put the note where the user asked for it — the vault is still empty.
//
// The stated recovery ("open Clipper, click the vault button, then Try again")
// was written from a code-reading assumption and live UAT falsified it on
// 2026-09-06: the popup's vault button is not a re-grant button. It grants,
// then runs a WHOLE NEW pipeline on the current tab, then saves. On a guided
// AI-chat page that second clip degrades again — the owner got a failure toast
// and a second downloaded file.
//
// So the recovery moved. At the degrade site the service worker is holding the
// fully assembled markdown; it has just handed that exact string to
// `downloadMarkdown`. Stashing a copy here lets the popup write it inside a
// real user gesture with NO page, NO accumulator, NO second pipeline run —
// and therefore no possibility of a duplicate download.
//
// ─── WHY storage.session ──────────────────────────────────────────────────
// Precedent: entrypoints/background/index.ts:186-190 (the checkout-tab id).
// It survives service-worker suspension, needs no manifest permission beyond
// the `storage` we already hold, and is readable from the popup (session
// storage's default TRUSTED_CONTEXTS access level covers extension pages; it
// excludes content scripts, which is exactly right — no page needs this).
//
// Session scope is a decision, not a default. The rescue is meant to be
// immediate: the user sees the banner, opens Clipper, presses one button. An
// offer that survived a browser restart would be worse than none — the user
// would have long since dealt with the Downloads copy by hand, and the button
// would write a duplicate into the vault days later.
//
// ─── WHY ONE ─────────────────────────────────────────────────────────────
// The key holds exactly ONE pending rescue: the most recent. A second degrade
// overwrites the first. Two degraded clips in a single browser session is
// already an unusual state, and a queue would mean a list UI, an ordering
// question and a partial-success story — none of which anybody asked for.
//
// ─── WHY IT NEVER THROWS ─────────────────────────────────────────────────
// Every function here swallows its own failures. By the time the stash is
// written the clip is ALREADY safe in Downloads; the rescue offer is a bonus
// on top of that. A quota rejection on a very long conversation must cost the
// user the button, not the clip. There is deliberately no size cap in the
// writer — any threshold would be a number we invented, and the quota error is
// the real signal.

/**
 * The `chrome.storage.session` key. Literal, colon-namespaced, matching the
 * house convention (`clipper:imageMode`, `clipper:checkout:tabId`,
 * `clipper:edit-handoff:<uuid>`).
 */
export const PENDING_VAULT_RESCUE_KEY = 'clipper:vault:pendingRescue';

export interface PendingVaultRescue {
  /** The fully assembled markdown — frontmatter included — as downloaded. */
  readonly markdown: string;
  /** Shown in the popup so the user knows WHICH clip the button means. */
  readonly title: string;
}

// There is deliberately no timestamp. Nothing reads one: session scope already
// bounds staleness to the browser session, which is the only staleness rule
// this feature has. Storing a field no consumer looks at costs bytes in a
// bundle sitting a few KB under a hard cap, and invites a future reader to
// believe an expiry policy exists.

/**
 * Hand-rolled rather than a Zod schema, and that is a deliberate exception to
 * the `EditHandoffBufferSchema` precedent next door. The defensive POSTURE is
 * identical — validate on the way in and on the way out, degrade a corrupt
 * entry to "no offer" instead of crashing the popup on mount — but a schema
 * object would be constructed in BOTH the background and the popup chunks, and
 * this fix landed with the bundle 4,880 bytes under a hard 4MB cap. Two
 * `typeof` checks buy the same guarantee for a fraction of the bytes.
 *
 * A non-empty `markdown` is part of the contract: offering to write nothing to
 * the vault is a worse outcome than offering nothing at all.
 */
function isPendingVaultRescue(value: unknown): value is PendingVaultRescue {
  const v = value as PendingVaultRescue | null | undefined;
  return (
    !!v &&
    typeof v.markdown === 'string' &&
    v.markdown.length > 0 &&
    typeof v.title === 'string'
  );
}

/**
 * Persist the one pending rescue. Returns whether it landed.
 *
 * NEVER throws, NEVER rejects. The caller is the degrade path in
 * `runClipPipeline`, which has already written the file to Downloads — a
 * failure here must be invisible to it beyond the returned `false`.
 */
export async function stashPendingVaultRescue(
  rescue: PendingVaultRescue,
): Promise<boolean> {
  try {
    if (!isPendingVaultRescue(rescue)) return false;
    const { markdown, title } = rescue;
    await chrome.storage.session.set({
      [PENDING_VAULT_RESCUE_KEY]: { markdown, title },
    });
    return true;
  } catch {
    // Quota, a missing storage area, an SW torn down mid-write. The clip is
    // already in Downloads; the user simply does not get the button.
    return false;
  }
}

/** The pending rescue, or null for absent / corrupt / unreadable. */
export async function readPendingVaultRescue(): Promise<PendingVaultRescue | null> {
  try {
    const got = await chrome.storage.session.get(PENDING_VAULT_RESCUE_KEY);
    const found = got?.[PENDING_VAULT_RESCUE_KEY];
    return isPendingVaultRescue(found) ? found : null;
  } catch {
    return null;
  }
}

/**
 * Drop the offer. Called ONLY after the vault write is acknowledged — a failed
 * rescue keeps the key, because the user should be able to try again once
 * whatever blocked the write is fixed.
 */
export async function clearPendingVaultRescue(): Promise<void> {
  try {
    await chrome.storage.session.remove(PENDING_VAULT_RESCUE_KEY);
  } catch {
    /* nothing to recover: the worst case is a stale offer that fails once */
  }
}
