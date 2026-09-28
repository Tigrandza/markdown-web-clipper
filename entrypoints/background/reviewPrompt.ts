// entrypoints/background/reviewPrompt.ts
//
// quick-260928-u9o — the service-worker side of the Chrome Web Store review ask.
//
// Before this module, only popup clips called recordSuccessfulClip(). Every
// headless clip (Alt+Shift+C, Alt+Shift+X, Alt+Shift+M, the right-click menu,
// guided AI-chat finalize) skipped it, so a user who clips only by shortcut
// was never counted, and would never have seen the popup banner anyway.
//
// This file is the ONE place the SW counts a headless clip, and the one place
// it offers the in-page review card. Callers:
//   - runClipPipeline's single ok exit (contextMenus.ts), which covers
//     clip_default, clip_selection, clip-page, copy-selection, save-selection
//     and GUIDED_CLIP_FINALIZE;
//   - commands.ts copy_default, after the offscreen document confirmed the copy;
//   - index.ts, for REVIEW_CARD_ACTION (the card's buttons).
//
// State lives in chrome.storage.local only (src/lib/review/counter.ts). No
// page data is read or logged here.

import {
  dismissReviewForever,
  getReviewPromptState,
  recordSuccessfulClip,
  reviewUrl,
  snoozeReview,
} from '@/lib/review/counter';
import type { ReviewCardAction } from '@/lib/messages/types';

/**
 * Count one successful headless clip toward the review ask (LD-1), then offer
 * the in-page card if that made the ask due, or it already was (LD-4). Doing
 * both here keeps "count, then maybe ask" in one place, so the 10th clip
 * itself shows the card.
 *
 * Never throws. GUIDED_CLIP_FINALIZE turns any throw out of runClipPipeline
 * into a failure banner, and a clip that already reached its destination must
 * not be reported as failed because a counter write or a card offer went wrong.
 *
 * `tabId` is the tab the clip came from — where the card is shown.
 */
export async function recordHeadlessClipSuccess(tabId: number): Promise<void> {
  try {
    await recordSuccessfulClip();
  } catch (err) {
    // Structural only: the error text, never page data.
    console.warn(
      '[reviewPrompt] could not record a successful clip:',
      err instanceof Error ? err.message : String(err),
    );
    return;
  }
  await offerReviewCardIfDue(tabId);
}

/**
 * Ask the tab's top-frame content script to show the review card, when the
 * ask is due. Never throws.
 *
 * Delivery is NOT awaited. GUIDED_CLIP_FINALIZE waits on runClipPipeline's
 * return before it answers the content script, and a receiver that never
 * answers (or a tab that closed) must not stall that reply. The rejection is
 * swallowed; a synchronous throw is caught too.
 */
export async function offerReviewCardIfDue(tabId: number): Promise<void> {
  try {
    const state = await getReviewPromptState();
    if (!state.due) return;
    try {
      const pending = browser.tabs.sendMessage(
        tabId,
        { type: 'SHOW_REVIEW_CARD', count: state.count, offerNever: state.offerNever },
        { frameId: 0 },
      ) as unknown as Promise<unknown> | undefined;
      void pending?.then?.(
        () => {},
        () => {},
      );
    } catch {
      /* no receiver / tab gone: the popup banner still carries the ask */
    }
  } catch (err) {
    console.warn(
      '[reviewPrompt] could not offer the review card:',
      err instanceof Error ? err.message : String(err),
    );
  }
}

/** The sender shape this handler reads. A subset of runtime.MessageSender. */
interface ReviewCardSender {
  tab?: { id?: number };
}

/**
 * The SW side of the in-page card's buttons (REVIEW_CARD_ACTION).
 *
 * The card lives in an untrusted page, so nothing it says is taken on trust
 * (T-u9o-02). On top of index.ts's sender.id gate and the `.strict()` schema:
 *   - the sender must be a tab (a content script), not another extension page;
 *   - the ask must be due RIGHT NOW, re-read from storage here;
 *   - 'never' is accepted only when "Never ask again" is on offer (ask 2+);
 *   - the Rate URL always comes from reviewUrl() (the hardcoded published
 *     listing), never from the message.
 * Anything else answers {ok:false} and writes nothing.
 */
export async function handleReviewCardAction(
  action: ReviewCardAction,
  sender: ReviewCardSender,
): Promise<{ ok: boolean }> {
  try {
    if (typeof sender?.tab?.id !== 'number') return { ok: false };
    const state = await getReviewPromptState();
    if (!state.due) return { ok: false };
    switch (action) {
      case 'rate':
        await dismissReviewForever();
        await browser.tabs.create({ url: reviewUrl() });
        return { ok: true };
      case 'not-now':
        await snoozeReview();
        return { ok: true };
      case 'never':
        if (!state.offerNever) return { ok: false };
        await dismissReviewForever();
        return { ok: true };
      default:
        return { ok: false };
    }
  } catch (err) {
    console.warn(
      '[reviewPrompt] review card action failed:',
      err instanceof Error ? err.message : String(err),
    );
    return { ok: false };
  }
}
