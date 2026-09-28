// src/lib/site-rules/aichat/headings.ts
//
// D-44 — AI-chat output format: a `##` heading per conversation turn
// (`## User` / `## Assistant` or the model name) so the clipped note folds by
// turn in an outline view and each turn gets a deep-linkable anchor.
//
// WHY A POST-EXTRACTION TRANSFORM (and not a Turndown rule):
//   Defuddle's ConversationExtractor (dist/extractors/_conversation.js) emits
//   each turn as
//     <div class="message message-you" data-role="you">
//       <div class="message-header">
//         <p class="message-author"><strong>You</strong></p>
//       </div>
//       <div class="message-content">…</div>
//     </div>
//     <hr>
//   …but then runs that HTML through a NESTED `new Defuddle(tempDoc).parse()`,
//   which strips the wrapper divs, the `message-author` class and the
//   `data-role` attribute. What actually reaches Turndown is a flat sequence:
//     <p><strong>You</strong></p> … <hr> <p><strong>Claude</strong></p> …
//   So the speaker marker we can rely on is a bold-only paragraph sitting at a
//   turn boundary. This module normalises those into real `<h2>` elements
//   BEFORE Turndown, which then emits `## `.
//
// FALSE-POSITIVE DISCIPLINE:
//   "Bold-only paragraph" alone is too loose — ordinary prose can contain a
//   fully-bold paragraph. We additionally require a STRUCTURAL turn-boundary
//   signal: the paragraph is the first content element, OR it directly follows
//   the `<hr>` separator the ConversationExtractor puts between turns, OR it
//   still carries the `message-author` class. That combination is specific to
//   conversation output and does not depend on a model-name vocabulary (D-44
//   explicitly allows an arbitrary model name as the assistant label).
//
// GRACEFUL NO-OP:
//   Input that is not conversation-shaped (generic Defuddle article output, a
//   non-AI-chat page, or already-shaped input) contains no qualifying
//   paragraph, so the transform returns the markup unchanged. This is what
//   keeps non-AI-chat extraction untouched, and what makes the function
//   idempotent: after the first pass the speaker paragraphs are `<h2>`, which
//   `querySelectorAll('p')` no longer matches.
//
// SECURITY (T-07-03-01, Tampering — AI-chat page DOM is untrusted):
//   DOM/string operations ONLY — no dynamic code evaluation of any kind, and
//   no `innerHTML =` assignment of page-derived markup. The heading text is set
//   via `textContent`, so a label like `<img onerror=…>` becomes inert text
//   rather than re-parsed markup. MV3 CSP-safe by construction.

/** Labels that mean "the human", normalised to `## User` per D-44. */
const USER_LABELS = new Set(['you', 'user', 'me']);

/**
 * Upper bound on a speaker label. Real labels are short ("You", "ChatGPT",
 * "Claude Sonnet 4.5"). A long bold paragraph is prose, not a speaker.
 */
const MAX_LABEL_LENGTH = 60;

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

function isElement(node: Node | null | undefined): node is Element {
  return !!node && node.nodeType === ELEMENT_NODE;
}

/** Tag name, upper-cased. MathML/SVG keep their case, so normalise. */
function tagName(node: Node): string {
  return node.nodeName.toUpperCase();
}

/**
 * Previous sibling ignoring whitespace-only text nodes and comments.
 * Formatting whitespace between the extractor's `<hr>` and the next speaker
 * paragraph is meaningless, but a NON-whitespace text node is real content and
 * must break the boundary signal.
 */
function previousContentSibling(node: Node): Node | null {
  let current: Node | null = node.previousSibling;
  while (current) {
    if (current.nodeType === TEXT_NODE) {
      if ((current.textContent ?? '').trim() !== '') return current;
    } else if (current.nodeType === ELEMENT_NODE) {
      return current;
    }
    current = current.previousSibling;
  }
  return null;
}

/**
 * The speaker label of a bold-only paragraph, or null when the paragraph is
 * not a speaker marker.
 *
 * Qualifies when the paragraph contains exactly one element child, that child
 * is `<strong>`/`<b>`, and there is no other non-whitespace text.
 */
function speakerLabel(paragraph: Element): string | null {
  let bold: Element | null = null;

  for (const child of Array.from(paragraph.childNodes)) {
    if (child.nodeType === TEXT_NODE) {
      // Stray prose alongside the bold run — not a bare speaker marker.
      if ((child.textContent ?? '').trim() !== '') return null;
      continue;
    }
    if (child.nodeType !== ELEMENT_NODE) continue;

    const element = child as Element;
    if (bold) return null; // more than one element child
    const name = tagName(element);
    if (name !== 'STRONG' && name !== 'B') return null;
    bold = element;
  }

  if (!bold) return null;

  const label = (bold.textContent ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/:$/, '')
    .trim();

  if (!label || label.length > MAX_LABEL_LENGTH) return null;
  return label;
}

/**
 * Structural check: is this paragraph sitting where a turn starts?
 *
 * True when it still carries the extractor's `message-author` class, when it
 * is the first content element, or when it directly follows the `<hr>` the
 * ConversationExtractor writes between turns.
 */
function isTurnBoundary(paragraph: Element): boolean {
  // `classList` is not guaranteed across every DOM implementation we run in
  // (browser, happy-dom, linkedom) — probe defensively.
  if (paragraph.classList?.contains?.('message-author')) return true;

  const previous = previousContentSibling(paragraph);
  if (!previous) return true; // first content element in the extracted body
  return isElement(previous) && tagName(previous) === 'HR';
}

