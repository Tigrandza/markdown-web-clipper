// src/lib/site-rules/capture/banner.ts
//
// Phase 07.1 plan 02 — the in-page guided-completion banner (D-07.1-5).
//
// WHAT IT IS:
//   A small fixed-position panel the content script puts on chatgpt.com/c/ and
//   claude.ai/chat/ while a clip is WAITING for the conversation to be
//   complete. It shows a live count of turns collected so far, tells the user
//   that their own scroll is what finishes the job, and offers two explicit
//   exits: clip the partial thread now, or dismiss and do nothing.
//
// WHY PLAIN DOM, NOT REACT:
//   This renders inside the content script, in an untrusted page. Pulling
//   React into the content-script bundle would (a) blow the bundle budget on
//   every page the user clips, not just AI-chat ones, and (b) put a second
//   React runtime into pages that already ship one. Six elements do not need a
//   framework.
//
// THREE HARD RULES, each of which has a test:
//
//   1. `data-clipper-ui="guided-banner"` — this is the attribute
//      `serializeDom` strips. Without it the banner lands in the user's note.
//      It is set FIRST, before the element is ever attached, so there is no
//      window in which an attached banner lacks it.
//
//   2. No `innerHTML`, ever. Every string reaches the DOM through
//      `textContent`. MV3's CSP does not stop `innerHTML`, but the copy comes
//      from `chrome.i18n` and the counter from the accumulator, and markup
//      assembly is how a "safe" pipeline stops being one.
//
//   3. Idempotent by construction. `createGuidedBanner` removes any banner
//      already in the document before attaching. A second clip while pending
//      must refresh the one banner, never stack a second (T-07.1-06: the
//      pending state has to stay cheap and visibly singular).
//
// TAMPERING (T-07.1-05, accepted): the host page can restyle, hide or delete
// this element. It is informational only — no privileged decision reads
// anything back out of the banner's DOM. The worst case is that the user does
// not see the prompt, which degrades to the pre-phase behavior of having to
// clip explicitly.

/** The attribute/value pair `serializeDom` strips from every capture. */
export const GUIDED_BANNER_ATTR = 'data-clipper-ui';
export const GUIDED_BANNER_VALUE = 'guided-banner';
export const GUIDED_BANNER_SELECTOR = `[${GUIDED_BANNER_ATTR}="${GUIDED_BANNER_VALUE}"]`;

/** Marks the two action buttons, so tests and the controller can find them. */
export const GUIDED_ACTION_ATTR = 'data-clipper-guided-action';

export interface GuidedBannerStrings {
  /** "Collected N turns — scroll to the top to finish". */
  collecting(count: number): string;
  /** The share-page assist hint (the no-scroll path). */
  hint: string;
  /** Label of the explicit partial-clip escape. */
  clipNow: string;
  /** Label of the dismiss control. */
  dismiss: string;
  /** Shown once the clip is being finalized. */
  finalizing: string;
  /** Terminal SUCCESS line (DIV-07.1-09). */
  saved: string;
  /** Terminal FAILURE line (DIV-07.1-09). */
  failed: string;
  /** Label of the retry control offered on the failure terminal state. */
  retry: string;
  /**
   * Shown on the SUCCESS terminal state when the user accepted a partial whose
   * precedence graph was FRAGMENTED (LIVE-04, D-07.1-5 applied to order rather
   * than to turn count).
   *
   * The user is allowed to accept a clip we cannot fully order — that is their
   * call. What is forbidden is the file arriving without anyone having said so.
   */
  fragmented: string;
  /**
   * Replaces the share-page hint while pending, once a JUMP has been detected
   * (LIVE-10 / LIVE-11).
   *
   * "Scroll to the top to finish" stops being actionable the moment the user
   * has already scrolled past something: the top is where they now are, and the
   * hole is behind them. This says what actually helps — there is a gap above,
   * scroll back over it — so the instruction is concrete rather than
   * "scroll slower next time".
   */
  gap: string;
  /**
   * Shown on the SUCCESS terminal state when the user accepted a clip whose
   * completeness was never established — SHORT, fragmented, or both (LIVE-11).
   *
   * `fragmented` only ever fired when the graph was in pieces. A partial by
   * TURN COUNT — cleanly ordered, missing most of the thread — said nothing at
   * all, which is the original silent-partial bug in a narrower form. Measured
   * live 2026-08-28: five turns of twenty-four, saved without a word.
   */
  partial: string;
}

