// entrypoints/popup/components/ReviewPromptBanner.tsx
//
// Phase 7 plan 07-02 — post-clip Chrome Web Store review prompt
// (REQ-REVIEW-01 / D-37..D-42).
//
// Visibility contract (quick-260928-u9o; supersedes D-37's 5th clip and
// D-40's "no remind me later"). The state comes from getReviewPromptState(),
// the same due-state the in-page card after headless clips reads:
//   1. below threshold (10)   -> hidden
//   2. due                    -> shown on EVERY popup open until a button is
//                               clicked. Ask 1 offers Rate + Not now; from
//                               ask 2 on, "Never ask again" is offered too
//   3. "Not now"              -> hidden until 20 more successful clips
//   4. Rate or Never          -> hidden forever (dismissedForever flag)
//   5. dev / e2e build        -> hidden unless the storage override is set
//                               (D-42 — never solicit off a non-prod build)
//
// Styling (UI-SPEC §Color "Explicitly NOT" list): this is an honest,
// non-incentivized ask, NOT a sell. The primary button is the plain ink
// button (`variant="default"`); "Not now" and the opt-out are ghost buttons. The alert uses
// the neutral `default` variant — never `warn`/`destructive`, and never any
// of the reserved 10%-palette accent treatments. A grep
// gate in the plan's acceptance criteria enforces the palette restraint over
// this whole file, comments included.
//
// CWS policy (Pitfall 3 / D-39): there is deliberately NO satisfaction fork.
// We do not ask "are you enjoying Clipper?" and route unhappy users to a
// feedback form while sending happy ones to the store — that is review
// gating and it is a policy violation. Every user sees the same single
// honest link, a "Not now", and (from the second ask) a permanent opt-out.
//
// Placement: a DISTINCT row above the tab content in App.tsx. It is
// intentionally outside the popup's slot-3 alert mutex
// (CloudSync > Obsidian > Frontmatter) and unrelated to the Phase 5
// welcome/feedback surfaces — see the UI-SPEC alert-mutex note.
//
// Pattern: early-return null when the condition is unmet so the parent can
// mount it unconditionally.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { browser } from 'wxt/browser';
import { Star } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  dismissReviewForever,
  getReviewPromptState,
  reviewUrl,
  snoozeReview,
} from '@/lib/review/counter';
// quick-260809-skf: the popup SINGLETON store, the same module-level instance
// App.tsx imports — NOT '../storeContext'. This banner mounts outside any
// ClipperStoreProvider, so importing the singleton directly makes the shared
// identity provable at module level instead of dependent on which provider
// happens to be mounted. App reads the same slice to size the popup.
import { useClipperStore } from '../store';
import { reviewRateMessageKey } from '@/lib/review/listing';

