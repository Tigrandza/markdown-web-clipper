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
// `doc.implementation.createHTMLDocument()` and importing `documentElement`.
// The caller's `doc` (the offscreen DOMParser result) is never mutated.
import Defuddle from 'defuddle/full';
import {
  collapseStackedSubSup,
  flattenFractionMarkup,
  hasFractionMarkup,
  normalizeInjectedWhitespace,
  applyPreExtractionShims,
  needsPreExtractionShims,
  stripInjectedSubSupSpaces,
} from './dom-fixups';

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
  const needsSelectorPass =
    !!options && !!(options.contentSelector || (options.removeSelectors?.length ?? 0) > 0);
  // Fraction markup must be flattened BEFORE Defuddle — it removes `.sr-only`,
  // where MediaWiki hides the fraction slash, turning 4/3 into 43. See
  // ./dom-fixups.ts. Probe first so the clone is only paid for when needed.
  const needsFractionPass = hasFractionMarkup(doc);
  // Upstream shims (./dom-fixups.ts). Probed rather than run unconditionally so
  // a page needing none of them never pays for the clone. The probe set lives
  // NEXT TO the shim list, not inline here: spelling it out here is how the
  // Gemini code-language shim ended up with no probe of its own and silently
  // stopped running on app pages (debug session `gemini-code-lang-lost`).
  const needsShimPass = needsPreExtractionShims(doc);

  let workingDoc = doc;
  if (needsSelectorPass || needsFractionPass || needsShimPass) {
    workingDoc = cloneDocument(doc);
    // BEFORE the selector pass: the Gemini shim creates the
    // `div.conversation-container` elements a site rule's `contentSelector`
    // narrows to, so running it afterwards would narrow to nothing.
    if (needsShimPass) applyPreExtractionShims(workingDoc);
    if (needsSelectorPass) applySelectorsInPlace(workingDoc, options!);
    if (needsFractionPass) flattenFractionMarkup(workingDoc);
  }

  const result = new Defuddle(workingDoc, { url }).parse();
  return {
    content: repairInlineSpacing(result.content, doc),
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
  const clone = cloneDocument(doc);
  applySelectorsInPlace(clone, opts);
  return clone;
}

/**
 * Clone via createHTMLDocument so the caller's DOM stays untouched.
 * importNode deep-copies <html> with its <head> and <body>. No innerHTML
 * assignment: AMO's validator flags every one (UNSAFE_VAR_ASSIGNMENT).
 */
function cloneDocument(doc: Document): Document {
  // linkedom (used by the fixture tests) ships no DOMImplementation, so fall
  // back to a deep node clone there.
  if (typeof doc.implementation?.createHTMLDocument !== 'function') {
    return doc.cloneNode(true) as Document;
  }
  const clone = doc.implementation.createHTMLDocument();
  clone.replaceChild(clone.importNode(doc.documentElement, true), clone.documentElement);
  return clone;
}

function applySelectorsInPlace(clone: Document, opts: RunDefuddleOptions): void {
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
}

/**
 * Repair inline markup in Defuddle's cleaned HTML: the spaces it injects
 * around `<sub>` / `<sup>` (`H<sub>2</sub>O` → `H <sub>2</sub> O`, which
 * breaks every chemical formula) and the `<br>` MediaWiki uses to stack a
 * charge over a count. See ./dom-fixups.ts for why this runs after, not
 * before.
 *
 * `hostDoc` supplies the DOM implementation, so this works in the offscreen
 * document, the Firefox background and under linkedom in tests.
 */
function repairInlineSpacing(content: string, hostDoc: Document): string {
  if (!content) return content;

  // A scratch document, never `hostDoc` itself. DOMParser rather than an
  // innerHTML assignment, which AMO's validator flags. A DOMParser-made
  // `hostDoc` has no defaultView, so the global is the fallback; linkedom
  // (fixture tests) has no global but exposes one on its window.
  const Parser = hostDoc.defaultView?.DOMParser ?? globalThis.DOMParser;
  const scratch = new Parser().parseFromString(content, 'text/html').body;
  const changed =
    collapseStackedSubSup(scratch) +
    stripInjectedSubSupSpaces(scratch) +
    normalizeInjectedWhitespace(scratch);
  return changed > 0 ? scratch.innerHTML : content;
}