export interface GuidedBannerHandlers {
  onClipNow(): void;
  onDismiss(): void;
  /** Re-dispatch a finalize that failed. */
  onRetry(): void;
  /**
   * Dismiss a TERMINAL banner. Distinct from `onDismiss`, which cancels a clip
   * that has not happened yet — by the time this fires the clip is over, and
   * the only thing left to do is clear the report.
   */
  onTerminalDismiss(): void;
}

export interface GuidedBanner {
  /**
   * Update the live turn counter. Cheap; called from `accumulator.onChange`.
   *
   * `gapDetected` swaps the share-page hint for the gap instruction (LIVE-11).
   * It is a parameter rather than a separate call because the two lines are one
   * message — how many turns are held, and what to do next — and letting them
   * update independently is how a banner ends up saying two different things.
   */
  setCount(count: number, gapDetected?: boolean): void;
  /** Swap the counter line for the finalizing message and retire the actions. */
  setFinalizing(): void;
  /**
   * Terminal SUCCESS state (DIV-07.1-09): the success line, plus the saved
   * path as a second line when the envelope carried one. The whole banner
   * becomes click-to-dismiss; the caller owns the auto-dismiss timer.
   *
   * `notice` is an optional qualification of the success — today the
   * fragmented-order warning (LIVE-04). When given it REPLACES the share-page
   * hint rather than adding a fourth line: the hint is advice for a clip that
   * has not happened yet, and this clip has.
   */
  setSaved(savedAs: string | null, notice?: string | null): void;
  /**
   * Terminal FAILURE state (DIV-07.1-09): the failure line, the underlying
   * message when there is one, and a retry control. NEVER auto-dismissed — a
   * failure the user did not see is a silent failure, which is the whole defect
   * this state exists to close.
   *
   * `options.headline` replaces the standing failure line for ONE caller
   * (vault-regrant-false-aichat): a clip preserved as a download after the
   * vault grant lapsed belongs in this state — the vault still has no note —
   * but "Couldn't save this clip" is a false statement about a file that
   * exists. Omitted everywhere else, because for every other failure that line
   * is exactly right.
   *
   * `options.retry` defaults to TRUE and should stay that way for every
   * failure that wrote nothing: re-dispatching costs the user one click and is
   * genuinely the fix. It is `false` for exactly one outcome
   * (quick-260906-gej) — the same lapsed-grant degrade — where a re-run can
   * only produce a duplicate: another Downloads file if the grant is still
   * dormant, or a `…-2.md` if the popup has already rescued the clip into the
   * vault. That recovery moved to the popup, so the button here has no
   * remaining job. Dismiss is unaffected: a terminal banner the user cannot
   * clear is its own defect.
   */
  setFailed(
    detail: string | null,
    options?: { headline?: string | null; retry?: boolean },
  ): void;
  /** Detach. Idempotent. */
  destroy(): void;
  /** The root element while attached, else null. */
  element(): Element | null;
}

/** Inline style declarations, applied one property at a time (no cssText). */
export type Style = Readonly<Record<string, string>>;

/**
 * The rust palette, as LITERALS (DIV-07.1-02, DIV-07.1-03).
 *
 * The banner cannot use CSS custom properties: it lives in the HOST document,
 * which has no `:root` Clipper variables. What it absolutely can use is the
 * palette's resolved values — and it must, because `#f4f4f5` (Tailwind
 * `zinc-100`) is exactly the family `.design/DECISIONS.md` item 12 stripped from
 * 13 files during the rust pass.
 *
 * Both themes ship (DIV-07.1-02). `chatgpt.com` and `claude.ai` both default a
 * large share of their users to dark, and a bright white card in the corner of a
 * dark app reads as a foreign body — not a contrast defect (the light pairing is
 * 15:1), an identity one.
 */
