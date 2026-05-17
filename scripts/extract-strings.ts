// AST-based string extractor for plan 05-03a-rev2.
//
// Walks the entrypoint TSX tree using the TypeScript compiler API and emits a
// candidate Chrome _locales/en/messages.json with every user-facing literal
// found via real syntax-tree traversal (NOT regex). Replaces the original
// regex-based codemod that was structurally unable to see template literals,
// JSX expression containers, multi-line attributes, or string constants
// declared at module scope.
//
// What "user-facing" means for this script:
//   - JSX text nodes (with HTML-entity decoding so `&apos;` round-trips to `'`)
//   - JSXAttribute string-literal values for: aria-label, aria-describedby,
//     title, placeholder, alt, label
//   - Template literal text segments inside the same attribute set
//   - Toast / confirm / alert / prompt argument strings (sonner's
//     toast.success/error/warning/info, plus window.confirm/alert/prompt)
//   - Top-level string-literal values used as JSX children
//
// What is intentionally rejected:
//   - imports / exports / module identifiers
//   - storage keys (anything with `clipper:` prefix; matches src/lib/images/modes.ts STORAGE_KEY)
//   - data-testid / data-* attribute values
//   - URL/protocol literals (https://, chrome://, obsidian://, etc.)
//   - regex source / pure punctuation / numeric-only / single-token camelCase
//   - logger args (console.*, log.*, debug strings)
//   - file paths and path fragments
//   - JSDoc / comment text (TS scanner already strips these from getText())
//
// Output: scripts/.tmp-messages.candidate.json
//   Shape: { [snake_key]: { message, description: 'file:line + file:line ...' } }
//
// Run: pnpm exec tsx scripts/extract-strings.ts
//
// This is a CANDIDATE file. The catalog author cross-references the
// candidate set against the existing `public/_locales/en/messages.json` and
// adds keys for the legitimate gaps.

import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import * as ts from 'typescript';

// Compute ROOT lazily inside runExtractor so the unit test can chdir into a
// fixture directory between module import and extractor invocation. The CLI
// path also resolves ROOT inside main().
const SOURCE_DIRS = [
  'entrypoints/popup',
  'entrypoints/popup/components',
  'entrypoints/options',
  'entrypoints/options/sections',
  'entrypoints/batch',
];

const TARGET_ATTRS = new Set([
  'aria-label',
  'aria-describedby',
  'title',
  'placeholder',
  'alt',
  'label',
]);

const TOAST_METHODS = new Set(['success', 'error', 'warning', 'info', 'message']);
const CONFIRM_FUNCS = new Set(['confirm', 'alert', 'prompt']);

interface Candidate {
  key: string;
  message: string;
  origins: string[];
}

const candidates = new Map<string, Candidate>();

// ──────────────────────────────────────────────────────────────────
// File walk
// ──────────────────────────────────────────────────────────────────

function walkDir(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    // Don't recurse — SOURCE_DIRS lists every dir we care about explicitly.
    if (st.isFile() && full.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────
// Normalization helpers
// ──────────────────────────────────────────────────────────────────

const HTML_ENTITIES: Record<string, string> = {
  '&apos;': "'",
  '&#39;': "'",
  '&quot;': '"',
  '&#34;': '"',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&hellip;': '…',
  '&mdash;': '—',
  '&ndash;': '–',
  '&nbsp;': ' ',
  '&times;': '×',
  '&check;': '✓',
};

function decodeHtmlEntities(s: string): string {
  let out = s;
  for (const [entity, replacement] of Object.entries(HTML_ENTITIES)) {
    out = out.split(entity).join(replacement);
  }
  // Numeric entities like &#x2026;
  out = out.replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
  out = out.replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)));
  return out;
}

function snakeKey(literal: string): string {
  let key = literal
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (key.length === 0) key = 'unnamed';
  if (key.length > 50) key = key.slice(0, 50).replace(/_+$/, '');
  return key;
}

// ──────────────────────────────────────────────────────────────────
// Filter — reject non-user-facing literals
// ──────────────────────────────────────────────────────────────────

