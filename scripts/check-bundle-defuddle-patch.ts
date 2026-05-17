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

console.log(`defuddle bundle audit OK. chunk=${chunkPath}`);
