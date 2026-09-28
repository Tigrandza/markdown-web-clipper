// src/lib/site-rules/capture/guidedSurface.ts
//
// The "is this a paginating app surface?" predicate, and nothing else.
//
// It lives in its own module for the same reason `host.ts` does, and the
// reason is a BUNDLE one rather than a cycle one this time. `guided.ts` has
// value imports of `./scrollCapture` and `./banner` — the whole guided-capture
// runtime — so importing this predicate from there drags all of it into
// whatever imports it. The popup needs the predicate (to decide, inside the
// click's transient activation, whether a clip is about to be HELD and the
// vault must therefore be granted NOW — vault-regrant-false-aichat) and needs
// none of the runtime. `guided.ts` re-exports these so the content script
// still has one import site into this directory.
//
// SCOPE CONTAINMENT (T-07-05-02) is unchanged by the move: exact hostnames,
// path segments matched as segments, share paths explicitly excluded.

import { normalizeHost } from './host';

/**
 * Exact hostname → "does this path paginate?" predicate.
 *
 * Gemini is absent on purpose: it never constructs the guided controller.
 */
const GUIDED_PATH_PREDICATES: Readonly<Record<string, (path: string) => boolean>> =
  Object.freeze({
    // /c/<id> and /g/<gpt-id>/c/<id> (a conversation inside a custom GPT).
    // Matched as a PATH SEGMENT so `/share/c-something` cannot pass.
    'chatgpt.com': (path) => /(^|\/)c\/[^/]+/.test(path) && !isSharePath(path),
    'claude.ai': (path) => /^\/chat\/[^/]+/.test(path),
  });

function isSharePath(path: string): boolean {
  return /(^|\/)share(\/|$)/.test(path);
}

/**
 * Is this page a paginating app surface that needs guided completion?
 *
 * Pure, and the ONLY gate: a controller is constructed only where this is true.
 */
export function isGuidedSurface(hostname: string, pathname: string): boolean {
  const predicate = GUIDED_PATH_PREDICATES[normalizeHost(hostname)];
  if (!predicate) return false;
  try {
    return predicate(pathname || '/');
  } catch {
    return false;
  }
}

/**
 * The same question asked of a whole URL string, which is the shape every
 * caller outside the content script actually has (`chrome.tabs.query` returns
 * `tab.url`, not a parsed location). Returns false for anything unparseable —
 * a `chrome://` page or an empty string is not a guided surface.
 */
export function isGuidedSurfaceUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return isGuidedSurface(parsed.hostname, parsed.pathname);
  } catch {
    return false;
  }
}