function shouldKeep(literal: string): boolean {
  const trimmed = literal.trim();
  if (trimmed.length < 2) return false;

  // Punctuation / numeric / whitespace only
  if (/^[\d\s.,:;!?(){}\[\]<>=+*/\\\-—–…•·•«»"'`~^$#@%&|]+$/.test(trimmed)) return false;

  // Pure URLs / protocol schemes / paths
  if (/^https?:\/\//i.test(trimmed)) return false;
  if (/^chrome(-extension)?:\/\//i.test(trimmed)) return false;
  if (/^obsidian:\/\//i.test(trimmed)) return false;
  if (/^[a-z]+:\/\//.test(trimmed)) return false;
  if (/^\.\/|^\.\.\//.test(trimmed)) return false;
  if (/^\/[a-z]/.test(trimmed) && !trimmed.includes(' ')) return false;

  // Storage / namespaced keys
  if (trimmed.startsWith('clipper:')) return false;
  if (trimmed.startsWith('__MSG_') && trimmed.endsWith('__')) return false;

  // Class-name-ish (lots of dashes/colons/no spaces, no real content)
  if (!/\s/.test(trimmed) && /^[a-z0-9-_:]+$/i.test(trimmed) && trimmed.length > 12) return false;

  // CSS classes (Tailwind utility classes)
  if (/^(bg|text|border|p|m|w|h|flex|grid|hover|focus|dark|sm|md|lg|xl):/.test(trimmed)) return false;
  // Reject obvious CSS-class-shape (a-z + hyphen) ONLY when long enough that
  // it can't plausibly be a user-facing label. "built-in" (8 chars) and
  // "co-located" (10 chars) are real user labels; "h-3.5 w-3.5 mr-1" is not.
  if (
    !/\s/.test(trimmed) &&
    /^[a-z]+(-[a-z]+)+$/.test(trimmed) &&
    trimmed.length > 14
  )
    return false;

  // Single-word camelCase / PascalCase identifiers (likely variable / type names)
  if (/^[A-Za-z][A-Za-z0-9]*$/.test(trimmed) && trimmed.length < 4) return false;

  // Pure alpha-numeric template tokens like `{{title|safe_name}}`
  if (/^\{\{.*\}\}$/.test(trimmed)) return false;

  // Things that look like format strings or selectors-only
  if (/^[#.][a-zA-Z][\w-]*$/.test(trimmed)) return false; // CSS selector
  if (/^\$\{/.test(trimmed)) return false; // template-literal interpolation fragment

  // Must contain at least one alphabetic character (rejects "$1", " $1 ")
  if (!/[a-zA-Z]/.test(trimmed)) return false;

  // Reject strings that are mostly punctuation with one or two letters
  const letters = trimmed.replace(/[^a-zA-Z]/g, '').length;
  if (letters < 2) return false;

  return true;
}

// ──────────────────────────────────────────────────────────────────
// Recording
// ──────────────────────────────────────────────────────────────────

function record(rawLiteral: string, file: string, line: number): void {
  const literal = decodeHtmlEntities(rawLiteral).replace(/\s+/g, ' ').trim();
  if (!shouldKeep(literal)) return;
  const origin = `${file}:${line}`;
  const key = snakeKey(literal);
  const existing = candidates.get(key);
  if (!existing) {
    candidates.set(key, { key, message: literal, origins: [origin] });
    return;
  }
  // Prefer same-message merge; if different messages collide on the same key,
  // suffix with a counter so both survive (the catalog author resolves).
  if (existing.message === literal) {
    if (!existing.origins.includes(origin)) existing.origins.push(origin);
    return;
  }
  let suffix = 2;
  while (candidates.has(`${key}_${suffix}`)) suffix++;
  candidates.set(`${key}_${suffix}`, {
    key: `${key}_${suffix}`,
    message: literal,
    origins: [origin],
  });
}

// ──────────────────────────────────────────────────────────────────
// AST visitor
// ──────────────────────────────────────────────────────────────────

interface ExtractContext {
  sourceFile: ts.SourceFile;
  relPath: string;
}

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function extractFromTemplate(
  tpl: ts.TemplateLiteral,
  ctx: ExtractContext,
): void {
  // Concatenate text parts; replace expressions with positional `$1`, `$2`, ...
  if (ts.isNoSubstitutionTemplateLiteral(tpl)) {
    record(tpl.text, ctx.relPath, lineOf(ctx.sourceFile, tpl));
    return;
  }
  if (ts.isTemplateExpression(tpl)) {
    const parts: string[] = [tpl.head.text];
    let counter = 1;
    for (const span of tpl.templateSpans) {
      parts.push(`$${counter}`);
      parts.push(span.literal.text);
      counter++;
    }
    const merged = parts.join('').trim();
    record(merged, ctx.relPath, lineOf(ctx.sourceFile, tpl));
  }
}

function extractFromJsxAttribute(
  attr: ts.JsxAttribute,
  ctx: ExtractContext,
): void {
  if (!attr.name) return;
  const attrName =
    ts.isIdentifier(attr.name) || ts.isJsxNamespacedName(attr.name)
      ? attr.name.getText(ctx.sourceFile)
      : '';
  if (!TARGET_ATTRS.has(attrName)) return;
  const init = attr.initializer;
  if (!init) return;

  if (ts.isStringLiteral(init)) {
    record(init.text, ctx.relPath, lineOf(ctx.sourceFile, init));
    return;
  }

  if (ts.isJsxExpression(init) && init.expression) {
    const expr = init.expression;
    if (ts.isStringLiteral(expr)) {
      record(expr.text, ctx.relPath, lineOf(ctx.sourceFile, expr));
    } else if (ts.isNoSubstitutionTemplateLiteral(expr) || ts.isTemplateExpression(expr)) {
      extractFromTemplate(expr, ctx);
    } else if (ts.isConditionalExpression(expr)) {
      // `aria-label={cond ? 'A' : 'B'}` — extract both branches.
      extractStringsRecursive(expr, ctx);
    }
    // Dynamic identifier reference (e.g. {someConst}) handled by module-scope
    // string-constant pass below (visit walks the whole tree).
  }
}

function extractFromCallExpression(
  call: ts.CallExpression,
  ctx: ExtractContext,
): void {
  // toast.success("..."), toast.error(\`...${x}...\`), confirm("..."), etc.
  let isUserFacingCall = false;
  if (ts.isPropertyAccessExpression(call.expression)) {
    const obj = call.expression.expression.getText(ctx.sourceFile);
    const method = call.expression.name.getText(ctx.sourceFile);
    if (obj === 'toast' && TOAST_METHODS.has(method)) isUserFacingCall = true;
    if (obj === 'window' && CONFIRM_FUNCS.has(method)) isUserFacingCall = true;
  } else if (ts.isIdentifier(call.expression)) {
    const fn = call.expression.text;
    if (CONFIRM_FUNCS.has(fn)) isUserFacingCall = true;
    // setError('...'), setHelperText('...'), setTooltip('...') etc — useState
    // setters whose first argument is a user-facing string. Match `set` +
    // a known user-facing keyword segment.
    if (
      /^set([A-Z][a-zA-Z]*)?(Error|Message|Warning|Helper|Hint|Title|Tooltip|Description|Label|Toast|Alert|Status|Banner)$/.test(
        fn,
      )
    ) {
      isUserFacingCall = true;
    }
  }
  if (!isUserFacingCall) return;

  // Arg 0 is the user-facing message; walk it recursively so `?? 'fallback'`
  // and `cond ? 'A' : 'B'` patterns inside toast.error() etc. are captured.
  const first = call.arguments[0];
  if (!first) return;
  extractStringsRecursive(first, ctx);

  // Toast option object: { description: '...', action: { label: '...' } }
  const second = call.arguments[1];
  if (second && ts.isObjectLiteralExpression(second)) {
    walkObjectLiteralForUserStrings(second, ctx);
  }
}

function walkObjectLiteralForUserStrings(
  obj: ts.ObjectLiteralExpression,
  ctx: ExtractContext,
): void {
  for (const prop of obj.properties) {
    if (!ts.isPropertyAssignment(prop)) continue;
    const propName = prop.name.getText(ctx.sourceFile).replace(/^['"]|['"]$/g, '');
    const KNOWN_USER_KEYS = new Set(['description', 'label', 'title', 'message', 'cancel']);
    if (!KNOWN_USER_KEYS.has(propName)) continue;
    const init = prop.initializer;
    if (ts.isStringLiteral(init)) {
      record(init.text, ctx.relPath, lineOf(ctx.sourceFile, init));
    } else if (ts.isNoSubstitutionTemplateLiteral(init) || ts.isTemplateExpression(init)) {
      extractFromTemplate(init, ctx);
    } else if (ts.isObjectLiteralExpression(init)) {
      walkObjectLiteralForUserStrings(init, ctx);
    }
  }
}

/**
 * Merge a JSX element's children — interleaved text nodes and expression
 * containers — into a single user-facing string with `$1`/`$2`/... markers
 * for the expressions. Returns null when the merged result has no recoverable
 * user-facing text. This handles patterns like:
 *
 *   <span>Built-in ({count})</span>     →  "Built-in ($1)"
 *   <p>Saving via Download — confirm '{flag}' if Chrome prompts.</p>
 *                                        →  "Saving via Download — confirm '$1' if Chrome prompts."
 *
 * Skips entirely when the element contains a child JSX element/fragment
 * (e.g. `<p>Try <code>...</code></p>`) because that requires a multi-key
 * split with React composition — flagged as out of scope for the auto-merger,
 * the catalog author handles those by hand.
 */
function mergeJsxChildren(
  children: ts.NodeArray<ts.JsxChild>,
  ctx: ExtractContext,
): { text: string; line: number } | null {
  let combined = '';
  let counter = 1;
  let firstLine = -1;
  let textChunks = 0;
  for (const child of children) {
    if (ts.isJsxText(child)) {
      const txt = child.text.replace(/\s+/g, ' ');
      combined += txt;
      if (txt.trim().length > 0) {
        textChunks++;
        if (firstLine < 0) firstLine = lineOf(ctx.sourceFile, child);
      }
    } else if (ts.isJsxExpression(child)) {
      // String-literal expression → inline its value; otherwise → `$N` placeholder.
      const expr = child.expression;
      if (expr && ts.isStringLiteral(expr)) {
        combined += expr.text;
      } else if (expr && ts.isNoSubstitutionTemplateLiteral(expr)) {
        combined += expr.text;
      } else {
        combined += `$${counter}`;
        counter++;
      }
    } else if (ts.isJsxElement(child) || ts.isJsxFragment(child) || ts.isJsxSelfClosingElement(child)) {
      // Nested JSX = composition required; skip the merge for this element.
      // The catalog author splits manually (e.g. <p>Try <code>foo</code></p>).
      return null;
    }
  }
  // If there were no text chunks (only expressions), there's nothing user-facing.
  if (textChunks === 0) return null;
  const merged = combined.replace(/\s+/g, ' ').trim();
  if (merged.length === 0) return null;
  return { text: merged, line: firstLine };
}

/**
 * Walk an expression tree and capture every string-literal / template-literal
 * leaf. Used for `{cond ? 'A' : 'B'}` JSX children and for `expr ?? 'Default'`
 * fallback patterns where the literal is buried inside a binary/conditional
 * expression.
 */
function extractStringsRecursive(node: ts.Node, ctx: ExtractContext): void {
  if (ts.isStringLiteral(node)) {
    record(node.text, ctx.relPath, lineOf(ctx.sourceFile, node));
    return;
  }
  if (ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
    extractFromTemplate(node, ctx);
    return;
  }
  if (ts.isConditionalExpression(node)) {
    extractStringsRecursive(node.whenTrue, ctx);
    extractStringsRecursive(node.whenFalse, ctx);
    return;
  }
  if (ts.isBinaryExpression(node)) {
    // ?? / || / && — both operands may carry user-facing fallbacks.
    extractStringsRecursive(node.left, ctx);
    extractStringsRecursive(node.right, ctx);
    return;
  }
  if (ts.isParenthesizedExpression(node)) {
    extractStringsRecursive(node.expression, ctx);
    return;
  }
  // Descend into call expression arguments — useful for `const description =
  // sanitizeDescription(\`Clipper batch (\${...}) — \${...}\`)` where the
  // user-facing template literal is nested inside a sanitizer call.
  if (ts.isCallExpression(node)) {
    for (const arg of node.arguments) {
      extractStringsRecursive(arg, ctx);
    }
    return;
  }
  // Don't descend into property accesses by default — those are not
  // user-facing themselves.
}

function visit(node: ts.Node, ctx: ExtractContext): void {
  // 0. JSX element with mixed text + expression children — capture the
  //    combined text using `$1`/`$2` for embedded expressions. This fixes
  //    fragments like "Built-in (" + {count} + ")" being recorded as the
  //    half-open string "Built-in (".
  if (
    (ts.isJsxElement(node) || ts.isJsxFragment(node)) &&
    node.children &&
    node.children.length > 0
  ) {
    const merged = mergeJsxChildren(node.children, ctx);
    if (merged) {
      record(merged.text, ctx.relPath, merged.line);
    }
    // Continue walking — children may contain nested JSX that needs separate
    // handling (e.g. nested <Button>Inner</Button>). Individual JSX text
    // nodes inside this element will ALSO be captured by case (1) below;
    // dedup by snake_key handles the overlap.
  }

  // 1. JSX text node — capture, but ONLY when the parent JSX element has no
  //    expression-container children. When it does, mergeJsxChildren in case
  //    (0) above already produced the canonical merged-with-`$N`-placeholder
  //    form; capturing the bare text fragment here would create noise like
  //    "Built-in (" alongside the correct "Built-in ($1)".
  if (ts.isJsxText(node)) {
    const parent = node.parent;
    // Skip when mergeJsxChildren in case (0) already produced the canonical
    // merged-with-`$N`-placeholder form. That fires only when the parent has
    // at least one JSXExpression child AND no nested JSX child (the merger
    // bails on nested JSX). When the parent has only nested JSX siblings
    // (e.g. <label>System<RadioGroupIndicator/></label>), capture the text.
    const siblings =
      parent && (ts.isJsxElement(parent) || ts.isJsxFragment(parent))
        ? parent.children
        : null;
    const hasExpressionSibling = siblings ? siblings.some((c) => ts.isJsxExpression(c)) : false;
    const hasNestedJsxSibling = siblings
      ? siblings.some((c) => ts.isJsxElement(c) || ts.isJsxFragment(c) || ts.isJsxSelfClosingElement(c))
      : false;
    const mergeWouldHaveFired = hasExpressionSibling && !hasNestedJsxSibling;
    if (!mergeWouldHaveFired) {
      const txt = node.text;
      const trimmed = txt.replace(/\s+/g, ' ').trim();
      if (trimmed.length > 0) {
        record(trimmed, ctx.relPath, lineOf(ctx.sourceFile, node));
      }
    }
    return;
  }

  // 2. JSX attribute. Capture the literal value when the attribute is one
  //    of the user-facing TARGET_ATTRS, then continue walking children so
  //    callback handlers (onClick, onValueChange) — which contain calls to
  //    toast/confirm and template-literal returns — are processed.
  if (ts.isJsxAttribute(node)) {
    extractFromJsxAttribute(node, ctx);
    // Fall through so ts.forEachChild below recurses into the initializer's
    // expression body. Without this fallthrough, callbacks defined inline
    // on JSX attributes (e.g. onValueChange={(id)=>{ window.confirm('...') }})
    // would be skipped.
  }

  // 2b. JSX expression container `{expr}` rendered as a JSX CHILD — capture
  //     string literals inside conditionals/binary/template expressions. This
  //     covers `{cond ? 'Save to vault' : 'Choose vault folder'}` and
  //     `{vault.name ?? 'Default'}` patterns.
  if (
    ts.isJsxExpression(node) &&
    node.parent &&
    (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
  ) {
    if (node.expression) {
      extractStringsRecursive(node.expression, ctx);
    }
    // Continue walking children — there may be nested JSX inside.
  }

  // 3. Toast / confirm / alert / prompt calls.
  if (ts.isCallExpression(node)) {
    extractFromCallExpression(node, ctx);
    // Continue walking children (args may contain nested JSX or calls).
  }

  // 3b. Return statements with string literals or templates — captures helper
  //     functions like `formatStatus()` that return user-facing labels.
  if (ts.isReturnStatement(node) && node.expression) {
    const expr = node.expression;
    if (ts.isStringLiteral(expr)) {
      // Heuristic: only capture if it looks like user-facing text (spaces or
      // sentence-ending punctuation, AND the message passes shouldKeep).
      record(expr.text, ctx.relPath, lineOf(ctx.sourceFile, expr));
    } else if (ts.isNoSubstitutionTemplateLiteral(expr) || ts.isTemplateExpression(expr)) {
      extractFromTemplate(expr, ctx);
    }
  }

  // 4. Variable declarations whose initializer is a string literal AT MODULE
  //    OR FUNCTION TOP — opt in to capturing them when the variable name
  //    contains a user-facing keyword (label, message, helper, hint, title,
  //    copy, text, tooltip, placeholder, aria, description, prompt). Match
  //    anywhere in the identifier (camelCase tail) so `vaultTooltip`,
  //    `errMessage`, `helperText` all qualify.
  if (ts.isVariableDeclaration(node) && node.initializer) {
    const name = ts.isIdentifier(node.name) ? node.name.text : '';
    const looksUserFacing =
      /(label|message|helper|hint|title|copy|text|tooltip|placeholder|aria|description|prompt|warning|alert|toast)/i.test(
        name,
      );
    if (looksUserFacing) {
      const init = node.initializer;
      if (ts.isObjectLiteralExpression(init)) {
        walkObjectLiteralForUserStrings(init, ctx);
      } else {
        extractStringsRecursive(init, ctx);
      }
    }
  }

  // 5. Object property assignments whose key is a user-facing field name in
  //    a top-level lookup table (e.g., LABELS = { foo: 'Foo label' }).
  //    Only catch when the property name starts with a known field name.
  if (ts.isPropertyAssignment(node)) {
    const propName = node.name.getText(ctx.sourceFile).replace(/^['"]|['"]$/g, '');
    const USER_FIELD_NAMES = new Set([
      'label',
      'title',
      'placeholder',
      'description',
      'tooltip',
      'helper',
      'message',
      'hint',
    ]);
    if (USER_FIELD_NAMES.has(propName)) {
      const init = node.initializer;
      if (ts.isStringLiteral(init)) {
        record(init.text, ctx.relPath, lineOf(ctx.sourceFile, init));
      } else if (ts.isNoSubstitutionTemplateLiteral(init) || ts.isTemplateExpression(init)) {
        extractFromTemplate(init, ctx);
      }
    }
  }

  ts.forEachChild(node, (child) => visit(child, ctx));
}

// ──────────────────────────────────────────────────────────────────
// Run
// ──────────────────────────────────────────────────────────────────

export interface ExtractResult {
  candidates: Candidate[];
  fileCount: number;
}

export function runExtractor(sourceDirs: string[] = SOURCE_DIRS): ExtractResult {
  const ROOT = resolve(process.cwd());
  candidates.clear();
  let fileCount = 0;
  for (const sourceDir of sourceDirs) {
    const abs = join(ROOT, sourceDir);
    const files = walkDir(abs);
    for (const f of files) {
      const rel = relative(ROOT, f);
      const src = readFileSync(f, 'utf-8');
      const sourceFile = ts.createSourceFile(
        f,
        src,
        ts.ScriptTarget.Latest,
        /*setParentNodes*/ true,
        ts.ScriptKind.TSX,
      );
      visit(sourceFile, { sourceFile, relPath: rel });
      fileCount++;
    }
  }
  const sortedKeys = [...candidates.keys()].sort();
  return {
    candidates: sortedKeys.map((k) => candidates.get(k)!),
    fileCount,
  };
}

// CLI execution path — only when invoked directly via tsx/node.
const isCliInvocation =
  process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.url.replace('file://', ''));

if (isCliInvocation) {
  const ROOT = resolve(process.cwd());
  const result = runExtractor();
  const out: Record<string, { message: string; description: string }> = {};
  for (const c of result.candidates) {
    out[c.key] = {
      message: c.message,
      description: `Auto-extracted from ${c.origins.join(', ')}`,
    };
  }

  // Diff against existing en/messages.json so the catalog author sees NEW vs MATCH.
  const enPath = join(ROOT, 'public/_locales/en/messages.json');
  let existingByMsg = new Map<string, string>();
  try {
    const existing = JSON.parse(readFileSync(enPath, 'utf-8')) as Record<
      string,
      { message: string }
    >;
    for (const [k, v] of Object.entries(existing)) {
      if (typeof v?.message === 'string') existingByMsg.set(v.message.trim(), k);
    }
  } catch {
    // No existing catalog — every candidate is NEW.
  }

  let matchCount = 0;
  let newCount = 0;
  const diff: Array<{ status: 'MATCH' | 'NEW'; key: string; message: string; existing?: string }> =
    [];
  for (const c of result.candidates) {
    const m = existingByMsg.get(c.message);
    if (m) {
      matchCount++;
      diff.push({ status: 'MATCH', key: c.key, message: c.message, existing: m });
    } else {
      newCount++;
      diff.push({ status: 'NEW', key: c.key, message: c.message });
    }
  }

  const outPath = join(ROOT, 'scripts/.tmp-messages.candidate.json');
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf-8');

  const diffPath = join(ROOT, 'scripts/.tmp-messages.diff.json');
  writeFileSync(diffPath, JSON.stringify(diff, null, 2) + '\n', 'utf-8');

  console.log(
    `extract-strings (AST): scanned ${result.fileCount} files, ${result.candidates.length} candidate keys`,
  );
  console.log(`  → MATCH (already in en/messages.json by message text): ${matchCount}`);
  console.log(`  → NEW (not in en/messages.json):                       ${newCount}`);
  console.log(`  candidates: ${relative(ROOT, outPath)}`);
  console.log(`  diff:       ${relative(ROOT, diffPath)}`);
}
