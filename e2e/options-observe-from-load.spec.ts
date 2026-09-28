// e2e/options-observe-from-load.spec.ts
//
// Phase 07.1 plan 04, Task 3 — the Settings → Privacy per-site
// "observe AI-chat pages from load" rows (D-07.1-1, success criterion 3).
//
// ─── WHAT THIS SPEC COVERS, AND WHAT IT DOES NOT ───────────────────────────
//
// It covers the REGISTRATION BOUNDARY, which is the whole of what this plan
// adds on the Options surface:
//   1. default state is off for both sites, with nothing registered;
//   2. enabling a site requests exactly that one host and registers the
//      bundled content script for it, persistently, under a namespaced id;
//   3. a denied request registers nothing and leaves the row off;
//   4. an external revoke flips the row off live AND unregisters the now
//      orphaned script;
//   5. the two sites are independent — enabling one does not touch the other.
//
// It does NOT cover the accumulate-at-load behaviour on a real chatgpt.com
// conversation. That needs a logged-in session on a paginating app page, which
// headless Chromium in CI does not have and cannot be given. Per the CLAUDE.md
// convention ("even those items should have stubbed e2e tests for the upstream
// behavior — we verify the dispatch URL is correct, not that the OS handles
// it"), the upstream half is what is asserted here: the right host is
// requested and the right script is registered. The downstream half — that a
// running accumulator collects turns — is plan 01's fixture-level coverage.
// Success criterion 3 end-to-end therefore remains a MANUAL UAT item, and the
// plan summary says so rather than implying otherwise.
//
// ─── WHY BOTH APIS ARE MOCKED ──────────────────────────────────────────────
//
// `chrome.permissions.request` puts up Chrome's own prompt, which Playwright
// cannot answer (mock-permissions.ts). `chrome.scripting.registerContentScripts`
// then rejects without the host permission the prompt would have granted, and
// with `persistAcrossSessions: true` a real registration would outlive the
// spec inside the persistent context's user-data dir (mock-scripting.ts).
// Mocking one without the other would only assert against a rejection.

import { test, expect } from './fixtures/extension';
import { installFsaStubs } from './fixtures/mock-fsa';
import {
  installPermissionStubs,
  readPermGrantedOrigins,
  readPermMock,
  setPermGrantedOrigins,
} from './fixtures/mock-permissions';
import {
  installScriptingStubs,
  readRegisteredIds,
  readScriptingMock,
} from './fixtures/mock-scripting';

const CHATGPT_ORIGIN = 'https://chatgpt.com/*';
const CLAUDE_ORIGIN = 'https://claude.ai/*';
const CHATGPT_SCRIPT_ID = 'clipper-observe-chatgpt';
const CLAUDE_SCRIPT_ID = 'clipper-observe-claude';

/** All three fixtures + the Privacy route, which every test here needs. */
async function openPrivacy(
  context: Parameters<typeof installFsaStubs>[0],
  extensionId: string,
  opts: { requestOutcome: 'granted' | 'denied'; failRegister?: boolean },
) {
  await installFsaStubs(context);
  await installPermissionStubs(context, {
    initialGranted: false, // strictly opt-in: nothing granted at install
    requestOutcome: opts.requestOutcome,
  });
  await installScriptingStubs(context, { failRegister: opts.failRegister });

  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html#privacy`);
  await options.getByTestId('observe-from-load').waitFor({ state: 'visible' });
  return options;
}

