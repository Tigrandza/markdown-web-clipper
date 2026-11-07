// entrypoints/background/contextMenus.test.ts
// Phase 07.1 plan-08 Task 3 — LIVE-03: the headless pipeline assembles YAML
// frontmatter.
//
// WHAT THIS PINS
//   Offscreen returns `yamlDoc` SEPARATELY and never pre-wraps it — its own
//   header says "the popup is the canonical YAML-assembly tier". That makes
//   assembly the CALLER's job. The popup calls `assembleMarkdown`;
//   `background/index.ts` does the same two lines inline; `runClipPipeline` did
//   neither, so every clip through it was written as a bare body.
//
// HOW IT SURFACED
//   A live clip on 2026-08-27 showed "Frontmatter (YAML, 7 keys)" in the popup
//   for a file that reached disk with none. Pre-existing for the right-click
//   context menu, which routes through this same function; newly visible
//   because guided finalize now does too.
//
// The assertion is deliberately about the STRING HANDED TO THE DESTINATION, not
// about an internal helper — the bug was that the assembled value never reached
// the write, so that boundary is the only one worth pinning.

import { describe, it, expect, beforeEach, vi } from 'vitest';

/** Captures every `browser.downloads.download` call for the run. */
const downloadCalls: { url: string; filename: string }[] = [];

/** The markdown actually encoded into the data: URL Chrome would fetch. */
function writtenMarkdown(): string {
  const url = downloadCalls.at(-1)!.url;
  const b64 = url.replace(/^data:text\/markdown;base64,/, '');
  return decodeURIComponent(escape(atob(b64)));
}

vi.mock('./offscreen', () => ({
  ensureOffscreenDocument: vi.fn(async () => undefined),
  sendToOffscreen: vi.fn((msg: unknown) => (globalThis as any).browser.runtime.sendMessage(msg)),
  registerInPageOffscreenListener: vi.fn(),
}));
vi.mock('@/lib/images/modes', () => ({
  getImageMode: vi.fn(async () => 'reference'),
}));
vi.mock('@/lib/templates/dispatch', () => ({
  resolveTemplateForDispatch: vi.fn(async () => ({
    templateId: 'builtin:ai-chat',
  })),
}));
/**
 * The content script's reply to CLIP_TAB / GET_SELECTION this run. The default
 * is a successful capture; quick-260928-u9o's no-count tests set a failure.
 */
const DEFAULT_CAPTURE = {
  ok: true,
  html: '<article>hi</article>',
  url: 'https://claude.ai/chat/abc',
  title: 'Simple moving average function',
};
let captureReply: Record<string, unknown> = DEFAULT_CAPTURE;
// quick-261102-2ew — every PROCESS_HTML sender attaches the resolved site rule.
const SITE_RULE = vi.hoisted(() => ({
  id: 'user:strip-nav',
  urlPattern: 'https://*/*',
  priority: 'user',
  extractor: 'defuddle',
  removeSelectors: ['nav'],
  lastEditedAt: 1,
}));
vi.mock('@/lib/site-rules/dispatch', () => ({
  resolveSiteRuleForDispatch: vi.fn(async () => ({ siteRule: SITE_RULE })),
}));
vi.mock('@/lib/messages/sendToTabWithInjection', () => ({
  sendToTabWithInjection: vi.fn(async () => captureReply),
}));
/** Every `saveLastDest` call — the per-origin destination memory (D-06). */
const saveLastDestCalls: unknown[][] = [];
vi.mock('@/lib/destinations/lastUsed', () => ({
  loadLastDest: vi.fn(async () => 'download'),
  saveLastDest: vi.fn(async (...args: unknown[]) => {
    saveLastDestCalls.push(args);
  }),
}));
/**
 * quick-260928-u9o — every review-ask count the pipeline made, by tab id. The
 * module is mocked (not the storage under it) because this harness's `browser`
 * stub has no storage.local, and because the thing worth pinning is the CALL:
 * exactly once per ok outcome, never on a failure.
 */
