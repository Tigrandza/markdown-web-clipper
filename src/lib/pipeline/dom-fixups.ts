// Defuddle DOM fix-ups (quick-260821 — Wikipedia clip regressions).
//
// Two defects live in Defuddle itself, on OPPOSITE sides of the extraction
// step, so they need two passes:
//
//   1. Defuddle DESTROYS data before we see it. `sr-only` is in Defuddle's
//      PARTIAL_SELECTORS removal list, and MediaWiki hides the fraction slash
//      in `<span class="sr-only">/</span>`. `{{sfrac|4|3}}` therefore reaches
//      us as "43" — a wrong number, not just ugly Markdown. Nothing
//      downstream can recover it, so `flattenFractionMarkup` runs BEFORE
//      Defuddle and collapses the fraction to a plain text node it cannot
//      strip.
//
//   2. Defuddle ADDS data after extraction. `standardize.js` ("Ensure there's
//      a space between inline elements if needed") inserts a space between a
//      text node and any adjacent inline element that has none, skipping only
//      punctuation. `H<sub>2</sub>O` comes back as `H <sub>2</sub> O`, which
//      breaks every chemical formula on the page. `stripInjectedSubSupSpaces`
//      runs AFTER Defuddle on its cleaned HTML.
//
// Both passes are idempotent and self-limiting: no fraction markup, no
// change; no injected space, no change. When the upstream issues are fixed
// (kepano/defuddle) these can be deleted with no other coordination.

import { githubHighlightLanguage } from './code-rule';

/** Zero-width / word-joiner litter MediaWiki wraps fractions in. */
const INVISIBLE_RE = /[⁠​‌‍﻿]/g;

/** MediaWiki `{{sfrac}}` / `{{frac}}` wrappers. */
const FRACTION_SELECTOR = 'span.sfrac, span.frac';
const NUMERATOR_SELECTOR = '.num, .frac-num, .numerator';
const DENOMINATOR_SELECTOR = '.den, .frac-den, .denominator';

/** Cheap probe so the caller can skip cloning the document for nothing. */
export function hasFractionMarkup(root: Document | Element): boolean {
  return root.querySelector(FRACTION_SELECTOR) !== null;
}

/**
 * Replace MediaWiki fraction markup with plain text (`4/3`).
 *
 * Preference order for the replacement text:
 *   1. An `.sr-only` child holding the full accessible value (`2 1/2` for
 *      mixed fractions) — that is what a screen reader announces.
 *   2. The wrapper's own textContent, which still contains the hidden slash
 *      because this runs before Defuddle removes it.
 *
 * Returns the number of wrappers flattened.
 */
export function flattenFractionMarkup(root: Document | Element): number {
  let flattened = 0;

  for (const span of Array.from(root.querySelectorAll(FRACTION_SELECTOR))) {
    // Guard against unrelated `.frac` classes on other sites: a real fraction
    // wrapper has both a numerator and a denominator.
    if (!span.querySelector(NUMERATOR_SELECTOR) || !span.querySelector(DENOMINATOR_SELECTOR)) {
      continue;
    }

    const srOnly = span.querySelector('.sr-only');
    const srText = clean(srOnly?.textContent ?? '');
    // A bare "/" is the slash itself, not the spoken value — fall through to
    // the wrapper text so the numerator and denominator come along.
    const text = srText.length > 1 && /\d/.test(srText) ? srText : clean(span.textContent ?? '');
    if (!text) continue;

    const doc = span.ownerDocument;
    if (!doc) continue;
    span.replaceWith(doc.createTextNode(text));
    flattened++;
  }

  return flattened;
}