export interface BannerPalette {
  readonly surface: string;
  readonly text: string;
  readonly border: string;
  readonly buttonFill: string;
  readonly buttonBorder: string;
}

export const LIGHT_PALETTE: BannerPalette = {
  surface: '#ffffff',
  text: '#1c1917',
  border: '#e7e5e4',
  buttonFill: '#f5f5f4',
  buttonBorder: '#d6d3d1',
};

export const DARK_PALETTE: BannerPalette = {
  surface: '#18171a',
  text: '#f5f5f4',
  border: '#2a2724',
  buttonFill: '#1c1b1f',
  buttonBorder: '#3a3733',
};

/** `--shadow-toast`, identical in both themes. */
export const SHADOW =
  '0 12px 32px -8px rgba(20,15,10,.32), 0 4px 8px -2px rgba(20,15,10,.12)';

/**
 * Read the host's colour scheme ONCE, at construction.
 *
 * Not a live subscription: the banner's whole lifetime is one clip, and a theme
 * flip mid-clip is not worth a listener that would have to be torn down on every
 * path. A host without `matchMedia` (or one that throws) gets light.
 */
export function prefersDark(doc: Document): boolean {
  try {
    const view = doc.defaultView;
    return view?.matchMedia?.('(prefers-color-scheme: dark)')?.matches === true;
  } catch {
    return false;
  }
}

// Spacing is the 4/8/12/16 house scale (DIV-07.1-04). The 10px root radius is
// kept: `rounded-[10px]` has an existing precedent at welcome/PinStep.tsx:27.
function rootStyle(p: BannerPalette): Style {
  return {
    position: 'fixed',
    bottom: '16px',
    right: '16px',
    'z-index': '2147483647',
    'max-width': '320px',
    padding: '12px 16px',
    'border-radius': '10px',
    border: `1px solid ${p.border}`,
    background: p.surface,
    color: p.text,
    'box-shadow': SHADOW,
    font: '13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif',
    'text-align': 'left',
    direction: 'ltr',
  };
}

const COUNTER_STYLE: Style = { margin: '0 0 4px', 'font-weight': '600' };
const HINT_STYLE: Style = { margin: '0 0 12px', opacity: '0.75' };
/** The saved path / failure detail line: secondary, and never the headline. */
const DETAIL_STYLE: Style = {
  margin: '0 0 12px',
  opacity: '0.75',
  'word-break': 'break-word',
};
const ACTIONS_STYLE: Style = { display: 'flex', gap: '8px' };
function buttonStyle(p: BannerPalette): Style {
  return {
    font: 'inherit',
    // 6px vertical lands the button at ~32px — the house `size="sm"` height.
    padding: '6px 10px',
    'border-radius': '6px',
    border: `1px solid ${p.buttonBorder}`,
    background: p.buttonFill,
    color: 'inherit',
    cursor: 'pointer',
  };
}

/**
 * `!important` on every property: the host page's stylesheet loaded first and
 * can target anything. The banner is only useful if it is actually visible.
 */
export function applyStyle(el: Element, style: Style): void {
  const target = el as HTMLElement;
  if (!target.style || typeof target.style.setProperty !== 'function') return;
  for (const [property, value] of Object.entries(style)) {
    try {
      target.style.setProperty(property, value, 'important');
    } catch {
      /* a hostile CSSOM must not break the clip */
    }
  }
}

/** Remove every guided banner currently in `doc`. The idempotency primitive. */
export function removeGuidedBanners(doc: Document): void {
  try {
    doc.querySelectorAll(GUIDED_BANNER_SELECTOR).forEach((el) => el.remove());
  } catch {
    /* ignore */
  }
}

/**
 * Build and attach the banner. Any pre-existing banner is removed first, so
 * calling this twice leaves exactly one banner in the document.
 *
 * Never throws: a page that has replaced `document.createElement` with
 * something hostile must degrade to "no banner", not "no clip". The returned
 * handle is still valid in that case — every method is a no-op.
 */