/**
 * Strip the conversational suffix ChatGPT's accessibility labels carry.
 *
 * Defuddle's ChatGPTExtractor takes the author name from the turn's
 * `h6.sr-only`, whose real text is "You said:" / "ChatGPT said:". It only
 * removes the colon, leaving "You said" / "ChatGPT said" — which would render
 * as `## You said` instead of `## User` / `## ChatGPT`.
 */
function stripSaidSuffix(label: string): string {
  return label.replace(/\s+said$/i, '').trim() || label;
}

/** `## User` for the human side; the model name verbatim otherwise (D-44). */
function headingTextFor(label: string): string {
  const normalised = stripSaidSuffix(label);
  return USER_LABELS.has(normalised.toLowerCase()) ? 'User' : normalised;
}

/**
 * `DOMParser` is declared by the DOM lib, so TypeScript treats it as always
 * present — but this module is imported into Node-side test runs too, where it
 * genuinely is not. The `typeof` guard is the runtime check; the return type
 * makes the absent case visible to callers.
 */
function resolveDomParser(): typeof DOMParser | undefined {
  return typeof DOMParser === 'undefined' ? undefined : DOMParser;
}

/**
 * Insert a `## ` heading before every conversation turn in extracted AI-chat
 * markup (D-44).
 *
 * @param input Defuddle's extracted `content` HTML string, or a `Document`.
 * @returns The shaped HTML, ready for Turndown.
 *
 * Never mutates the caller's `Document`: a `Document` input is processed via a
 * detached `body.cloneNode(true)`. Returns the input unchanged when the markup
 * is not conversation-shaped.
 */
/**
 * Headings a model writes inside its own answer land at the same level as the
 * turn headings this module inserts, which makes the two indistinguishable:
 * the clip stops folding by turn (D-44's entire purpose) and an outline shows
 * phantom turns. Measured on a live 24-turn chatgpt.com conversation
 * (2026-08-22): 24 turns produced 32 `## ` lines, the extra eight being the
 * model's own `## Option 1: …` sections.
 *
 * Shifting content down one level reserves `h2` for turns. `h1` and `h2` both
 * land on `h3` — the floor — because anything above `h3` would collide again;
 * that merges two levels a model answer almost never uses together. `h6` is the
 * ceiling, so deep structure flattens rather than emitting an invalid `h7`.
 *
 * Runs only when the markup is conversation-shaped: a plain article passes
 * through untouched, which is what keeps non-AI-chat extraction unaffected.
 */
const HEADING_FLOOR = 3;
const HEADING_CEILING = 6;

function demoteContentHeadings(root: Element): void {
  const doc = root.ownerDocument;
  if (!doc) return;

  for (const heading of Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6'))) {
    const level = Number(tagName(heading).slice(1));
    if (!Number.isFinite(level)) continue;
    const demoted = Math.min(HEADING_CEILING, Math.max(HEADING_FLOOR, level + 1));
    if (demoted === level) continue;

    const replacement = doc.createElement(`h${demoted}`);
    // Attributes are carried over so an anchor id survives the level change.
    for (const attr of Array.from(heading.attributes)) {
      replacement.setAttribute(attr.name, attr.value);
    }
    while (heading.firstChild) replacement.appendChild(heading.firstChild);
    heading.parentNode?.replaceChild(replacement, heading);
  }
}

export function shapeAiChatTurns(input: Document | string): string {
  let root: Element | null = null;

  if (typeof input === 'string') {
    const Parser = resolveDomParser();
    // No DOMParser (bare Node without a DOM) — degrade to a no-op rather than
    // breaking the clip. Production always runs this in the offscreen
    // document, where DOMParser is guaranteed.
    if (!Parser) return input;
    root = new Parser().parseFromString(input, 'text/html').body ?? null;
  } else if (input?.body) {
    root = input.body.cloneNode(true) as Element;
  }

  if (!root) return typeof input === 'string' ? input : '';

  const ownerDocument = root.ownerDocument;
  if (!ownerDocument) return typeof input === 'string' ? input : '';

  // Identify the turn boundaries BEFORE touching any heading, so the decision
  // is made against the markup Defuddle produced.
  const boundaries = Array.from(root.querySelectorAll('p')).filter(
    (paragraph) => speakerLabel(paragraph) !== null && isTurnBoundary(paragraph),
  );

  // Not conversation-shaped — return untouched, including its headings.
  if (boundaries.length === 0) return typeof input === 'string' ? input : root.innerHTML;

  // Reserve `h2` for turns. Must run before the turn headings are inserted, or
  // it would demote those too.
  demoteContentHeadings(root);

  for (const paragraph of boundaries) {
    const label = speakerLabel(paragraph);
    if (!label) continue;

    const heading = ownerDocument.createElement('h2');
    // textContent, NOT innerHTML — untrusted page-derived label (T-07-03-01).
    heading.textContent = headingTextFor(label);

    // The `<hr>` only existed to separate turns; a `##` heading now does that
    // job, and a stray `* * *` above every heading hurts outline readability.
    const previous = previousContentSibling(paragraph);
    if (isElement(previous) && tagName(previous) === 'HR') {
      previous.parentNode?.removeChild(previous);
    }

    paragraph.parentNode?.replaceChild(heading, paragraph);
  }

  return root.innerHTML;
}