const reviewCountCalls: number[] = [];
vi.mock('./reviewPrompt', () => ({
  recordHeadlessClipSuccess: vi.fn(async (tabId: number) => {
    reviewCountCalls.push(tabId);
  }),
}));
/**
 * The vault row `getActiveVault()` should answer with for this run.
 * `null` (the default) is "no vault configured" — the pre-existing behaviour
 * every test written before the vault-regrant investigation relies on.
 */
const vaultValue: { current: { id: string; name: string } | null } = {
  current: null,
};
vi.mock('@/lib/vault/store', () => ({
  getActiveVault: vi.fn(async () => vaultValue.current),
}));
/** The offscreen reply this run should produce. Set per test. */
let processedReply: Record<string, unknown> = {};

/**
 * The offscreen reply to `SAVE_TO_VAULT`. Default `{ok:true}` matches the
 * blanket reply the harness used before; tests that need a failed write set it.
 */
let saveToVaultReply: Record<string, unknown> = { ok: true };

/** Every SAVE_TO_VAULT message the pipeline dispatched this run. */
const saveToVaultCalls: Record<string, unknown>[] = [];

/** The offscreen reply to `COPY_TO_CLIPBOARD`. Default `{ok:true}`. */
let copyReply: Record<string, unknown> = { ok: true };

/** Every `browser.tabs.update` the pipeline made — i.e. every obsidian:// dispatch. */
const tabUpdateCalls: { url?: string }[] = [];

/**
 * quick-260906-gej — the `chrome.storage.session` area the degrade path
 * stashes a rescuable clip into. Map-backed, mirroring the stub idiom in
 * src/lib/edit-handoff/handoff.test.ts.
 */
const sessionStore = new Map<string, unknown>();
/** When set, `storage.session.set` rejects — the quota shape we must survive. */
let sessionSetError: Error | null = null;

beforeEach(() => {
  vi.resetModules();
  downloadCalls.length = 0;
  saveToVaultCalls.length = 0;
  tabUpdateCalls.length = 0;
  vaultValue.current = null;
  saveToVaultReply = { ok: true };
  copyReply = { ok: true };
  captureReply = DEFAULT_CAPTURE;
  reviewCountCalls.length = 0;
  saveLastDestCalls.length = 0;
  sessionStore.clear();
  sessionSetError = null;
  (globalThis as any).browser = {
    storage: {
      session: {
        get: vi.fn(async (key: string) =>
          sessionStore.has(key) ? { [key]: sessionStore.get(key) } : {},
        ),
        set: vi.fn(async (obj: Record<string, unknown>) => {
          if (sessionSetError) throw sessionSetError;
          for (const [k, v] of Object.entries(obj)) sessionStore.set(k, v);
        }),
        remove: vi.fn(async (key: string) => {
          sessionStore.delete(key);
        }),
      },
    },
    runtime: {
      sendMessage: vi.fn(async (msg: any) => {
        if (msg?.type === 'PROCESS_HTML') return processedReply;
        if (msg?.type === 'SAVE_TO_VAULT') {
          saveToVaultCalls.push(msg);
          return saveToVaultReply;
        }
        if (msg?.type === 'COPY_TO_CLIPBOARD') return copyReply;
        return { ok: true };
      }),
    },
    downloads: {
      download: vi.fn(async (opts: { url: string; filename: string }) => {
        downloadCalls.push(opts);
        return 1;
      }),
    },
    tabs: {
      update: vi.fn(async (opts: { url?: string }) => {
        tabUpdateCalls.push(opts);
        return {};
      }),
    },
  };
  (globalThis as any).chrome = (globalThis as any).browser;
});

// `downloadMarkdown` is called intra-module, so spying on the export cannot
// intercept it. Stubbing `browser.downloads.download` instead pins the boundary
// that actually matters: the bytes Chrome would write to disk.
async function loadPipeline() {
  return await import('./contextMenus');
}