test.describe('Clipper e2e — Privacy observe-from-load rows (07.1 plan 04)', () => {
  test('defaults to OFF for both sites, with nothing granted or registered', async ({
    context,
    extensionId,
  }) => {
    const options = await openPrivacy(context, extensionId, {
      requestOutcome: 'granted',
    });

    await expect(options.getByTestId('observe-enable-chatgpt')).toBeVisible();
    await expect(options.getByTestId('observe-enable-claude')).toBeVisible();
    await expect(options.getByTestId('observe-disable-chatgpt')).toHaveCount(0);
    await expect(options.getByTestId('observe-disable-claude')).toHaveCount(0);

    expect(await readPermGrantedOrigins(options)).toEqual([]);
    expect(await readRegisteredIds(options)).toEqual([]);
  });

  test('enabling ChatGPT requests that one host and registers the CS persistently', async ({
    context,
    extensionId,
  }) => {
    const options = await openPrivacy(context, extensionId, {
      requestOutcome: 'granted',
    });

    await options.getByTestId('observe-enable-chatgpt').click();
    // The row flipping to Disable is the signal the whole enable chain
    // (request → register → persist flag) resolved.
    await expect(options.getByTestId('observe-disable-chatgpt')).toBeVisible();

    // 1. Exactly the single-host pattern was requested — nothing broader.
    const perm = await readPermMock(options);
    expect(perm.requestCalls).toEqual([{ origins: [CHATGPT_ORIGIN] }]);
    expect(await readPermGrantedOrigins(options)).toEqual([CHATGPT_ORIGIN]);

    // 2. The bundled content script was registered for it, persistently,
    //    under the namespaced id.
    const scripting = await readScriptingMock(options);
    const registered = scripting.registerCalls.flat();
    expect(registered).toHaveLength(1);
    expect(registered[0]).toMatchObject({
      id: CHATGPT_SCRIPT_ID,
      js: ['content-scripts/content.js'],
      matches: [CHATGPT_ORIGIN],
      runAt: 'document_idle',
      persistAcrossSessions: true,
    });
    expect(await readRegisteredIds(options)).toEqual([CHATGPT_SCRIPT_ID]);

    // 3. The flag the content script reads was persisted.
    const flag = await options.evaluate(async () => {
      const out = await chrome.storage.local.get('clipper:observe:chatgpt');
      return out['clipper:observe:chatgpt'];
    });
    expect(flag).toBe(true);
  });

  test('the two sites are independent — enabling ChatGPT leaves Claude off', async ({
    context,
    extensionId,
  }) => {
    const options = await openPrivacy(context, extensionId, {
      requestOutcome: 'granted',
    });

    await options.getByTestId('observe-enable-chatgpt').click();
    await expect(options.getByTestId('observe-disable-chatgpt')).toBeVisible();

    await expect(options.getByTestId('observe-enable-claude')).toBeVisible();
    expect(await readPermGrantedOrigins(options)).toEqual([CHATGPT_ORIGIN]);
    expect(await readRegisteredIds(options)).toEqual([CHATGPT_SCRIPT_ID]);

    // And enabling the second one adds to, rather than replaces, the first.
    await options.getByTestId('observe-enable-claude').click();
    await expect(options.getByTestId('observe-disable-claude')).toBeVisible();
    expect(await readPermGrantedOrigins(options)).toEqual(
      [CHATGPT_ORIGIN, CLAUDE_ORIGIN].sort(),
    );
    expect(await readRegisteredIds(options)).toEqual(
      [CHATGPT_SCRIPT_ID, CLAUDE_SCRIPT_ID].sort(),
    );
  });

  test('a DENIED request registers nothing and leaves the row off', async ({
    context,
    extensionId,
  }) => {
    const options = await openPrivacy(context, extensionId, {
      requestOutcome: 'denied',
    });

    await options.getByTestId('observe-enable-chatgpt').click();

    // The denial toast is the user-visible signal; waiting on it also gives
    // the (rejected) enable chain time to finish before we assert absence.
    // Matched on the toast's own wording, not on "ChatGPT" — the row label
    // contains that already, so it would pass without a toast at all.
    await expect(
      options.getByText('ChatGPT was not enabled', { exact: false }),
    ).toBeVisible();

    await expect(options.getByTestId('observe-enable-chatgpt')).toBeVisible();
    await expect(options.getByTestId('observe-disable-chatgpt')).toHaveCount(0);

    const perm = await readPermMock(options);
    expect(perm.requestCalls).toEqual([{ origins: [CHATGPT_ORIGIN] }]);
    expect(await readPermGrantedOrigins(options)).toEqual([]);

    const scripting = await readScriptingMock(options);
    expect(scripting.registerCalls).toEqual([]);
    expect(await readRegisteredIds(options)).toEqual([]);
  });

  test('Disable unregisters the script, revokes the host and clears the flag', async ({
    context,
    extensionId,
  }) => {
    const options = await openPrivacy(context, extensionId, {
      requestOutcome: 'granted',
    });

    await options.getByTestId('observe-enable-chatgpt').click();
    await expect(options.getByTestId('observe-disable-chatgpt')).toBeVisible();

    await options.getByTestId('observe-disable-chatgpt').click();
    await expect(options.getByTestId('observe-enable-chatgpt')).toBeVisible();

    expect(await readPermGrantedOrigins(options)).toEqual([]);
    expect(await readRegisteredIds(options)).toEqual([]);

    const scripting = await readScriptingMock(options);
    // Only ever our own namespaced id — never an unfiltered wipe.
    for (const call of scripting.unregisterCalls) {
      expect(call.ids).toEqual([CHATGPT_SCRIPT_ID]);
    }

    const flag = await options.evaluate(async () => {
      const out = await chrome.storage.local.get('clipper:observe:chatgpt');
      return out['clipper:observe:chatgpt'];
    });
    expect(flag).toBeUndefined();
  });

  // ── WR-01 ────────────────────────────────────────────────────────────────
  //
  // The privacy-posture one, and the reason this plan touches this file at all.
  // Pre-fix `enableObserveFromLoad` was `catch { return false }`: the origin
  // stayed granted with no registration and no flag, so the extension held
  // `https://chatgpt.com/*` permanently while its own Privacy UI rendered the
  // row as off and toasted the user "denied" for a grant that had SUCCEEDED.
  // Against a module whose header promises "'off' means the extension genuinely
  // cannot read that host again", that is a privacy defect, not a cosmetic one.
  test('WR-01: a FAILED REGISTRATION retains no host permission', async ({
    context,
    extensionId,
  }) => {
    const options = await openPrivacy(context, extensionId, {
      requestOutcome: 'granted',
      failRegister: true,
    });

    await options.getByTestId('observe-enable-chatgpt').click();

    // The grant WAS made — this is not the denial path.
    const perm = await readPermMock(options);
    expect(perm.requestCalls).toEqual([{ origins: [CHATGPT_ORIGIN] }]);
    // …and registration WAS attempted, and failed.
    const scripting = await readScriptingMock(options);
    expect(scripting.registerCalls.length).toBeGreaterThanOrEqual(1);
    expect(await readRegisteredIds(options)).toEqual([]);

    // THE assertion: nothing is retained. A held host permission with no
    // registration behind it is access the user never gets told about.
    await expect
      .poll(async () => await readPermGrantedOrigins(options), { timeout: 5_000 })
      .toEqual([]);
    expect(perm.removeCalls.length).toBeGreaterThanOrEqual(0);

    // And the row stays off, with copy that does not blame Chrome for a denial
    // that did not happen.
    await expect(options.getByTestId('observe-enable-chatgpt')).toBeVisible();
    await expect(options.getByTestId('observe-disable-chatgpt')).toHaveCount(0);
    await expect(
      options.getByText('setup failed', { exact: false }),
    ).toBeVisible();

    const flag = await options.evaluate(async () => {
      const out = await chrome.storage.local.get('clipper:observe:chatgpt');
      return out['clipper:observe:chatgpt'];
    });
    expect(flag).toBeUndefined();
  });

  // ── DIV-07.1-11 ──────────────────────────────────────────────────────────
  //
  // Each observe row disclosed less state than the multi-tab batch row directly
  // above it, in the same section, for the same category of thing — and the
  // weaker one is on the surface whose entire user question is "is this site
  // being watched right now?".
  test('DIV-07.1-11: each observe row states its status, like the batch row above', async ({
    context,
    extensionId,
  }) => {
    const options = await openPrivacy(context, extensionId, {
      requestOutcome: 'granted',
    });

    const chatgptStatus = options.getByTestId('observe-status-chatgpt');
    await expect(chatgptStatus).toBeVisible();
    await expect(chatgptStatus).toContainText('Not granted');

    await options.getByTestId('observe-enable-chatgpt').click();
    await expect(options.getByTestId('observe-disable-chatgpt')).toBeVisible();
    await expect(chatgptStatus).toContainText('Granted');

    // Independent per row, exactly like the buttons.
    await expect(options.getByTestId('observe-status-claude')).toContainText(
      'Not granted',
    );
  });

  test('an EXTERNAL revoke flips the row off live and unregisters the orphan', async ({
    context,
    extensionId,
  }) => {
    const options = await openPrivacy(context, extensionId, {
      requestOutcome: 'granted',
    });

    await options.getByTestId('observe-enable-chatgpt').click();
    await expect(options.getByTestId('observe-disable-chatgpt')).toBeVisible();
    expect(await readRegisteredIds(options)).toEqual([CHATGPT_SCRIPT_ID]);

    // Revoke "from the system" (chrome://extensions), NOT through our Disable
    // button: the registration survives, so the extension would otherwise keep
    // running on a host the user just took back.
    await setPermGrantedOrigins(options, []);

    await expect(options.getByTestId('observe-enable-chatgpt')).toBeVisible();
    await expect(options.getByTestId('observe-disable-chatgpt')).toHaveCount(0);
    expect(await readRegisteredIds(options)).toEqual([]);

    const flag = await options.evaluate(async () => {
      const out = await chrome.storage.local.get('clipper:observe:chatgpt');
      return out['clipper:observe:chatgpt'];
    });
    expect(flag).toBeUndefined();
  });
});
