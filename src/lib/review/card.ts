// src/lib/review/card.ts
//
// quick-260928-u9o (LD-4) — the in-page review card.
//
// WHAT IT IS:
//   A small corner card the content script shows after a successful HEADLESS
//   clip (keyboard shortcut, right-click menu, guided finalize) while the
//   Chrome Web Store review ask is due. It carries the same ask as the popup
//   banner — "Rate on Chrome Web Store", "Not now", and from the second ask
//   "Never ask again" — for users who clip only by shortcut and so never see
//   the popup at all.
//
// PURE DOM, NO browser.* IMPORT:
//   Same reasoning as the guided banner (src/lib/site-rules/capture/banner.ts):
//   it renders inside an untrusted page, and six elements do not need React.
//   It also never touches storage. The service worker owns every state write;
//   a button click only reports the chosen action through `onAction`, and the
//   content script forwards that to the SW, which re-checks the due-state
//   before it writes anything (T-u9o-02).
//
// banner.ts's THREE HARD RULES apply here too:
//
//   1. `data-clipper-ui="review-card"` is set BEFORE the host is attached, so
//      serializeDom strips it from every capture and there is no window in
//      which an attached card lacks it (T-u9o-03). The content also sits in a
//      shadow root, which clone/outerHTML never serialize.
//   2. No markup strings, ever. Every string reaches the DOM through
//      `textContent`.
//   3. Idempotent. `showReviewCard` removes any card already in the document
//      first, so two cards never stack.
//
// PLUS TWO OF ITS OWN:
//
//   4. Only trusted clicks count (T-u9o-01). Page script can reach an OPEN
//      shadow root and call `.click()`, but that event is not trusted, so it
//      does nothing.
//   5. Fading away is NOT "Not now" (LD-4). The card removes itself after a
//      delay without calling `onAction`, so the ask stays due and comes back
//      after the next headless clip.
//
// PLACEMENT: top-right on purpose. The guided banner owns bottom-right, and a
// guided finalize can show both at once.

import {
  applyStyle,
  DARK_PALETTE,
  LIGHT_PALETTE,
  prefersDark,
  SHADOW,
  type BannerPalette,
  type Style,
} from '@/lib/site-rules/capture/banner';

/** The attribute/value pair `serializeDom` strips from every capture. */
export const REVIEW_CARD_ATTR = 'data-clipper-ui';
export const REVIEW_CARD_VALUE = 'review-card';
export const REVIEW_CARD_SELECTOR = `[${REVIEW_CARD_ATTR}="${REVIEW_CARD_VALUE}"]`;

/** Marks each action button with its action, for tests and e2e. */
export const REVIEW_ACTION_ATTR = 'data-clipper-review-action';

export type ReviewCardAction = 'rate' | 'not-now' | 'never';

export interface ReviewCardStrings {
  /** The resolved review_banner_body copy, count already substituted. */
  body: string;
  /** review_banner_rate. */
  rate: string;
  /** review_banner_not_now. */
  notNow: string;
  /** review_banner_dismiss ("Never ask again"). */
  never: string;
}

export interface ReviewCardOptions {
  /** The running clip total. The body copy already contains it. */
  count: number;
  /** Offer "Never ask again" (the second ask onward). */
  offerNever: boolean;
  strings: ReviewCardStrings;
  /** Called once with the chosen action, after the card is removed. */
  onAction: (action: ReviewCardAction) => void;
  /** Auto-remove delay. Default 15000 ms. */
  fadeMs?: number;
  /** Ignore clicks that are not trusted. Default true; tests turn it off. */
  requireTrusted?: boolean;
}

const DEFAULT_FADE_MS = 15_000;

function hostStyle(p: BannerPalette): Style {
  return {
    position: 'fixed',
    top: '16px',
    right: '16px',
    left: 'auto',
    bottom: 'auto',
    'z-index': '2147483647',
    'max-width': '320px',
    width: 'auto',
    margin: '0',
    padding: '12px 16px',
    'border-radius': '10px',
    border: `1px solid ${p.border}`,
    background: p.surface,
    color: p.text,
    'box-shadow': SHADOW,
    font: '13px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif',
    'text-align': 'left',
    direction: 'ltr',
    display: 'block',
    opacity: '1',
    visibility: 'visible',
  };
}

const BODY_STYLE: Style = { margin: '0', 'word-break': 'break-word' };
const ACTIONS_STYLE: Style = {
  display: 'flex',
  'flex-direction': 'column',
  gap: '6px',
};

/**
 * The Rate button is the card's one primary action, drawn like the popup's
 * default Button: solid ink with light text. In a dark host it inverts, so it
 * stays the strongest element on the card either way. The page's own buttons
 * can't bleed in: every property is inline on an element inside the shadow root.
 */
function primaryColors(p: BannerPalette): { fill: string; text: string } {
  return p === DARK_PALETTE
    ? { fill: '#f5f5f4', text: '#1c1917' }
    : { fill: '#1c1917', text: '#fafaf9' };
}