describe('runClipPipeline attaches the site rule (quick-261102-2ew)', () => {
  it('PROCESS_HTML carries the rule resolved for the CAPTURE url', async () => {
    processedReply = { ok: true, markdown: 'body', title: 't', imageMap: {} };
    const mod = await loadPipeline();
    const { resolveSiteRuleForDispatch } = await import('@/lib/site-rules/dispatch');

    await mod.runClipPipeline(1, 'auto', 'download');

    const sent = (globalThis as any).browser.runtime.sendMessage.mock.calls
      .map((c: unknown[]) => c[0])
      .find((m: any) => m?.type === 'PROCESS_HTML');
    expect(sent.siteRule).toEqual(SITE_RULE);
    expect(resolveSiteRuleForDispatch).toHaveBeenCalledWith(DEFAULT_CAPTURE.url);
  });
});

describe('runClipPipeline assembles frontmatter (LIVE-03)', () => {
  it('prepends serialized yamlDoc to the body for the download destination', async () => {
    processedReply = {
      ok: true,
      markdown: '## Claude\n\nbody text',
      title: 'Simple moving average function',
      yamlDoc: { title: 'Simple moving average function', tags: ['ai-chat'] },
      imageMap: {},
    };
    const mod = await loadPipeline();

    await mod.runClipPipeline(1, 'auto', 'download');

    expect(downloadCalls).toHaveLength(1);
    const written = writtenMarkdown();
    // The frontmatter must be FIRST — a file whose body precedes its
    // frontmatter is not a valid note in any of the target apps.
    expect(written.startsWith('---')).toBe(true);
    expect(written).toContain('ai-chat');
    // ...and the body must survive intact underneath it.
    expect(written).toContain('## Claude');
    expect(written).toContain('body text');
  });

  it('leaves the body untouched when there is no yamlDoc', async () => {
    // A template with no properties is a legitimate configuration; it must not
    // produce a stray leading blank line or an empty `---\n---` block.
    processedReply = {
      ok: true,
      markdown: '## Claude\n\nbody text',
      title: 'x',
      imageMap: {},
    };
    const mod = await loadPipeline();

    await mod.runClipPipeline(1, 'auto', 'download');

    const written = writtenMarkdown();
    expect(written).toBe('## Claude\n\nbody text');
    expect(written.startsWith('---')).toBe(false);
  });
});