function clean(raw: string): string {
  return raw
    .replace(INVISIBLE_RE, '')
    .replace(/⁄/g, '/') // FRACTION SLASH → ASCII, friendlier in Markdown
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A space is only removed when the character on the other side proves the
 * markup is a formula rather than prose.
 *
 * Leading side: a space before `<sub>`/`<sup>` that follows an alphanumeric
 * or a closing bracket is always Defuddle's (`H<sub>` and `)<sub>` never
 * carry one in real markup).
 *
 * Trailing side: only `<sub>`, and only when the next character is an
 * UPPERCASE letter, a digit, or `(` — i.e. another element symbol. That
 * keeps `CB<sub>n</sub> is a variable` (lowercase prose) and every
 * `10<sup>−23</sup> J⋅K` unit spacing intact, which is unrecoverable
 * otherwise: once Defuddle has run, an injected space and a genuine one are
 * the same character.
 */
const BEFORE_TIGHT_RE = /[\p{L}\p{N})\]]$/u;
const AFTER_TIGHT_RE = /^[\p{Lu}\p{N}(]/u;

/**
 * Remove single spaces Defuddle injected around `<sub>` / `<sup>`.
 * Returns the number of spaces removed.
 */
export function stripInjectedSubSupSpaces(root: Document | Element): number {
  let removed = 0;

  for (const el of Array.from(root.querySelectorAll('sub, sup'))) {
    const prev = el.previousSibling;
    if (prev && isTextNode(prev)) {
      const text = prev.textContent ?? '';
      // Exactly one trailing space — a wider run is deliberate layout.
      if (text.endsWith(' ') && !text.endsWith('  ') && BEFORE_TIGHT_RE.test(text.slice(0, -1))) {
        prev.textContent = text.slice(0, -1);
        removed++;
      }
    }

    if (el.nodeName.toUpperCase() !== 'SUB') continue;

    const next = el.nextSibling;
    if (next && isTextNode(next)) {
      const text = next.textContent ?? '';
      if (text.startsWith(' ') && !text.startsWith('  ') && AFTER_TIGHT_RE.test(text.slice(1))) {
        next.textContent = text.slice(1);
        removed++;
      }
    }
  }

  return removed;
}

/**
 * MediaWiki stacks a charge over a count with a `<br>` between a `<sup>` and a
 * `<sub>` (`O<sup>−</sup><br><sub>3</sub>` for the ozone anion). Markdown has
 * no stacking, and Turndown turns the `<br>` into a hard line break, which
 * splits one formula across two lines. Dropping the `<br>` puts the parts back
 * on one line as `O<sup>−</sup><sub>3</sub>`.
 *
 * Returns the number of `<br>` elements removed.
 */
export function collapseStackedSubSup(root: Document | Element): number {
  let removed = 0;

  for (const br of Array.from(root.querySelectorAll('br'))) {
    const before = significantSibling(br, 'previousSibling');
    const after = significantSibling(br, 'nextSibling');
    if (!before || !after) continue;
    if (!isSubOrSup(before) || !isSubOrSup(after)) continue;
    // One of each — a `<sub>` over a `<sub>` is a table-ish layout, not a
    // stacked formula.
    if (before.nodeName.toUpperCase() === after.nodeName.toUpperCase()) continue;

    // Drop the whitespace that framed the line break along with it.
    for (const node of [br.previousSibling, br.nextSibling]) {
      if (node && isTextNode(node) && !(node.textContent ?? '').trim()) {
        node.parentNode?.removeChild(node);
      }
    }
    br.parentNode?.removeChild(br);
    removed++;
  }

  return removed;
}

/**
 * Text-level litter left by the same Defuddle space injection, in places the
 * `<sub>`/`<sup>` repair does not reach — most of it around inline wrappers
 * that were stripped (`<span class="nowrap">`, `<a>` inside a caption):
 *
 *   `_V_ ‹space›‹U+2009›‹space› is`  → `_V_ is`
 *   `computing science 's founding`  → `computing science's founding`
 *   `" A picture may be worth`       → `"A picture may be worth`
 *
 * Only these three shapes are touched. A thin/hair space mixed into a run of
 * regular spaces is always layout noise; a space before a contraction and a
 * space after an OPENING quote are never author intent. Non-breaking spaces
 * are left alone — MediaWiki uses them deliberately (`10 km`, `Fig. 3`).
 *
 * Returns the number of text nodes changed.
 */
export function normalizeInjectedWhitespace(root: Document | Element): number {
  let changed = 0;

  // Merge adjacent text nodes first: the injected space arrives as its own
  // node, and these patterns straddle the boundary.
  root.normalize?.();

  for (const node of collectTextNodes(root)) {
    const before = node.textContent ?? '';
    const after = before
      .replace(THIN_SPACE_RUN_RE, ' ')
      .replace(SPACE_BEFORE_CONTRACTION_RE, '$1')
      .replace(SPACE_AFTER_OPEN_QUOTE_RE, '$1$2');
    if (after !== before) {
      node.textContent = after;
      changed++;
    }
  }

  return changed;
}

/** Runs of regular spaces mixed with a thin/hair/narrow space. */
const THIN_SPACE_RUN_RE = /[ \t]*[\u2005\u2006\u2008\u2009\u200A\u202F][ \t\u2005\u2006\u2008\u2009\u200A\u202F]*/g;
/** `science 's` → `science's` (straight or curly apostrophe). */
const SPACE_BEFORE_CONTRACTION_RE = /[ \t]+(['’](?:s|t|re|ve|ll|d|m)\b)/gi;
/** `" A picture` → `"A picture`, opening quotes only. */
const SPACE_AFTER_OPEN_QUOTE_RE = /(^|[\s([])(["“])[ \t]+(?=\S)/g;

/** Text nodes under `root`, skipping anything inside pre/code/kbd/samp. */
function collectTextNodes(root: Document | Element): Node[] {
  const out: Node[] = [];
  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (isTextNode(child)) {
        out.push(child);
        continue;
      }
      const name = child.nodeName.toUpperCase();
      if (name === 'PRE' || name === 'CODE' || name === 'KBD' || name === 'SAMP') continue;
      walk(child);
    }
  };
  walk(root);
  return out;
}

function isSubOrSup(node: Node): boolean {
  const name = node.nodeName.toUpperCase();
  return name === 'SUB' || name === 'SUP';
}

/** Nearest sibling that is not whitespace-only text. */
function significantSibling(node: Node, direction: 'previousSibling' | 'nextSibling'): Node | null {
  let sibling = node[direction];
  while (sibling && isTextNode(sibling) && !(sibling.textContent ?? '').trim()) {
    sibling = sibling[direction];
  }
  return sibling;
}

function isTextNode(node: Node): boolean {
  return node.nodeType === 3; // Node.TEXT_NODE — not defined in every DOM impl
}

// ---------------------------------------------------------------------------
// gemini.google.com share pages — restore the shape Defuddle's extractor wants
// ---------------------------------------------------------------------------
//
// A third upstream gap, same doctrine as the two above: shim it here, delete
// the shim when upstream lands.
//
// Defuddle's `GeminiExtractor` (dist/extractors/gemini.js) keys entirely off the
// logged-in app's DOM:
//
//   canExtract()      → document.querySelectorAll('div.conversation-container')
//   extractMessages() → container.querySelector('user-query')  .query-text
//                       container.querySelector('model-response')
//                         .model-response-text .markdown
//
// A gemini.google.com/share/<id> page serves none of that. Its shape is
//
//   <share-turn-viewer>
//     <user-query> … <div class="query-text"> … </div> … </user-query>
//     <response-container> … <div class="markdown"> … </div> … </response-container>
//   </share-turn-viewer>
//
// so `canExtract()` returns false, Defuddle falls back to generic article
// extraction, and the clip comes out with the conversation text run together
// and NOT ONE speaker heading — because `shapeAiChatTurns` needs the
// `<p><strong>You</strong></p>` markers only the conversation extractor emits.
// The D-48 live canary caught exactly this on its first run.
//
// Rewriting to the shape the extractor already understands is preferred over
// duplicating its message-walking logic: when upstream teaches `GeminiExtractor`
// about share pages, `hasGeminiShareConversation` stops matching and this whole
// section can be removed without touching anything else.

const GEMINI_SHARE_TURN_SELECTOR = 'share-turn-viewer';
const GEMINI_APP_TURN_SELECTOR = 'div.conversation-container';

/**
 * Screen-reader-only speaker label Gemini puts inside `.query-text`. Defuddle
 * serializes the whole element, so leaving it in prefixes every user turn with
 * a literal "You said" — directly under the `## User` heading that says the
 * same thing.
 */
const GEMINI_SR_LABEL_SELECTOR = '.screen-reader-user-query-label';

/**
 * Cheap probe. Requires the share shape AND the absence of the app shape, so a
 * page that already carries `div.conversation-container` is left completely
 * alone — including a future Gemini that serves both.
 */
export function hasGeminiShareConversation(root: Document | Element): boolean {
  return (
    root.querySelector(GEMINI_SHARE_TURN_SELECTOR) !== null &&
    root.querySelector(GEMINI_APP_TURN_SELECTOR) === null
  );
}

function ownerDocumentOf(root: Document | Element): Document {
  return 'createElement' in root ? (root as Document) : (root as Element).ownerDocument;
}

/**
 * Rewrite Gemini share turns into `div.conversation-container` elements shaped
 * the way `GeminiExtractor` expects. Returns the number of turns rewritten.
 *
 * Idempotent: after the first pass the document carries
 * `div.conversation-container`, so `hasGeminiShareConversation` is false and a
 * second call is a no-op.
 */
export function restoreGeminiShareConversation(root: Document | Element): number {
  if (!hasGeminiShareConversation(root)) return 0;

  const doc = ownerDocumentOf(root);
  let restored = 0;

  for (const turn of Array.from(root.querySelectorAll(GEMINI_SHARE_TURN_SELECTOR))) {
    const userQuery = turn.querySelector('user-query');
    const markdown = turn.querySelector('response-container .markdown');
    // A turn missing either half is left in place rather than half-converted:
    // a container with no `model-response` would make the extractor emit a
    // user turn with no reply, which reads as turn loss.
    if (!userQuery || !markdown) continue;

    const container = doc.createElement('div');
    container.className = 'conversation-container';

    const userClone = userQuery.cloneNode(true) as Element;
    userClone.querySelectorAll(GEMINI_SR_LABEL_SELECTOR).forEach((el) => el.remove());
    container.appendChild(userClone);

    const modelResponse = doc.createElement('model-response');
    const responseText = doc.createElement('div');
    responseText.className = 'model-response-text';
    responseText.appendChild(markdown.cloneNode(true));
    modelResponse.appendChild(responseText);
    container.appendChild(modelResponse);

    turn.parentNode?.replaceChild(container, turn);
    restored += 1;
  }

  return restored;
}

/** Gemini's Angular wrapper around a fenced block, app and share alike. */
const GEMINI_CODE_BLOCK_SELECTOR = 'code-block';

/**
 * Cheap probe — see `needsPreExtractionShims`.
 *
 * Deliberately blind to the share/app distinction: `<code-block>` is the same
 * element in both, and the language is lost in both without the shim below.
 */
export function hasGeminiCodeBlocks(root: Document | Element): boolean {
  return root.querySelector(GEMINI_CODE_BLOCK_SELECTOR) !== null;
}

/**
 * Gemini renders the code language as a HEADER LABEL, not as a class:
 *
 *   <code-block>
 *     <div class="code-block-decoration"><span>Python</span></div>
 *     <pre><code class="code-container formatted">…</code></pre>
 *
 * The `hljs-*` classes live on the spans INSIDE the code, never on `<code>`
 * itself, so `code-rule.ts` finds no language and the fence comes out untagged
 * (or worse, mis-tagged from an ancestor class). Copy the label onto the
 * `<code>` element as `data-language`, which that rule already reads first.
 *
 * Applies to both the app and the share DOM — the header label is the same in
 * each. Returns the number of code blocks tagged.
 */
export function restoreGeminiCodeLanguages(root: Document | Element): number {
  let tagged = 0;

  for (const block of Array.from(root.querySelectorAll(GEMINI_CODE_BLOCK_SELECTOR))) {
    const code = block.querySelector('pre > code, code');
    if (!code) continue;
    // Never overwrite a real hint — if a future Gemini starts emitting one,
    // it is more trustworthy than a display label.
    if (
      code.getAttribute('data-lang') ||
      code.getAttribute('data-language') ||
      /(?:^|\s)(?:language|lang)-/i.test(code.className)
    ) {
      continue;
    }

    const label = block.querySelector('.code-block-decoration');
    const language = geminiLabelText(label)
      .trim()
      .split(/\s+/)[0]
      ?.toLowerCase()
      .replace(/[^a-z0-9+#.-]/g, '');
    if (!language) continue;

    code.setAttribute('data-language', language);
    tagged += 1;
  }

  return tagged;
}

/** The header's own button chrome — never part of the language label. */
const GEMINI_CODE_HEADER_CHROME = '.buttons, button, gem-icon-button, mat-icon';

/**
 * The language label out of a `.code-block-decoration` header, with the button
 * chrome excluded.
 *
 * Reading the header's whole `textContent` is not safe. The header is
 *
 *   <div class="code-block-decoration"><span>Python</span><div class="buttons">…
 *
 * with NO whitespace between the label and the buttons, and those buttons hold
 * Angular Material icons declared as `fonticon` + `data-mat-icon-type="font"` —
 * ligature icons, which render their NAME AS TEXT in the live DOM. So the live
 * header reads `Pythonarrow_circle_downcontent_copy`, one whitespace-delimited
 * token, and splitting on whitespace yields the whole run.
 *
 * The `gemini-share` fixture does not show this because it is a logged-out
 * `fetch` of the server HTML, captured before Angular hydrated — its
 * `<mat-icon>` elements are empty. A user clips the HYDRATED page. Missing this
 * would have converted the bare fence this session set out to fix into a
 * `” ```pythoncontentcopy ”` fence, which is worse.
 *
 * Walk direct children instead, skip the chrome, and stop at the first one that
 * carries text — the label is always first in source order.
 */
function geminiLabelText(label: Element | null): string {
  if (!label) return '';

  for (const child of Array.from(label.childNodes)) {
    if (child.nodeType === 1) {
      const el = child as Element;
      if (el.matches?.(GEMINI_CODE_HEADER_CHROME)) continue;
      // A wrapper holding only chrome (a future `<div>` around the buttons)
      // contributes no label text either.
      if (el.querySelector?.(GEMINI_CODE_HEADER_CHROME) && !directText(el)) continue;
    }
    const text = child.textContent ?? '';
    if (text.trim()) return text;
  }

  return '';
}

/** Text belonging to this element directly, not to a descendant element. */
function directText(el: Element): string {
  let out = '';
  for (const child of Array.from(el.childNodes)) {
    if (isTextNode(child)) out += child.textContent ?? '';
  }
  return out.trim();
}

// ---------------------------------------------------------------------------
// github.com — rescue the code-fence language from the README wrapper
// ---------------------------------------------------------------------------
//
// GitHub renders a README fence as
//
//   <div class="highlight highlight-source-js notranslate …"><pre>…</pre></div>
//
// The language lives ONLY on the wrapper's `highlight-<linguist scope>` class
// (no `<code>` element, no `language-*` class anywhere), plus occasionally
// `<pre lang="js">`. Defuddle's code-block standardizer runs before Turndown,
// replaces the wrapper with a bare `<pre><code>`, and looks the language up with
// `/^highlight-(\w+)$/` — `\w` excludes the hyphen, so `highlight-source-js`
// never matches and every fence comes out bare. Nothing downstream can recover
// it (debug session `github-code-fence-lang-lost`, 2026-09-15).
//
// Defuddle's finder DOES read a `data-lang` attribute first, on the matched
// element and its ancestors, without validating it against its language set —
// so stamping `data-lang` here is enough for it to emit
// `<code data-lang="js" class="language-js">`, which code-rule.ts already
// reads. It is stamped on BOTH the wrapper and the `<pre>`: Defuddle's
// transform runs on whichever of the two its selector matched first (the
// wrapper, in document order) and walks ancestors only, so an attribute on the
// child `<pre>` alone is invisible from the wrapper.

const GITHUB_CODE_WRAPPER_SELECTOR =
  'div.highlight[class*="highlight-source-"], div.highlight[class*="highlight-text-"]';
const GITHUB_CODE_SELECTOR = `${GITHUB_CODE_WRAPPER_SELECTOR}, pre[lang]`;

/** Cheap probe — see `needsPreExtractionShims`. */
export function hasGitHubCodeBlocks(root: Document | Element): boolean {
  return root.querySelector(GITHUB_CODE_SELECTOR) !== null;
}

/**
 * Copy the language GitHub keeps on the wrapper class (or on `<pre lang>`)
 * onto `data-lang` of the wrapper and its `<pre>`, where Defuddle and
 * code-rule.ts both read it. Never overwrites a hint that is already there.
 * Returns the number of code blocks tagged.
 */
export function restoreGitHubCodeLanguages(root: Document | Element): number {
  let tagged = 0;

  for (const wrapper of Array.from(root.querySelectorAll(GITHUB_CODE_WRAPPER_SELECTOR))) {
    const language = githubHighlightLanguage(wrapper.className);
    if (!language) continue;
    const pre = wrapper.querySelector('pre');
    if (pre && hasLanguageHint(pre)) continue;
    if (!hasLanguageHint(wrapper)) wrapper.setAttribute('data-lang', language);
    if (pre) pre.setAttribute('data-lang', language);
    tagged += 1;
  }

  for (const pre of Array.from(root.querySelectorAll('pre[lang]'))) {
    if (hasLanguageHint(pre)) continue;
    const language = (pre.getAttribute('lang') ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9+#.-]/g, '');
    if (!language) continue;
    pre.setAttribute('data-lang', language);
    tagged += 1;
  }

  return tagged;
}

/** A real hint on the element or its `<code>` child — more trustworthy than ours. */
function hasLanguageHint(el: Element): boolean {
  const code = el.querySelector('code');
  for (const target of code ? [el, code] : [el]) {
    if (
      target.getAttribute('data-lang') ||
      target.getAttribute('data-language') ||
      /(?:^|\s)(?:language|lang)-/i.test(target.className ?? '')
    ) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// chatgpt.com — recover LaTeX from KaTeX's HTML-only rendering
// ---------------------------------------------------------------------------
//
// KaTeX normally emits BOTH halves: `.katex-mathml`, holding
// `<annotation encoding="application/x-tex">` with the source, and
// `.katex-html`, holding the visual glyph spans. Defuddle's math
// standardization reads the annotation.
//
// ChatGPT ships the visual half ONLY — no `.katex-mathml`, no `<math>`, no
// annotation anywhere on the page. So there is nothing for Defuddle to
// standardize, the glyph spans are discarded as presentation markup, and every
// formula vanishes from the clip. Not merely un-converted: DELETED, leaving
// list items like `- : EMA at time .` where the symbols used to be. The D-48
// live canary caught this on its first run.
//
// The source does survive, in the wrapper's `data-math-source` (mirrored in
// `aria-label`). Rebuild the `<math data-latex>` element Defuddle would have
// produced, and `math-rule.ts` emits `$…$` / `$$…$$` from there as usual.

const CHATGPT_MATH_SELECTOR = '[data-math-source]';

/** Cheap probe — see `applyPreExtractionShims`. */
export function hasChatGptMath(root: Document | Element): boolean {
  return root.querySelector(CHATGPT_MATH_SELECTOR) !== null;
}

/**
 * Replace ChatGPT's KaTeX wrappers with `<math data-latex display=…>`.
 * Returns the number of formulas recovered.
 *
 * Idempotent: the replacement carries no `data-math-source`, so a second pass
 * finds nothing.
 */
export function restoreChatGptMath(root: Document | Element): number {
  const doc = ownerDocumentOf(root);
  let restored = 0;

  for (const wrapper of Array.from(root.querySelectorAll(CHATGPT_MATH_SELECTOR))) {
    const latex = wrapper.getAttribute('data-math-source') ?? '';
    if (!latex.trim()) continue;

    // `.katex-display` is KaTeX's own display-mode marker and is the only
    // block signal that survives Defuddle — the inline `style="display:block"`
    // on the wrapper does not.
    const isBlock = wrapper.querySelector('.katex-display') !== null;

    const math = doc.createElement('math');
    math.setAttribute('data-latex', latex);
    math.setAttribute('display', isBlock ? 'block' : 'inline');
    // `math-rule.ts` reads ONLY `data-latex`, but Turndown's blank-node
    // selector preempts custom rules on childless elements, so the element
    // must not be empty.
    math.appendChild(doc.createTextNode(latex));

    wrapper.parentNode?.replaceChild(math, wrapper);
    restored += 1;
  }

  return restored;
}

// ---------------------------------------------------------------------------
// Pre-extraction shim entry point
// ---------------------------------------------------------------------------

/**
 * Does this document need `applyPreExtractionShims` at all?
 *
 * ONE probe per shim, ORed. Lives here rather than at the `runDefuddle` call
 * site because that is where it went wrong (debug session
 * `gemini-code-lang-lost`): the gate there read
 * `hasGeminiShareConversation(doc) || hasChatGptMath(doc)` — two probes for
 * three shims. `restoreGeminiCodeLanguages` had none of its own, so it ran only
 * by accident, on pages where the SHARE probe happened to be true. On a
 * logged-in gemini.google.com/app page `hasGeminiShareConversation` is false by
 * construction (it requires `div.conversation-container` to be ABSENT), so the
 * whole pass was skipped and every code fence came out bare.
 *
 * Keeping the gate and the shim sequence adjacent makes that failure mode
 * visible: adding a shim below without adding its probe here is now a two-line
 * diff in one file, not a silent no-op in another.
 *
 * The probes are cheap `querySelector` calls — this is the only thing that runs
 * on the un-cloned document, so it must stay read-only and allocation-free.
 */
export function needsPreExtractionShims(root: Document | Element): boolean {
  return (
    hasGeminiShareConversation(root) ||
    hasGeminiCodeBlocks(root) ||
    hasGitHubCodeBlocks(root) ||
    hasChatGptMath(root)
  );
}

/**
 * Every fix-up that must run on the DOM BEFORE Defuddle sees it, in one place
 * so the production path, the offline rubric and the live canary cannot drift
 * apart on which shims are active.
 *
 * All of these are self-limiting probes-then-act, so this is a cheap no-op on
 * any page that is not the specific broken case. Ordering matters only for
 * Gemini: `restoreGeminiShareConversation` creates the
 * `div.conversation-container` elements that a site rule's `contentSelector`
 * later narrows to, so it must precede the selector pre-pass.
 *
 * MUTATION: operates in place. Callers that must not disturb the input
 * document are responsible for cloning first.
 */
export function applyPreExtractionShims(root: Document | Element): void {
  restoreGeminiShareConversation(root);
  restoreGeminiCodeLanguages(root);
  restoreGitHubCodeLanguages(root);
  restoreChatGptMath(root);
}