export function createGuidedBanner(
  doc: Document,
  strings: GuidedBannerStrings,
  handlers: GuidedBannerHandlers,
): GuidedBanner {
  removeGuidedBanners(doc);

  const palette = prefersDark(doc) ? DARK_PALETTE : LIGHT_PALETTE;
  const BUTTON_STYLE = buttonStyle(palette);

  let root: HTMLElement | null = null;
  let counter: HTMLElement | null = null;
  let actions: HTMLElement | null = null;
  /** The saved-path / failure-detail line. Created lazily, at terminal time. */
  let detail: HTMLElement | null = null;
  let hintLine: HTMLElement | null = null;

  /**
   * Build the terminal action row: `[label] [Dismiss]`, or just `[Dismiss]`.
   * Shared by both terminal states so the dismiss affordance is never the thing
   * that differs between them.
   */
  const makeButton = (
    action: string,
    label: string,
    onClick: () => void,
  ): HTMLElement | null => {
    try {
      const button = doc.createElement('button');
      button.setAttribute('type', 'button');
      button.setAttribute(GUIDED_ACTION_ATTR, action);
      button.textContent = label;
      applyStyle(button, BUTTON_STYLE);
      button.addEventListener('click', (event) => {
        try {
          event.stopPropagation();
        } catch {
          /* ignore */
        }
        try {
          onClick();
        } catch {
          /* a throwing handler must not leave the page with a dead button */
        }
      });
      return button;
    } catch {
      return null;
    }
  };

  /** Replace the action row wholesale. Used by both terminal states. */
  const setActions = (buttons: Array<HTMLElement | null>): void => {
    try {
      actions?.remove();
      actions = null;
      const row = doc.createElement('div');
      applyStyle(row, ACTIONS_STYLE);
      for (const b of buttons) if (b) row.appendChild(b);
      root?.appendChild(row);
      actions = row;
    } catch {
      /* ignore */
    }
  };

  /** Put a secondary line (saved path, failure detail) above the actions. */
  const setDetail = (text: string | null): void => {
    try {
      if (!root) return;
      if (!text) {
        detail?.remove();
        detail = null;
        return;
      }
      if (!detail) {
        detail = doc.createElement('p');
        applyStyle(detail, DETAIL_STYLE);
        // Before the action row, which is always last.
        root.insertBefore(detail, actions ?? null);
      }
      detail.textContent = text;
    } catch {
      /* ignore */
    }
  };

  try {
    root = doc.createElement('div');
    // Set BEFORE attaching: there must be no moment where an attached banner
    // is missing the attribute serializeDom strips on.
    root.setAttribute(GUIDED_BANNER_ATTR, GUIDED_BANNER_VALUE);
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
    applyStyle(root, rootStyle(palette));

    counter = doc.createElement('p');
    applyStyle(counter, COUNTER_STYLE);
    root.appendChild(counter);

    const hint = doc.createElement('p');
    hint.textContent = strings.hint;
    applyStyle(hint, HINT_STYLE);
    root.appendChild(hint);
    hintLine = hint;

    actions = doc.createElement('div');
    applyStyle(actions, ACTIONS_STYLE);

    const clipNow = doc.createElement('button');
    clipNow.setAttribute('type', 'button');
    clipNow.setAttribute(GUIDED_ACTION_ATTR, 'clip-now');
    clipNow.textContent = strings.clipNow;
    applyStyle(clipNow, BUTTON_STYLE);
    clipNow.addEventListener('click', () => {
      try {
        handlers.onClipNow();
      } catch {
        /* a throwing handler must not leave the page with a dead button */
      }
    });
    actions.appendChild(clipNow);

    const dismiss = doc.createElement('button');
    dismiss.setAttribute('type', 'button');
    dismiss.setAttribute(GUIDED_ACTION_ATTR, 'dismiss');
    dismiss.textContent = strings.dismiss;
    applyStyle(dismiss, BUTTON_STYLE);
    dismiss.addEventListener('click', () => {
      try {
        handlers.onDismiss();
      } catch {
        /* ditto */
      }
    });
    actions.appendChild(dismiss);

    root.appendChild(actions);
    (doc.body ?? doc.documentElement)?.appendChild(root);
  } catch {
    root = null;
    counter = null;
    actions = null;
    detail = null;
    hintLine = null;
  }

  return {
    setCount(count: number, gapDetected = false): void {
      if (!counter) return;
      try {
        counter.textContent = strings.collecting(count);
      } catch {
        /* ignore */
      }
      // The second line is advice, and which advice is right depends on
      // whether the user has already scrolled past something (LIVE-11).
      if (!hintLine) return;
      try {
        const wanted = gapDetected && strings.gap ? strings.gap : strings.hint;
        if (hintLine.textContent !== wanted) hintLine.textContent = wanted;
      } catch {
        /* ignore */
      }
    },
    setFinalizing(): void {
      if (counter) {
        try {
          counter.textContent = strings.finalizing;
        } catch {
          /* ignore */
        }
      }
      // The actions are gone once the clip is committed: a second press would
      // dispatch a second headless pipeline run for the same clip.
      try {
        actions?.remove();
      } catch {
        /* ignore */
      }
      actions = null;
    },
    setSaved(savedAs: string | null, notice?: string | null): void {
      if (counter) {
        try {
          counter.textContent = strings.saved;
        } catch {
          /* ignore */
        }
      }
      // The share-page hint is advice for a clip that has not happened yet, so
      // it goes — UNLESS there is something true left to say about the clip
      // that just happened, in which case that line takes its place (LIVE-04).
      try {
        if (notice && hintLine) {
          hintLine.textContent = notice;
        } else {
          hintLine?.remove();
          hintLine = null;
        }
      } catch {
        /* ignore */
      }
      if (!notice) hintLine = null;
      setDetail(savedAs);
      // Click ANYWHERE to dismiss. A success is a receipt, not a decision, so
      // it should not demand aim (DIV-07.1-09: "~3s, or on click").
      try {
        root?.addEventListener('click', () => {
          try {
            handlers.onTerminalDismiss();
          } catch {
            /* ignore */
          }
        });
        if (root) root.style.setProperty('cursor', 'pointer', 'important');
      } catch {
        /* ignore */
      }
      setActions([]);
    },
    setFailed(
      failureDetail: string | null,
      options?: { headline?: string | null; retry?: boolean },
    ): void {
      const headline = options?.headline;
      const offerRetry = options?.retry !== false;
      if (counter) {
        try {
          counter.textContent = headline || strings.failed;
        } catch {
          /* ignore */
        }
      }
      // The capture advice goes, exactly as it does on success (quick-260906-g46).
      //
      // It used to stay, on the theory that a failed clip is when the
      // share-page route is worth knowing about. Live UAT on 2026-09-06
      // disproved that in three screenshots: the line "Share pages always clip
      // completely — create a share link and clip that page" sat directly under
      // "A requested file or directory could not be found…" and under "Vault
      // access was not available…", on ordinary chatgpt.com/c/ and
      // gemini.google.com/app/ URLs. Those failures have nothing to do with
      // share pages, and the advice is about a clip that has not happened yet —
      // so it read as an answer to a question the user had not asked, printed
      // next to the answer to the one they had.
      //
      // The failure detail is the second line that belongs here. If a failure
      // ever IS share-specific, that sentence belongs in the detail string the
      // producer builds: the banner does not know why the save failed, so it
      // cannot decide when the hint is relevant.
      try {
        hintLine?.remove();
      } catch {
        /* ignore */
      }
      hintLine = null;
      setDetail(failureDetail);
      // Retry first (it is the likely intent), dismiss second. There is
      // deliberately no auto-dismiss: a failure the user never saw is a silent
      // failure, which is the defect this state exists to close.
      //
      // quick-260906-gej — one outcome withdraws Retry (see `offerRetry`).
      // Dismiss is ALWAYS offered: this state never retires itself, so
      // dropping both buttons would leave a banner the user cannot clear.
      setActions([
        ...(offerRetry
          ? [makeButton('retry', strings.retry, () => handlers.onRetry())]
          : []),
        makeButton('dismiss', strings.dismiss, () =>
          handlers.onTerminalDismiss(),
        ),
      ]);
    },
    destroy(): void {
      try {
        root?.remove();
      } catch {
        /* ignore */
      }
      root = null;
      counter = null;
      actions = null;
      detail = null;
      hintLine = null;
    },
    element(): Element | null {
      return root;
    },
  };
}