// ── vault-regrant-false-aichat ────────────────────────────────────────────
//
// THE BUG. A guided AI-chat clip is finalized HEADLESSLY by the service
// worker, minutes after the popup closed, and writes through the offscreen
// document. Offscreen has no user activation, so `saveToVault` must call
// `ensurePermission(..., {canRequest:false})`, which can only REPORT
// NEEDS_REPROMPT — it can never re-grant. When the FSA grant has lapsed by
// then, this pipeline's answer was to DISCARD the assembled markdown and
// report a failure, so the user's minutes of scrolling were destroyed and the
// banner told them to go and re-grant. Measured live 2026-09-05: "Vault access
// expired", on a chat the user had just finished scrolling; a Wikipedia clip
// to the SAME vault succeeded seconds later, because the popup path re-grants
// silently and this path cannot.
//
// A clip that reached this point is COMPLETE. There is a destination that
// always works and needs no permission at all, and the function already
// degrades to it already (no vault — "never a silent nothing"). The only
// forbidden outcome is throwing the clip away.
describe('runClipPipeline degrades an expired vault grant to Download', () => {
  beforeEach(() => {
    processedReply = {
      ok: true,
      markdown: '## Claude\n\nthe whole conversation',
      title: 'Simple moving average function',
      yamlDoc: { tags: ['ai-chat'] },
      imageMap: {},
    };
    vaultValue.current = { id: 'v1', name: 'Notes' };
  });

  it('writes the clip to Downloads when the offscreen write answers NEEDS_REPROMPT', async () => {
    saveToVaultReply = {
      ok: false,
      error: {
        message:
          'Vault access expired. Open Clipper and click the vault button once to re-grant, then clip again.',
        code: 'NEEDS_REPROMPT',
      },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'vault');

    // It tried the vault first — the degrade is a fallback, not a bypass.
    expect(saveToVaultCalls).toHaveLength(1);
    // THE POINT: the clip survives.
    expect(downloadCalls).toHaveLength(1);
    const written = writtenMarkdown();
    expect(written).toContain('the whole conversation');
    expect(written.startsWith('---')).toBe(true);
  });

  it('reports NOT-DONE so the banner stays up and says so', async () => {
    // The download is a SAFETY NET, not the outcome the user asked for.
    // Reporting ok:true would trade the destination the user configured for a
    // file in Downloads, call it done, and auto-dismiss the banner in ~3s —
    // so the one sentence telling the user where their clip actually went
    // would vanish before they read it. The failure state never auto-dismisses.
    saveToVaultReply = {
      ok: false,
      error: { message: 'Vault access expired.', code: 'NEEDS_REPROMPT' },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'vault');

    expect(outcome).toMatchObject({ ok: false, stage: 'save' });
  });

  it('says WHY the clip is in Downloads, and does not claim it was not saved', async () => {
    // Honesty in both directions. The banner headline is normally "Couldn't
    // save this clip" — which is FALSE once the safety-net file exists — so
    // this outcome carries its own headline.
    //
    // quick-260906-gej: the detail line no longer instructs the two-step
    // dance. It named the popup's vault button plus Retry; the owner followed
    // it exactly on 2026-09-06 and got a failure toast and a second
    // downloaded file, because that button runs a WHOLE NEW pipeline. It now
    // names the one control that actually finishes the job.
    saveToVaultReply = {
      ok: false,
      error: { message: 'Vault access expired.', code: 'NEEDS_REPROMPT' },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'vault');

    const { headline = '', message = '' } = outcome as {
      headline?: string;
      message?: string;
    };
    expect(headline).toMatch(/download/i);
    expect(headline).not.toMatch(/couldn't save|could not save/i);
    expect(message).toMatch(/download/i);
    expect(message).toMatch(/open clipper/i);
    // The popup control, verbatim — the copy is only useful if the user can
    // find the thing it names.
    expect(message).toContain('Put it in your vault');
    // The instruction that did not work is gone.
    expect(message).not.toMatch(/try again|retry/i);
  });

  // ── quick-260906-gej — Retry is WITHDRAWN for this one outcome ───────────
  // Retry re-dispatches the finalize. Both of its possible worlds now end in a
  // duplicate:
  //   - grant still dormant  → the degrade fires again → a SECOND file in
  //     Downloads. That is exactly the harm the owner hit on 2026-09-06.
  //   - user already pressed the popup's rescue button → the clip is in the
  //     vault, and a re-run writes it AGAIN, uniquified to `…-2.md` by
  //     src/lib/destinations/vault.ts (D-09).
  // Every OTHER failure keeps Retry: nothing was written, so re-running is
  // free and is genuinely the fix.
  it('withdraws Retry for the lapsed grant — a re-run can only duplicate', async () => {
    saveToVaultReply = {
      ok: false,
      error: { message: 'Vault access expired.', code: 'NEEDS_REPROMPT' },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'vault');

    expect((outcome as { retryable?: boolean }).retryable).toBe(false);
  });

  it('withdraws Retry on the obsidian degrade too', async () => {
    processedReply = {
      ...processedReply,
      markdown: `## Claude\n\nthe whole conversation\n\n${'turn text '.repeat(1200)}`,
    };
    saveToVaultReply = {
      ok: false,
      error: { message: 'Vault access expired.', code: 'NEEDS_REPROMPT' },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'obsidian');

    expect((outcome as { retryable?: boolean }).retryable).toBe(false);
  });

  it('leaves Retry alone for every other failure', async () => {
    saveToVaultReply = {
      ok: false,
      error: { message: 'No space left on device' },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'vault');

    // Absent, not `true`: the banner's default IS retry, and only the one
    // outcome that must not be retried says anything about it.
    expect((outcome as { retryable?: boolean }).retryable).toBeUndefined();
  });

  it('degrades a DENIED handle too — the clip is not the thing to punish', async () => {
    // DENIED is the other outcome `ensurePermission(..., {canRequest:false})`
    // can produce, and it is just as unresolvable from a headless context. It
    // is arguably the worse one to lose a clip over: unlike a dormant grant,
    // it will keep saying 'denied' on every retry until the user intervenes.
    saveToVaultReply = {
      ok: false,
      error: { message: 'Vault permission denied', code: 'DENIED' },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'vault');

    expect(downloadCalls).toHaveLength(1);
    expect(writtenMarkdown()).toContain('the whole conversation');
    expect(outcome).toMatchObject({ ok: false, stage: 'save' });
    expect((outcome as { headline?: string }).headline).toMatch(/download/i);
  });

  it('degrades on the obsidian destination too, and opens nothing', async () => {
    // The clip that started this investigation lands in `case 'obsidian'`, not
    // `case 'vault'` — an Obsidian user presses the Obsidian button, and a full
    // conversation is always long enough to take the FSA-write path. There must
    // also be no `obsidian://open` dispatch: there is no vault file to open.
    // Long enough to cross OBSIDIAN_URI_LIMIT, so the destination takes the
    // FSA-write path rather than dispatching obsidian://new directly. A real
    // AI-chat conversation always is.
    processedReply = {
      ...processedReply,
      markdown: `## Claude\n\nthe whole conversation\n\n${'turn text '.repeat(1200)}`,
    };
    saveToVaultReply = {
      ok: false,
      error: { message: 'Vault access expired.', code: 'NEEDS_REPROMPT' },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'obsidian');

    expect(saveToVaultCalls).toHaveLength(1);

    expect(downloadCalls).toHaveLength(1);
    expect(writtenMarkdown()).toContain('the whole conversation');
    expect(outcome).toMatchObject({ ok: false, stage: 'save' });
    expect((outcome as { message?: string }).message).toMatch(/vault/i);
    expect(tabUpdateCalls).toHaveLength(0);
  });

  // ── quick-260906-g46 defect 2 ────────────────────────────────────────────
  // A vault folder the user renamed or moved makes the FSA write throw a
  // NotFoundError, and the offscreen catch-all forwards `err.message` — which
  // is Chrome's own sentence, seen live on 2026-09-06 in the guided banner:
  //   "A requested file or directory could not be found at the time an
  //    operation was processed."
  // That names no folder, no cause and no action. The user CAN fix it in one
  // step (pick the folder again), so the copy has to say that.
  it('translates a NotFoundError write into copy that names the fix', async () => {
    saveToVaultReply = {
      ok: false,
      error: {
        message:
          'A requested file or directory could not be found at the time an operation was processed.',
      },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'vault');

    const message = (outcome as { message?: string }).message ?? '';
    expect(message).not.toContain('at the time an operation was processed');
    expect(message).toMatch(/moved or renamed/i);
    expect(message).toMatch(/pick the folder again/i);
    // Still a real failure: nothing was written, so it must not be degraded
    // to a Download the way a lapsed grant is.
    expect(downloadCalls).toHaveLength(0);
    expect(outcome).toMatchObject({ ok: false, stage: 'save' });
  });

  it('maps the same failure on the obsidian destination', async () => {
    // The Obsidian branch has its own copy of the failure assignment, and a
    // long AI-chat clip routes through THAT one, not `case vault`.
    processedReply = {
      ...processedReply,
      markdown: `## Claude\n\nthe whole conversation\n\n${'turn text '.repeat(1200)}`,
    };
    saveToVaultReply = {
      ok: false,
      error: {
        message:
          'A requested file or directory could not be found at the time an operation was processed.',
      },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'obsidian');

    expect((outcome as { message?: string }).message).toMatch(/moved or renamed/i);
    // Nothing to open — same rule as the lapsed-grant branch.
    expect(tabUpdateCalls).toHaveLength(0);
  });

  // ── quick-260906-gej ────────────────────────────────────────────────────
  // The degrade saves the WORK but not the DESTINATION. The service worker is
  // holding the fully assembled markdown at this exact moment — it has just
  // handed that string to `downloadMarkdown` — so it stashes a copy the popup
  // can write to the vault inside a real gesture.
  it('stashes the assembled markdown so the popup can finish the job', async () => {
    saveToVaultReply = {
      ok: false,
      error: { message: 'Vault access expired.', code: 'NEEDS_REPROMPT' },
    };
    const mod = await loadPipeline();
    const { PENDING_VAULT_RESCUE_KEY } = await import('@/lib/vault/pendingRescue');

    await mod.runClipPipeline(1, 'auto', 'vault');

    const stashed = sessionStore.get(PENDING_VAULT_RESCUE_KEY) as {
      markdown?: string;
      title?: string;
    };
    // The SAME bytes that went to Downloads — frontmatter included. Anything
    // less would make the rescued note differ from the safety-net file.
    expect(stashed?.markdown).toBe(writtenMarkdown());
    expect(stashed?.markdown).toContain('the whole conversation');
    // The popup names the clip so the user knows which one the button means.
    expect(stashed?.title).toBe('Simple moving average function');
  });

  it('stashes on the obsidian degrade too — the same clip, the same offer', async () => {
    processedReply = {
      ...processedReply,
      markdown: `## Claude\n\nthe whole conversation\n\n${'turn text '.repeat(1200)}`,
    };
    saveToVaultReply = {
      ok: false,
      error: { message: 'Vault access expired.', code: 'NEEDS_REPROMPT' },
    };
    const mod = await loadPipeline();
    const { PENDING_VAULT_RESCUE_KEY } = await import('@/lib/vault/pendingRescue');

    await mod.runClipPipeline(1, 'auto', 'obsidian');

    expect(
      (sessionStore.get(PENDING_VAULT_RESCUE_KEY) as { markdown?: string })
        ?.markdown,
    ).toBe(writtenMarkdown());
  });

  it('a FAILED stash does not break the degrade — the file is already safe', async () => {
    // The quota case, and the whole reason every function in pendingRescue.ts
    // swallows its own errors. By the time we write the key the clip is in
    // Downloads. Losing the rescue button is a bad day; losing the clip
    // because we tried to offer one is the bug this whole line of work exists
    // to prevent.
    sessionSetError = new Error('QUOTA_BYTES quota exceeded');
    saveToVaultReply = {
      ok: false,
      error: { message: 'Vault access expired.', code: 'NEEDS_REPROMPT' },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'vault');

    expect(downloadCalls).toHaveLength(1);
    expect(writtenMarkdown()).toContain('the whole conversation');
    expect(outcome).toMatchObject({ ok: false, stage: 'save' });
    expect((outcome as { headline?: string }).headline).toMatch(/download/i);
  });

  it('does NOT stash a failure that was not a lapsed grant', async () => {
    // Nothing reached the vault AND nothing reached Downloads on this path,
    // so there is no rescuable copy — offering one would write a note the
    // user never saw succeed anywhere.
    saveToVaultReply = {
      ok: false,
      error: { message: 'No space left on device' },
    };
    const mod = await loadPipeline();
    const { PENDING_VAULT_RESCUE_KEY } = await import('@/lib/vault/pendingRescue');

    await mod.runClipPipeline(1, 'auto', 'vault');

    expect(sessionStore.has(PENDING_VAULT_RESCUE_KEY)).toBe(false);
  });

  it('still REPORTS a write failure that is not a permission lapse', async () => {
    // The degrade is scoped to NEEDS_REPROMPT on purpose. A full disk or a
    // deleted folder is a real failure the user must see — masking it as a
    // download would be a new silent failure, not a fix for this one.
    saveToVaultReply = {
      ok: false,
      error: { message: 'No space left on device' },
    };
    const mod = await loadPipeline();

    const outcome = await mod.runClipPipeline(1, 'auto', 'vault');

    expect(downloadCalls).toHaveLength(0);
    expect(outcome).toMatchObject({
      ok: false,
      stage: 'save',
      message: 'No space left on device',
    });
  });
});

// ── quick-260928-u9o: headless clips count toward the review ask ──────────
//
// THE BUG. Only popup clips reached `recordSuccessfulClip()`. Every clip made
// through this function (Alt+Shift+C, Alt+Shift+X, the right-click menu and
// guided AI-chat finalize) skipped it, so a user who clips only by shortcut was
// never counted and never asked. runClipPipeline now counts once, at its single
// ok exit. These tests pin both halves of LD-1: every ok outcome counts exactly
// once, and no failure outcome counts at all.
describe('runClipPipeline counts successful headless clips (LD-1)', () => {
  beforeEach(() => {
    processedReply = {
      ok: true,
      markdown: '## A heading\n\nshort body',
      title: 'A page',
      imageMap: {},
    };
  });

  it('counts once, with the tab id, for an ok download', async () => {
    const mod = await loadPipeline();
    const outcome = await mod.runClipPipeline(7, 'auto', 'download');
    expect(outcome).toMatchObject({ ok: true });
    expect(reviewCountCalls).toEqual([7]);
  });

  it('counts once for an ok copy (the offscreen document confirmed the write)', async () => {
    const mod = await loadPipeline();
    const outcome = await mod.runClipPipeline(7, 'selection', 'copy');
    expect(outcome).toMatchObject({ ok: true });
    expect(reviewCountCalls).toEqual([7]);
  });

  it('counts once for an ok vault write', async () => {
    vaultValue.current = { id: 'v1', name: 'Notes' };
    const mod = await loadPipeline();
    const outcome = await mod.runClipPipeline(7, 'auto', 'vault');
    expect(outcome).toMatchObject({ ok: true });
    expect(reviewCountCalls).toEqual([7]);
  });

  it('counts once for a vault destination with no vault (degrades to download, still ok)', async () => {
    const mod = await loadPipeline();
    const outcome = await mod.runClipPipeline(7, 'auto', 'vault');
    expect(outcome).toMatchObject({ ok: true });
    expect(downloadCalls).toHaveLength(1);
    expect(reviewCountCalls).toEqual([7]);
  });

  it('counts once for a short obsidian dispatch', async () => {
    const mod = await loadPipeline();
    const outcome = await mod.runClipPipeline(7, 'auto', 'obsidian');
    expect(outcome).toMatchObject({ ok: true });
    expect(tabUpdateCalls).toHaveLength(1);
    expect(reviewCountCalls).toEqual([7]);
  });

  it('does not count a capture failure', async () => {
    captureReply = { ok: false, error: { message: 'no receiver' } };
    const mod = await loadPipeline();
    const outcome = await mod.runClipPipeline(7, 'auto', 'download');
    expect(outcome).toMatchObject({ ok: false, stage: 'capture' });
    expect(reviewCountCalls).toEqual([]);
  });

  it('does not count a process failure', async () => {
    processedReply = { ok: false, error: { message: 'offscreen failed' } };
    const mod = await loadPipeline();
    const outcome = await mod.runClipPipeline(7, 'auto', 'download');
    expect(outcome).toMatchObject({ ok: false, stage: 'process' });
    expect(reviewCountCalls).toEqual([]);
  });

  it('does not count a vault write failure', async () => {
    vaultValue.current = { id: 'v1', name: 'Notes' };
    saveToVaultReply = { ok: false, error: { message: 'No space left on device' } };
    const mod = await loadPipeline();
    const outcome = await mod.runClipPipeline(7, 'auto', 'vault');
    expect(outcome).toMatchObject({ ok: false, stage: 'save' });
    expect(reviewCountCalls).toEqual([]);
  });

  it('does not count the lapsed-grant degrade (reported as a failure)', async () => {
    vaultValue.current = { id: 'v1', name: 'Notes' };
    saveToVaultReply = {
      ok: false,
      error: { message: 'Vault access expired.', code: 'NEEDS_REPROMPT' },
    };
    const mod = await loadPipeline();
    const outcome = await mod.runClipPipeline(7, 'auto', 'vault');
    // The safety-net download happened, but the outcome is a failure...
    expect(downloadCalls).toHaveLength(1);
    expect(outcome).toMatchObject({ ok: false, stage: 'save' });
    // ...so no review ask may follow the failure banner.
    expect(reviewCountCalls).toEqual([]);
  });

  it('reports a copy the offscreen document could not write as a failure, uncounted', async () => {
    // CR-04 applied to the last branch that reported ok for a write it never
    // confirmed: the reply was discarded, so a failed execCommand still said
    // "copied".
    copyReply = { ok: false, error: 'execCommand returned false' };
    const mod = await loadPipeline();
    const outcome = await mod.runClipPipeline(7, 'selection', 'copy');
    expect(outcome).toMatchObject({ ok: false, stage: 'save' });
    expect(reviewCountCalls).toEqual([]);
    expect(saveLastDestCalls).toEqual([]);
  });
});

describe('handleContextMenuClick link and image copies never count (LD-1)', () => {
  it('copy-link does not count', async () => {
    const mod = await loadPipeline();
    await mod.handleContextMenuClick(
      { menuItemId: 'copy-link', linkUrl: 'https://example.com', editable: false } as any,
      { id: 7 } as any,
    );
    expect(reviewCountCalls).toEqual([]);
  });

  it('copy-image does not count', async () => {
    const mod = await loadPipeline();
    await mod.handleContextMenuClick(
      { menuItemId: 'copy-image', srcUrl: 'https://example.com/a.png', editable: false } as any,
      { id: 7 } as any,
    );
    expect(reviewCountCalls).toEqual([]);
  });

  it('clip-page counts once through the pipeline', async () => {
    processedReply = { ok: true, markdown: 'body', title: 'A page', imageMap: {} };
    const mod = await loadPipeline();
    await mod.handleContextMenuClick(
      { menuItemId: 'clip-page', pageUrl: 'https://example.com/a', editable: false } as any,
      { id: 7, url: 'https://example.com/a' } as any,
    );
    expect(reviewCountCalls).toEqual([7]);
  });
});

// ── LIVE-14 wiring pin (same pattern as capture.test.ts) ───────────────────
// The SW's GUIDED_CLIP_FINALIZE handler must prefer the envelope's dest over
// loadLastDest. Behavioural coverage lives in guided.test.ts (the envelope
// carries dest); this pins the consuming end, which no unit harness reaches.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('GUIDED_CLIP_FINALIZE destination resolution (LIVE-14)', () => {
  it('prefers the envelope destination and falls back to last-used', () => {
    const src = readFileSync(join(__dirname, 'index.ts'), 'utf8');
    expect(src).toMatch(/guidedFinalize\.data\.dest \?\?/);
  });
});

// ── quick-260906-gej wiring pin ────────────────────────────────────────────
// `retryable:false` is only useful if it survives the trip to the content
// script. runClipPipeline's outcome and the banner's behaviour are both
// covered behaviourally (here and in guided.test.ts); the envelope assembly
// in between is a `sendResponse` no unit harness reaches, so it is pinned at
// the source, the same way LIVE-14 is above.
describe('GUIDED_CLIP_FINALIZE forwards the no-retry flag', () => {
  it('puts retryable:false on the error envelope when the outcome says so', () => {
    const src = readFileSync(join(__dirname, 'index.ts'), 'utf8');
    expect(src).toMatch(/outcome\.retryable === false/);
    expect(src).toMatch(/retryable: false/);
  });
});
