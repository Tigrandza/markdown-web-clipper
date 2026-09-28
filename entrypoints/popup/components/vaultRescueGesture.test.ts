// entrypoints/popup/components/vaultRescueGesture.test.ts
//
// quick-260906-gej — the gesture-discipline pin for the rescue click.
//
// WHY THIS FILE IS SOURCE-LEVEL
//   Same reason, same idiom as clipTabVaultGrant.test.ts: the property being
//   protected is WHEN a call happens relative to an `await`, and the rule it
//   protects is a browser one no unit harness reproduces.
//   `FileSystemHandle.requestPermission()` needs TRANSIENT user activation,
//   which Chrome expires ~5s after the click, and `showDirectoryPicker` (the
//   D-03 fall-through inside `ensureGrantedVault`) cannot survive an await
//   chain at all. happy-dom has no concept of an activation window, so a
//   behavioural test would pass while the real bug — a grant attempted too
//   late — sailed straight through. Ordering in the source is the property
//   that actually holds the guarantee, so ordering is what is asserted.
//
// WHAT IT PREVENTS
//   The obvious, wrong shape for this handler is:
//       const clip = await readPendingVaultRescue();   // ← activation spent
//       const granted = await ensureGrantedVault();    // ← too late
//   The pending clip is therefore read at MOUNT and held in state, so the
//   click handler has nothing to do before it grants.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = readFileSync(join(__dirname, 'useVaultRescue.ts'), 'utf8');

/** The body of the rescue click handler. */
function rescueBody(): string {
  const start = SRC.indexOf('async function rescue(');
  expect(start, 'rescue() not found in useVaultRescue.ts').toBeGreaterThan(-1);
  return SRC.slice(start);
}

describe('the rescue click grants before it does anything else', () => {
  it('makes ensureGrantedVault the FIRST await in the handler', () => {
    const body = rescueBody();
    const firstAwait = body.indexOf('await ');
    expect(firstAwait).toBeGreaterThan(-1);
    expect(body.slice(firstAwait)).toMatch(/^await ensureGrantedVault\(/);
  });

  it('does not read the stash inside the click', () => {
    // Reading storage is an await, and an await before the grant is the whole
    // defect. The pending clip is loaded on mount instead.
    const body = rescueBody();
    const grantAt = body.indexOf('await ensureGrantedVault(');
    const readAt = body.indexOf('readPendingVaultRescue');
    expect(readAt === -1 || readAt > grantAt).toBe(true);
  });

  it('loads the pending clip on mount, so the click has nothing to wait for', () => {
    expect(SRC).toMatch(/useEffect\(/);
    expect(SRC).toContain('readPendingVaultRescue');
  });
});

describe('the rescue writes the stash, it does not re-run the clip', () => {
  it('dispatches SAVE_TO_VAULT and never a capture or a finalize', () => {
    // The design decision this pins (quick-260906-gej §What to build). A
    // re-dispatch would need the page's accumulator — gone the moment the tab
    // navigates — and on a guided AI-chat surface it degrades a SECOND time,
    // which is the duplicate download live UAT hit on 2026-09-06.
    // Quoted forms only — these are message-type LITERALS. The prose above
    // the code names PROCESS_HTML when it explains why there are no image
    // blobs left to re-attach, and that mention is not a dispatch.
    expect(SRC).toContain("'SAVE_TO_VAULT'");
    expect(SRC).not.toContain("'GUIDED_CLIP_FINALIZE'");
    expect(SRC).not.toContain("'CLIP_TAB'");
    expect(SRC).not.toContain("'PROCESS_HTML'");
  });
});