export function ReviewPromptBanner(): ReactElement | null {
  // quick-260809-skf: visibility is a SHARED store value, not local useState.
  // The popup root reads it to grow while this banner renders; two independent
  // reads would desync on dismiss (tall popup, no banner).
  const show = useClipperStore((s) => s.reviewBannerVisible);
  const setShow = useClipperStore((s) => s.setReviewBannerVisible);
  // quick-260809-w9a: the banner also publishes its OWN box height, which is
  // what the popup grows by.
  const setHeight = useClipperStore((s) => s.setReviewBannerHeight);
  const bannerRef = useRef<HTMLDivElement | null>(null);
  const lastPublishedRef = useRef<number | null>(null);
  const [count, setCount] = useState(0);
  // quick-260928-u9o: "Never ask again" is offered from the second ask on.
  const [offerNever, setOfferNever] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Re-evaluated on every popup mount, which IS the persistence model:
    // the popup is destroyed on close, so each open re-reads the due-state
    // from chrome.storage.local. One read returns the count too.
    void (async () => {
      const state = await getReviewPromptState();
      if (cancelled) return;
      if (!state.due) {
        // quick-260809-skf: resolve the hidden branch EXPLICITLY. The store is
        // a module singleton whose value survives remounts, so a silent early
        // return could leave a stale `true` sizing the popup with no banner.
        setShow(false);
        return;
      }
      setCount(state.count);
      setOfferNever(state.offerNever);
      setShow(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [setShow]);

  // quick-260809-w9a — publish this banner's own laid-out height so the popup
  // can grow by exactly it. Declared ABOVE the early return below so hook
  // order stays unconditional across the hidden/visible flip.
  //
  // useLayoutEffect, not useEffect: the measurement must land before the
  // browser paints, or the popup would visibly flash at the at-rest height on
  // every open past the threshold.
  //
  // ACYCLIC BY CONSTRUCTION — the two guards from the plan's DoS note:
  //   1. The Alert is `shrink-0` in the popup's flex column, so growing the
  //      popup cannot feed back into the banner's own height. Without it the
  //      tab column could compress the banner, shrinking the popup, which
  //      compresses it further.
  //   2. The publisher dedupes against the last published integer, so even a
  //      resize storm settles after one write.
  // It also measures ONLY its own element — never an ancestor, never #root —
  // so the value it writes is independent of the height that value produces.
  useLayoutEffect(() => {
    const el = bannerRef.current;
    if (!el) {
      // Hidden: forget the last measurement so the next mount republishes
      // rather than being deduped away, and report nothing to add.
      lastPublishedRef.current = null;
      setHeight(0);
      return;
    }
    const publish = (): void => {
      const next = Math.ceil(el.getBoundingClientRect().height);
      if (next === lastPublishedRef.current) return;
      lastPublishedRef.current = next;
      setHeight(next);
    };
    publish();
    // happy-dom (unit env) has no layout engine and may not define
    // ResizeObserver at all; the immediate publish above already ran, so
    // skipping the observer degrades to a single 0 measurement and throws
    // nothing.
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => {
      ro.disconnect();
    };
  }, [show, setHeight]);

  if (!show) return null;

  async function handleRate(): Promise<void> {
    // Hide immediately — the user acted on the ask. The dismiss flag is set
    // too, so the banner does not come back on the next open (D-39: "rated"
    // is a terminal state, same as the explicit opt-out). Clearing the shared
    // slice first is also what shrinks the popup back to 460px on the spot.
    setShow(false);
    await dismissReviewForever();
    await browser.tabs.create({ url: reviewUrl() });
  }

  async function handleNotNow(): Promise<void> {
    // quick-260928-u9o (LD-3) — not an opt-out: the ask returns after 20
    // more successful clips.
    setShow(false);
    await snoozeReview();
  }

  async function handleDismiss(): Promise<void> {
    setShow(false);
    await dismissReviewForever();
  }

  return (
    <Alert
      ref={bannerRef}
      variant="default"
      data-testid="review-prompt-banner"
      // quick-260809-w9a: `shrink-0` is load-bearing, not cosmetic — see the
      // acyclic-measurement note on the layout effect above.
      className="rounded-none border-x-0 border-t-0 p-3 space-y-2 shrink-0"
    >
      <Star className="h-3.5 w-3.5" />
      <AlertDescription data-testid="review-prompt-body">
        {chrome.i18n.getMessage('review_banner_body', [String(count)])}
      </AlertDescription>
      {/* quick-260809-w9a — the actions are STACKED, one full-width row each.
          They used to sit side by side, which clipped the opt-out 39px off the
          popup's right edge (second manual UAT round). The cause is a layout
          fact, not a copy-length one: the Button cva base carries
          `whitespace-nowrap`, the Alert's content column is only 248px wide
          (300 − p-3 both sides − the cva's `[&>svg~*]:pl-7` icon indent), and
          `flex-1` cannot rescue the primary because a flex item's default
          `min-width: auto` resolves to min-content — the full nowrap label. Two
          labels plus a gap exceed 248px in every one of the 16 shipped locales,
          so shortening a translation would not have fixed it.
          No `pt` here: the Alert's `space-y-2` already sets the rhythm. */}
      <div className="flex flex-col gap-1.5">
        <Button
          size="sm"
          variant="default"
          // w9a wrap-safe overrides: undo the cva's `whitespace-nowrap` and its
          // fixed `h-8`, keeping 32px as a MINIMUM, so a long translation wraps
          // to a second line INSIDE the button instead of over the popup edge.
          className="w-full whitespace-normal h-auto min-h-8 py-1.5 leading-tight"
          data-testid="review-prompt-rate"
          onClick={() => {
            void handleRate();
          }}
        >
          {chrome.i18n.getMessage(reviewRateMessageKey())}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          // Same w9a wrap-safe overrides as the other two actions.
          className="w-full whitespace-normal h-auto min-h-8 py-1.5 leading-tight"
          data-testid="review-prompt-not-now"
          onClick={() => {
            void handleNotNow();
          }}
        >
          {chrome.i18n.getMessage('review_banner_not_now')}
        </Button>
        {offerNever && (
          <Button
            size="sm"
            variant="ghost"
            className="w-full whitespace-normal h-auto min-h-8 py-1.5 leading-tight text-muted-foreground"
            data-testid="review-prompt-dismiss"
            onClick={() => {
              void handleDismiss();
            }}
          >
            {chrome.i18n.getMessage('review_banner_dismiss')}
          </Button>
        )}
      </div>
    </Alert>
  );
}
