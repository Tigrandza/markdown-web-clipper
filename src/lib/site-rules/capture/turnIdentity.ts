// src/lib/site-rules/capture/turnIdentity.ts
//
// Phase 07.1 — CONTENT-HASH turn identity for AI-chat capture.
//
// WHY THIS EXISTS (measured, not inferred — see
// `.planning/debug/aichat-app-page-clip-broken.md`, session 3):
//   On chatgpt.com's APP page the `data-testid` turn numbering is
//   WINDOW-RELATIVE, not conversation-relative. The tail of a 24-turn thread
//   renders as `conversation-turn-6..10` where the share page numbers the same
//   turns 20..24, and after a real (trusted) scroll the mounted set goes
//   NON-MONOTONIC — 8, 9, 10, 16, 17, 18, 19, 20. Keying an accumulator on that
//   attribute therefore mis-identifies turns across loads: two different turns
//   can carry the same id, and the same turn can carry two different ids.
//
//   The ROADMAP hard constraint that follows is: on app pages a turn's identity
//   MUST be a hash of its content, never its testid or its window index.
//
// WHAT IS AND IS NOT IN THE HASH:
//   IN  — the turn's role marker ('user' / 'assistant' / '') and the
//         whitespace-normalized `textContent`, plus that text's length.
//   OUT — every attribute. They are volatile: testids renumber per window,
//         React adds and removes hashed utility classes on re-render, and
//         `aria-*` state flips as the user interacts. Hashing them would fork
//         one turn into several entries on a page that merely re-rendered.
//
// NO REACT INTERNALS (D-07.1-4): identity is derived from public DOM only —
// no `__reactFiber$` walking, no minified hook offsets. That route was probed
// live and rejected on fragility, not possibility.
//
// SYNCHRONOUS BY CONSTRUCTION: this runs once per mounted turn per
// MutationObserver batch, so it cannot be async. Web Crypto's digest API is
// Promise-based and is therefore unusable here; a non-cryptographic string hash
// is the right tool — we need collision resistance against ACCIDENTAL
// collisions between two turns of a conversation, not against an adversary who
// controls both inputs. (A page that wants to confuse its own clip can simply
// render two identical turns; the accumulator's neighbor-context
// disambiguation, not the hash, is what keeps those apart.)
//
// COLLISION MARGIN (T-07.1-03): two independent 32-bit hashes (FNV-1a and
// djb2) over the same input are concatenated, and the normalized length is
// carried in the key as a third, non-hashed discriminator. Two turns collide
// only if they agree on role, on exact character count, AND on both hashes.
//
// MV3 CSP: string and DOM reads only — no dynamic code evaluation of any kind.

/**
 * How a site tells a user turn from an assistant turn.
 *
 * Selectors, not a callback, so a capture config stays a plain serializable
 * object (`scripts/ai-chat-canary.ts` ships configs into a live page).
 */
export interface TurnRoleSelectors {
  readonly user?: string;
  readonly assistant?: string;
}

export interface TurnKeyOptions {
  /** Explicit role, when the caller already knows it. Wins over selectors. */
  readonly role?: string;
  /** Site config's role selectors, used when no explicit role is given. */
  readonly roleSelectors?: TurnRoleSelectors;
}

/**
 * Marks a turn that capture re-inserted into the live DOM.
 *
 * Shared by the D-45 sweep (`scrollCapture.ts`) and the persistent accumulator
 * (`accumulator.ts`) so the two agree on what counts as a recovered node — the
 * accumulator SKIPS these when scanning (they are its own output, not page
 * content) and reuses them when re-inserting so a second `reinsert()` is a
 * no-op instead of a doubling.
 */
export const RECOVERED_TURN_ATTR = 'data-clipper-recovered-turn';

/**
 * Collapse every run of whitespace to a single space and trim.
 *
 * This is the whole defence against re-render churn: React re-flowing a turn's
 * markup changes where the newlines land, not what the turn says.
 */
export function normalizeTurnText(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim();
}

/** FNV-1a, 32-bit, two bytes per code unit so non-ASCII text still mixes. */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    hash ^= code & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (code >>> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** djb2, 32-bit — a second, independent mixing function (see COLLISION MARGIN). */
function djb2(input: string): number {
  let hash = 5381;
  for (let i = 0; i < input.length; i += 1) {
    hash = (Math.imul(hash, 33) + input.charCodeAt(i)) | 0;
  }
  return hash >>> 0;
}

/**
 * Deterministic, synchronous, non-cryptographic digest of a string.
 * Exported for tests and for callers that need to hash something other than a
 * turn element.
 */
export function hashTurnString(input: string): string {
  return `${fnv1a(input).toString(36)}${djb2(input).toString(36)}`;
}

function safeMatches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false; // a malformed selector must never break identity resolution
  }
}

function safeClosest(el: Element, selector: string): boolean {
  try {
    return el.closest(selector) !== null;
  } catch {
    return false;
  }
}

function safeContains(el: Element, selector: string): boolean {
  try {
    return el.querySelector(selector) !== null;
  } catch {
    return false;
  }
}

/**
 * Which side of the conversation this element belongs to.
 *
 * Three widening probes, cheapest first: the element itself, its ancestors,
 * then its subtree. The subtree probe is last because a WRAPPER element (e.g.
 * claude.ai's `.font-claude-message`, which wraps the whole thread) contains
 * both roles — resolving it to `'user'` is arbitrary but STABLE, and stability
 * is the only property identity needs from the role marker.
 *
 * Returns `''` when the site config carries no role selectors. An empty role is
 * a perfectly good key component: it is the same for every turn on that site,
 * so it simply contributes nothing, and the text still discriminates.
 */
export function resolveTurnRole(
  el: Element,
  selectors?: TurnRoleSelectors,
): string {
  if (!selectors) return '';
  const { user, assistant } = selectors;
  if (user && (safeMatches(el, user) || safeClosest(el, user))) return 'user';
  if (assistant && (safeMatches(el, assistant) || safeClosest(el, assistant))) {
    return 'assistant';
  }
  if (user && safeContains(el, user)) return 'user';
  if (assistant && safeContains(el, assistant)) return 'assistant';
  return '';
}

/**
 * Stable identity for a conversation turn, derived ONLY from what the turn says
 * and who said it.
 *
 * The same turn produces the same key before eviction and after re-mount, on a
 * share page and on an app page, at any scroll position — which is exactly what
 * `data-testid` failed to do (see the file header).
 *
 * Two DIFFERENT turns with identical role and identical text produce the same
 * key ON PURPOSE. That is not a bug to be salted away with a position or an
 * index: any position-derived salt is window-relative on the very pages this
 * exists for. Telling two genuinely identical turns apart is the accumulator's
 * neighbor-context job (`accumulator.ts`), and the D-45 sweep's occurrence-index
 * suffix (`scrollCapture.ts`) for the monotonic top→bottom case.
 */
export function turnContentKey(
  el: Element,
  options: TurnKeyOptions = {},
): string {
  const role =
    options.role && options.role.length > 0
      ? options.role
      : resolveTurnRole(el, options.roleSelectors);
  const text = normalizeTurnText(el.textContent);
  return `h:${role}:${text.length}:${hashTurnString(`${role}\u0000${text}`)}`;
}
