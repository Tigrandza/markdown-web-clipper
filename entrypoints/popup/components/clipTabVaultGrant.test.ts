// entrypoints/popup/components/clipTabVaultGrant.test.ts
//
// vault-regrant-false-aichat — the POPUP half of the fix.
//
// WHY THIS FILE IS SOURCE-LEVEL
//   The thing being pinned is WHEN a call happens relative to an `await`, and
//   the invariant it protects is a browser one no unit harness reproduces:
//   `FileSystemHandle.requestPermission()` needs TRANSIENT user activation,
//   which Chrome expires ~5s after the click. Rendering ClipTab would need the
//   whole popup tree, chrome.tabs, IDB and the FSA prototype, and even then
//   happy-dom has no concept of an activation window — so a behavioural test
//   would pass while the real bug (a grant attempted too late) sailed through.
//   Ordering in the source is the property that actually holds the guarantee,
//   so that is what is asserted. Same idiom, and the same reason, as the
//   LIVE-14 wiring pin in entrypoints/background/contextMenus.test.ts.
//
// WHAT WENT WRONG
//   LIVE-17 (1bc5b0e) added `pregrantVaultForHeldClip()` on the GUIDED_PENDING
//   branch of both destination handlers, to spend the click's activation on a
//   grant the later headless finalize would need. Measured 2026-09-05, it does
//   not do that on either handler:
//     - handleVaultSave already grants at Step 1, BEFORE runPipeline. The
//       second call re-reads a permission that is already 'granted' and
//       returns. Dead code wearing a fix's comment.
//     - handleObsidian defers its dance for a configured vault, so the
//       pre-grant is the FIRST grant attempt — and it runs AFTER
//       `await runPipeline(...)`, i.e. outside the activation window on
//       exactly the slow, DOM-heavy AI-chat pages this feature exists for.
//       Every failure was swallowed by an empty catch, so it failed silently.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = readFileSync(join(__dirname, 'ClipTab.tsx'), 'utf8');

/** The body of `name`, from its declaration to the next `async function`. */
function bodyOf(name: string): string {
  const start = SRC.indexOf(`async function ${name}(`);
  expect(start, `${name} not found in ClipTab.tsx`).toBeGreaterThan(-1);
  const rest = SRC.slice(start + 1);
  const end = rest.indexOf('\n  async function ');
  return end === -1 ? rest : rest.slice(0, end);
}

describe('handleVaultSave carries no dead pre-grant', () => {
  it('grants once, upfront, and does not re-grant on GUIDED_PENDING', () => {
    const body = bodyOf('handleVaultSave');
    // Step 1 still grants inside the fresh activation — that is the part that
    // was always right.
    const upfront = body.indexOf('await ensureGrantedVault()');
    const pipeline = body.indexOf('await runPipeline(');
    expect(upfront).toBeGreaterThan(-1);
    expect(upfront).toBeLessThan(pipeline);
    // …so a second grant on the held-clip branch cannot change any state. Code
    // that cannot do what its comment says is worse than no code: it is the
    // reason this bug was believed fixed for a week.
    expect(body).not.toContain('pregrantVaultForHeldClip');
  });
});

describe('handleObsidian grants inside the click, not after the pipeline', () => {
  it('treats a guided AI-chat surface as needing the vault UPFRONT', () => {
    const body = bodyOf('handleObsidian');
    // The predicate that decides whether the dance runs before runPipeline.
    const predicate = body.slice(
      body.indexOf('const obsidianNeedsVaultUpfront'),
      body.indexOf(';', body.indexOf('const obsidianNeedsVaultUpfront')),
    );
    expect(predicate).toMatch(/guided/i);
  });

  it('runs its grant before the runPipeline await', () => {
    const body = bodyOf('handleObsidian');
    expect(body.indexOf('await ensureGrantedVault()')).toBeLessThan(
      body.indexOf('await runPipeline('),
    );
  });
});

describe('the pre-grant never fails silently', () => {
  it('logs the failure instead of swallowing it', () => {
    const start = SRC.indexOf('async function pregrantVaultForHeldClip');
    expect(start).toBeGreaterThan(-1);
    const body = SRC.slice(start, SRC.indexOf('\n  async function ', start + 1));
    // An empty `catch {}` here is what made a lost grant invisible: the clip
    // was held anyway and the user found out minutes later, from the banner.
    // The catch must still not RETHROW — a pre-grant must never break a clip
    // that is already running — so "not silent" means it reports, not that it
    // propagates.
    expect(body).toMatch(/catch\s*\(/); // binds the error rather than dropping it
    expect(body).toMatch(/console\.(warn|error)/);
    expect(body).not.toMatch(/catch\s*\{\s*\/\*[^}]*\*\/\s*\}/);
  });
});
