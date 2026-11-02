/**
 * Published store ids — one source of truth for the extension code.
 *
 * These are PUBLIC (every store link on the landing site carries them), not
 * secrets. The landing site is plain static JS and cannot import this module,
 * so it keeps its own copies of these ids.
 */

/** Chrome Web Store id (also what a CWS install reports on Edge). */
export const CHROME_EXTENSION_ID = 'dpkinbemdemheacegfjbbkclcpbfedif';

/**
 * Edge Add-ons id, assigned by Partner Center on the first upload
 * (2026-10-30).
 *
 * The placeholder is kept for the guards: it fails EXTENSION_ID_PATTERN, so
 * an unassigned id is never dispatched to or linked.
 */
export const EDGE_EXTENSION_ID_PLACEHOLDER = 'EDGE_EXTENSION_ID_NOT_YET_ASSIGNED';
export const EDGE_EXTENSION_ID: string = 'aiddmdlafcdblbnhiehbfjfodmjjglaa';

/** Chromium extension ids are 32 chars from a..p. */
export const EXTENSION_ID_PATTERN = /^[a-p]{32}$/;

/** True for a real, assigned extension id (never the placeholder). */
export function isAssignedExtensionId(id: unknown): id is string {
  return typeof id === 'string' && EXTENSION_ID_PATTERN.test(id);
}

/**
 * Firefox add-on id (`browser_specific_settings.gecko.id` in wxt.config.ts;
 * on Firefox `chrome.runtime.id` returns it). Free edition: this is the open
 * source build's own id, not the published Firefox Add-ons listing's id, so a
 * self-built add-on never claims that listing.
 */
export const FIREFOX_ADDON_ID = 'markdown-web-clipper@users.noreply.github.com';

/**
 * addons.mozilla.org listing slug: the `<slug>` in
 * https://addons.mozilla.org/firefox/addon/<slug>/. Free edition: left as the
 * placeholder, because a self-built Firefox add-on is not the AMO listing.
 * While it is the placeholder the Firefox build never asks for a review.
 */
export const AMO_SLUG_PLACEHOLDER = 'AMO_SLUG_NOT_YET_ASSIGNED';
export const AMO_SLUG: string = AMO_SLUG_PLACEHOLDER;

/** AMO slugs are lowercase letters, digits and dashes. */
export const AMO_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

/** True for a real AMO slug (never the placeholder). */
export function isAssignedAmoSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && AMO_SLUG_PATTERN.test(slug);
}
