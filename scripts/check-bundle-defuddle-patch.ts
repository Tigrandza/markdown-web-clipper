// CI gate: asserts the defuddle ClaudeExtractor patch survived into the bundled
// offscreen chunk. Defuddle ships dist/index.full.js as a webpack pre-bundle that
// inlines all extractors — patching dist/extractors/claude.js alone is invisible
// to production. The vitest regression test imports defuddle/node which loads
// from dist/extractors/, so a stale dist/index.full.js hunk can pass tests while
// shipping the bug. This grep guard closes that gap.
//
// Pattern: vite/wxt bundling of the patched defuddle/full preserves the template-
// literal form of the selector. Anchor on the post-patch literal.
//
// On miss: exit 1 with a clear message pointing at patches/defuddle@<ver>.patch.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const CHUNKS_DIR = '.output/chrome-mv3/chunks';
const FILENAME_PREFIX = 'offscreen-';
const PATCHED_PATTERN = 'querySelectorAll(`.standard-markdown`)';

// Second hunk (plan 07-03): upstream's ClaudeExtractor `articles` selector
// matches div[data-testid="assistant-message"], but extractMessages() returned
// early for it — silently dropping EVERY assistant turn in that DOM variant
// while user turns survived (violates D-43 "every turn present"). The patch
// adds an assistant branch.
//
// Counting, not literal-matching: minified identifier names are not stable
// across builds, so anchoring on `n=\`assistant\`,r=...` would be brittle.
// The substring `assistant-message` appears exactly ONCE unpatched (in the
// querySelectorAll selector) and TWICE patched (selector + the new branch's
// comparison). The count is invariant under identifier minification.
const ASSISTANT_TOKEN = 'assistant-message';
const ASSISTANT_MIN_OCCURRENCES = 2;

// Third hunk (debug session `claude-share-turn-loss`, issue #45): since
// 2026-09-22 claude.ai nests div.font-claude-response INSIDE the
// assistant-message wrapper, and the extractor's selector matches both — the
// second hunk then emitted every answer twice. The fix skips a wrapper that
// contains a .font-claude-response (innermost match wins). The second hunk's
// `assistant-message` count cannot see this: it was already 2 while the bug
// shipped. Anchor on the call itself; the quote style is the minifier's choice
// (`"` in dist/index.full.js, a backtick after vite), so accept any of the three.
const NESTED_SKIP_PATTERN = /querySelector\(\s*[`"']\.font-claude-response[`"']\s*\)/;

let chunks: string[];
try {
  chunks = readdirSync(CHUNKS_DIR).filter(
    (f) => f.startsWith(FILENAME_PREFIX) && f.endsWith('.js'),
  );
} catch (err) {
  console.error(
    `defuddle bundle audit FAILED: cannot read ${CHUNKS_DIR} (run \`pnpm build\` first).`,
  );
  console.error('  -', err instanceof Error ? err.message : String(err));
  process.exit(1);
}

if (chunks.length === 0) {
  console.error(
    `defuddle bundle audit FAILED: no ${FILENAME_PREFIX}*.js chunk found in ${CHUNKS_DIR}.`,
  );
  process.exit(1);
}
if (chunks.length > 1) {
  console.error(
    `defuddle bundle audit FAILED: expected exactly 1 ${FILENAME_PREFIX}*.js chunk in ${CHUNKS_DIR}, found ${chunks.length}: ${chunks.join(', ')}.`,
  );
  process.exit(1);
}

const chunkPath = join(CHUNKS_DIR, chunks[0]);
const contents = readFileSync(chunkPath, 'utf-8');

if (!contents.includes(PATCHED_PATTERN)) {
  console.error('defuddle bundle audit FAILED:');
  console.error(`  - chunk: ${chunkPath}`);
  console.error(`  - missing literal: ${PATCHED_PATTERN}`);
  console.error(
    '  - the patches/defuddle@<ver>.patch hunk for dist/index.full.js did not survive into the bundle.',
  );
  console.error(
    '  - if defuddle was upgraded, regenerate the patch: pnpm patch defuddle@<new-ver> → re-edit dist/index.full.js → pnpm patch-commit.',
  );
  process.exit(1);
}

const assistantOccurrences = contents.split(ASSISTANT_TOKEN).length - 1;
if (assistantOccurrences < ASSISTANT_MIN_OCCURRENCES) {
  console.error('defuddle bundle audit FAILED:');
  console.error(`  - chunk: ${chunkPath}`);
  console.error(
    `  - "${ASSISTANT_TOKEN}" occurs ${assistantOccurrences}x, expected >= ${ASSISTANT_MIN_OCCURRENCES}.`,
  );
  console.error(
    '  - the assistant-message hunk for dist/index.full.js did not survive into the bundle;',
  );
  console.error(
    '    every claude.ai assistant turn in that DOM variant will be dropped from clips (D-43).',
  );
  console.error(
    '  - if defuddle was upgraded, regenerate the patch: pnpm patch defuddle@<new-ver> → re-edit dist/index.full.js → pnpm patch-commit.',
  );
  process.exit(1);
}

if (!NESTED_SKIP_PATTERN.test(contents)) {
  console.error('defuddle bundle audit FAILED:');
  console.error(`  - chunk: ${chunkPath}`);
  console.error(`  - missing call matching: ${NESTED_SKIP_PATTERN}`);
  console.error(
    '  - the nested-wrapper hunk for dist/index.full.js did not survive into the bundle;',
  );
  console.error(
    '    every claude.ai answer whose .font-claude-response sits inside the assistant-message',
  );
  console.error('    wrapper will be clipped twice (issue #45).');
  console.error(
    '  - if defuddle was upgraded, regenerate the patch: pnpm patch defuddle@<new-ver> → re-edit dist/index.full.js → pnpm patch-commit.',
  );
  process.exit(1);
}

console.log(`defuddle bundle audit OK. chunk=${chunkPath}`);