function buttonStyle(p: BannerPalette, primary: boolean): Style {
  const ink = primaryColors(p);
  return {
    font: 'inherit',
    'font-weight': primary ? '500' : 'inherit',
    padding: '6px 10px',
    'border-radius': '6px',
    border: `1px solid ${primary ? ink.fill : p.buttonBorder}`,
    background: primary ? ink.fill : 'transparent',
    color: primary ? ink.text : 'inherit',
    cursor: 'pointer',
    'text-align': 'center',
    'white-space': 'normal',
    opacity: primary ? '1' : '0.85',
  };
}

const HEADER_STYLE: Style = {
  display: 'flex',
  'align-items': 'flex-start',
  gap: '10px',
  margin: '0 0 12px',
};

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * The Clipper mark (landing/favicon.svg), built node by node. Inline rather
 * than an <img> of the packaged icon: loading chrome-extension:// URLs into a
 * page needs web_accessible_resources, which would also let any site detect
 * that Clipper is installed. createElementNS keeps rule 2 (no innerHTML).
 */
function createBrandMark(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 128 128');
  svg.setAttribute('width', '28');
  svg.setAttribute('height', '28');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.style.setProperty('flex', 'none', 'important');
  svg.style.setProperty('display', 'block', 'important');
  const rect = doc.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('width', '128');
  rect.setAttribute('height', '128');
  rect.setAttribute('rx', '24');
  rect.setAttribute('fill', '#0d0d0b');
  svg.appendChild(rect);
  for (const d of ['M30 92 V44 L52 70 L74 44 V92', 'M97 40 V84 M84 71 L97 86 L110 71']) {
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', '#f5f2ea');
    path.setAttribute('stroke-width', '11');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
  }
  return svg;
}

/** Remove every review card currently in `doc`. The idempotency primitive. */
export function removeReviewCards(doc: Document): void {
  try {
    doc.querySelectorAll(REVIEW_CARD_SELECTOR).forEach((el) => el.remove());
  } catch {
    /* ignore */
  }
}

/**
 * Build and attach the card. Any card already in `doc` is removed first.
 *
 * Never throws: a hostile page must degrade to "no card", never break the
 * content script that just finished a clip.
 */
export function showReviewCard(doc: Document, options: ReviewCardOptions): void {
  removeReviewCards(doc);
  const requireTrusted = options.requireTrusted !== false;
  const fadeMs =
    typeof options.fadeMs === 'number' && options.fadeMs > 0
      ? options.fadeMs
      : DEFAULT_FADE_MS;

  let host: HTMLElement | null = null;
  let fadeTimer: ReturnType<typeof setTimeout> | null = null;
  let done = false;

  const clearFade = (): void => {
    if (fadeTimer !== null) {
      clearTimeout(fadeTimer);
      fadeTimer = null;
    }
  };
  const remove = (): void => {
    done = true;
    clearFade();
    try {
      host?.remove();
    } catch {
      /* ignore */
    }
  };
  const startFade = (): void => {
    clearFade();
    if (done) return;
    // Fading is NOT a "Not now": no onAction here (LD-4).
    fadeTimer = setTimeout(remove, fadeMs);
  };

  try {
    const palette = prefersDark(doc) ? DARK_PALETTE : LIGHT_PALETTE;

    host = doc.createElement('div');
    // Rule 1: the strip attribute goes on FIRST, before anything else and
    // long before the host is attached.
    host.setAttribute(REVIEW_CARD_ATTR, REVIEW_CARD_VALUE);
    host.setAttribute('role', 'status');
    host.setAttribute('aria-live', 'polite');
    applyStyle(host, hostStyle(palette));

    // OPEN on purpose: Playwright can only reach open roots, and a closed
    // root would not stop page script anyway (it can hook attachShadow).
    // Rule 4 is what keeps page script from acting on the card.
    const root = host.attachShadow({ mode: 'open' });

    const header = doc.createElement('div');
    applyStyle(header, HEADER_STYLE);
    header.appendChild(createBrandMark(doc));
    const body = doc.createElement('p');
    applyStyle(body, BODY_STYLE);
    body.textContent = options.strings.body;
    header.appendChild(body);
    root.appendChild(header);

    const actions = doc.createElement('div');
    applyStyle(actions, ACTIONS_STYLE);
    root.appendChild(actions);

    const entries: Array<[ReviewCardAction, string]> = [
      ['rate', options.strings.rate],
      ['not-now', options.strings.notNow],
    ];
    if (options.offerNever) entries.push(['never', options.strings.never]);

    for (const [action, label] of entries) {
      const btn = doc.createElement('button');
      btn.setAttribute('type', 'button');
      btn.setAttribute(REVIEW_ACTION_ATTR, action);
      applyStyle(btn, buttonStyle(palette, action === 'rate'));
      btn.textContent = label;
      btn.addEventListener('click', (event) => {
        // Rule 4: a synthetic click from page script is ignored.
        if (requireTrusted && !event.isTrusted) return;
        if (done) return;
        remove();
        try {
          options.onAction(action);
        } catch {
          /* the card is gone either way */
        }
      });
      actions.appendChild(btn);
    }

    // Hover or keyboard focus holds the card open; leaving restarts the fade.
    host.addEventListener('pointerenter', clearFade);
    host.addEventListener('focusin', clearFade);
    host.addEventListener('pointerleave', startFade);
    host.addEventListener('focusout', startFade);

    (doc.body ?? doc.documentElement).appendChild(host);
    startFade();
  } catch {
    remove();
  }
}
