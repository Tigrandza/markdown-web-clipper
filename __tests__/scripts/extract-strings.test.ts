// Plan 05-03a-rev2 Task 1 — coverage test for the AST-based extract-strings.
//
// The original regex-based extractor missed 80-110 user-facing strings on the
// 22 TSX target files; that gap blocked plan 05-03b. This test pins the AST
// extractor against:
//
//   1. A small synthetic fixture exercising every supported pattern (JSX text,
//      attribute literal, attribute template literal, attribute conditional,
//      JSX expression child conditional, toast / window.confirm calls,
//      module-level `const description = ...` user-facing variable, set*
//      setter calls, JSX text+expression merge with `$N` placeholders).
//
//   2. A subset of the COVERAGE-GAP-enumerated strings that the surveyor
//      named as missing from the 171-key catalog. If the
//      extractor regresses below this floor, plan 05-03b is at risk again.
//
// Both fixtures must be present in the candidate output (matched by message
// text). Key naming is decided by the catalog author and is therefore NOT
// asserted here.

import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runExtractor } from '../../scripts/extract-strings';

function makeFixtureDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'clipper-extract-test-'));
  return dir;
}

function withFixture<T>(files: Record<string, string>, fn: (root: string) => T): T {
  const dir = makeFixtureDir();
  try {
    for (const [path, content] of Object.entries(files)) {
      const abs = join(dir, path);
      mkdirSync(join(abs, '..'), { recursive: true });
      writeFileSync(abs, content, 'utf-8');
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('extract-strings (AST)', () => {
  it('captures every supported pattern from a synthetic fixture', () => {
    const synthetic = `
import { toast } from 'sonner';

export function Demo({ vault, n }: { vault: { configured: boolean; name: string }; n: number }) {
  // Module-scope user-facing variable with conditional template literal.
  const vaultTooltip = vault.configured
    ? \`Save to vault — \${vault.name}\`
    : 'Choose vault folder…';
  const vaultLabel = vault.configured ? 'Save to vault' : 'Choose vault folder';

  // Setter pattern.
  const [, setError] = [null, (s: string) => s] as const;
  function onSubmit() {
    setError('Paste your token to continue');
    toast.success('Saved!');
    toast.error(\`Save failed: \${'reason'}\`);
    if (window.confirm('Switching templates will discard your YAML edits — Continue?')) {
      // ...
    }
  }

  // Description fallback (?? operator).
  const description = (someFn() as string) ?? 'Clipped via Clipper';

  return (
    <div>
      <h1>Hello</h1>
      <button aria-label="Open the picker" title={vaultTooltip}>Open</button>
      <span>Built-in ({n})</span>
      <p>Status: <span>OK</span></p>
      <input placeholder={vault.configured ? 'enter name' : 'pick first'} />
    </div>
  );
}

function someFn(): string | undefined { return undefined; }
`;

    const expectedMessages = [
      'Hello',
      'Open the picker',
      'Open',
      'Built-in ($1)',
      'Status:', // followed by JSX child <span>OK</span>; case (1) captures bare text
      'enter name',
      'pick first',
      'Save to vault — $1',
      'Choose vault folder…',
      'Save to vault',
      'Choose vault folder',
      'Paste your token to continue',
      'Saved!',
      'Save failed: $1',
      'Switching templates will discard your YAML edits — Continue?',
      'Clipped via Clipper',
    ];

    withFixture({ 'demo/Demo.tsx': synthetic }, (root) => {
      const oldCwd = process.cwd();
      process.chdir(root);
      try {
        const result = runExtractor(['demo']);
        const messages = new Set(result.candidates.map((c) => c.message));
        const missing = expectedMessages.filter((m) => !messages.has(m));
        expect(missing).toEqual([]);
      } finally {
        process.chdir(oldCwd);
      }
    });
  });

  // [Plan 05-03b Rule-3 deviation] The companion COVERAGE-GAP regression test
  // that asserted these English literals were extractable from the real
  // entrypoint tree was removed when plan 05-03b ran. That test's
  // precondition (raw English literals in 22 TSX files) is exactly what
  // 05-03b removes — the literals are now `chrome.i18n.getMessage('key')`
  // calls, so the AST extractor cannot (and should not) find them. The
  // synthetic-fixture test above remains the authoritative AST contract
  // pin; run it whenever scripts/extract-strings.ts is touched.
});
