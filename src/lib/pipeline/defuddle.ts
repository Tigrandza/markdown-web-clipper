// Wrapper used from offscreen context only.
// Import path: defuddle/full (NOT bare, NOT /node) — full bundle includes
// math + temml for CONV-04 standardization. (Pitfall 3, RESEARCH.md lines 678-684)
//
// Phase 3 — RESEARCH Modification 2 (lines 875-924):
//   `runDefuddle` now accepts an optional `RunDefuddleOptions` arg with
//   `contentSelector` and `removeSelectors`. When either is set, a
//   `applySelectorPrePass` clone-and-narrow step runs BEFORE Defuddle so that
//   site-rule-driven extraction (e.g. arXiv `#abs`) constrains what Defuddle
//   sees. Phase 1 callers (no options) take a fast path that skips the
//   pre-pass entirely.
//
// Ordering invariant (RESEARCH lines 902-919): `removeSelectors` is applied
// FIRST (broader cleanup), THEN `contentSelector` narrowing. Inversion would
// drop nodes from the broader doc whose narrowing parent has already been
// detached, leading to a near-empty article.
//
// Mutation invariant: the pre-pass operates on a fresh document built by
// `doc.implementation.createHTMLDocument()` and copying `documentElement.innerHTML`.
// The caller's `doc` (the offscreen DOMParser result) is never mutated.
import Defuddle from 'defuddle/full';

export interface DefuddleResult {
  content: string;          // cleaned HTML for Turndown
  title: string;
  author: string;
  published: string;
  description: string;
  site: string;
  domain: string;
  wordCount: number;        // CONV-07: < 200 triggers fallback
}

export interface RunDefuddleOptions {
  contentSelector?: string;
  removeSelectors?: string[];
}

export function runDefuddle(
  doc: Document,
  url: string,
  options?: RunDefuddleOptions,
): DefuddleResult {
  const workingDoc =
    options && (options.contentSelector || (options.removeSelectors?.length ?? 0) > 0)
      ? applySelectorPrePass(doc, options)
      : doc;
  const result = new Defuddle(workingDoc, { url }).parse();
  return {
    content: result.content,
    title: result.title ?? '',
    author: result.author ?? '',
    published: result.published ?? '',
    description: result.description ?? '',
    site: result.site ?? '',
    domain: result.domain ?? '',
    wordCount: result.wordCount ?? 0,
  };
}

/**
 * Clone the input document and apply site-rule selector hints BEFORE Defuddle
 * sees it.
 *
 * - Always returns a NEW Document (the input is never mutated).
 * - `removeSelectors` runs first (broader cleanup): every matching element is
 *   detached.
 * - `contentSelector` runs second (narrowing): if any elements match, replace
 *   `<body>` contents with a synthetic `<article>` containing deep clones of
 *   the matches. If NO elements match, the clone is returned unchanged
 *   (graceful fall-through — RESEARCH line 918).
 *
 * Exported so unit tests can exercise the clone-and-narrow logic without
 * pulling in `defuddle/full` (which is a heavy ESM dependency that wires up
 * temml/mathml-to-latex and is browser-flavoured).
 */
export function applySelectorPrePass(
  doc: Document,
  opts: RunDefuddleOptions,
): Document {
  // Clone via createHTMLDocument so the offscreen DOM stays untouched.
  // documentElement.innerHTML round-trips both <head> and <body> contents.
  const clone = doc.implementation.createHTMLDocument();
  clone.documentElement.innerHTML = doc.documentElement.innerHTML;

  // 1. removeSelectors — broader cleanup applied first.
  for (const sel of opts.removeSelectors ?? []) {
    if (!sel) continue;
    try {
      clone.querySelectorAll(sel).forEach((el) => el.remove());
    } catch {
      // Malformed CSS selector — treat as a no-op (graceful). Site-rule Zod
      // schema already caps length at 500 chars; an invalid syntax should
      // not abort the whole extraction.
    }
  }

  // 2. contentSelector — narrow last so it's relative to the post-cleanup DOM.
  if (opts.contentSelector) {
    let matched: NodeListOf<Element> | [] = [];
    try {
      matched = clone.querySelectorAll(opts.contentSelector);
    } catch {
      matched = [];
    }
    if (matched.length > 0) {
      const container = clone.createElement('article');
      matched.forEach((m) => container.appendChild(m.cloneNode(true)));
      clone.body.replaceChildren(container);
    }
    // No matches → fall through to (already-cleaned) full doc — graceful.
  }
  return clone;
}
