// quick-261030-f39 (P1 Edge) — which store listing a review ask points at.
//
// The one place that decides it, so the button's label and the page it opens
// can never disagree. Chosen by WHICH published id is running, not by which
// browser: someone on Edge who installed from the Chrome Web Store runs the
// CWS id and reviews the CWS listing they actually installed. That is why this
// does not use `store()` from `@/lib/platform`, which answers 'edge' for any
// Chrome build running inside Edge.
//
// quick-261031-3nw (P2 Firefox): the Firefox add-on id selects the AMO
// listing, but only once the AMO slug is known (src/lib/storeIds.ts).
//
// No storage or messaging here, so the content script can import it cheaply.

import {
  AMO_SLUG,
  EDGE_EXTENSION_ID,
  FIREFOX_ADDON_ID,
  isAssignedAmoSlug,
  isAssignedExtensionId,
} from '@/lib/storeIds';

export type ReviewListing = 'chrome' | 'edge' | 'firefox';

/** The listing for the running published id; everything else is 'chrome'. */
export function reviewListing(): ReviewListing {
  try {
    const id = chrome.runtime.id;
    if (isAssignedExtensionId(EDGE_EXTENSION_ID) && id === EDGE_EXTENSION_ID) {
      return 'edge';
    }
    if (isAssignedAmoSlug(AMO_SLUG) && id === FIREFOX_ADDON_ID) {
      return 'firefox';
    }
  } catch {
    // No runtime (tests / tooling): fall through to the CWS listing.
  }
  return 'chrome';
}

const RATE_MESSAGE_KEYS = {
  chrome: 'review_banner_rate',
  edge: 'review_banner_rate_edge',
  firefox: 'review_banner_rate_firefox',
} as const;

/** `_locales` key for the "Rate on <store>" button. */
export function reviewRateMessageKey(): (typeof RATE_MESSAGE_KEYS)[ReviewListing] {
  return RATE_MESSAGE_KEYS[reviewListing()];
}
