// entrypoints/options/store.ts
// SEPARATE from popup store (different React app). Holds transient UI state
// for the Options page only — option values themselves live in chrome.storage
// via the src/lib/options/* helpers (general.ts, privacy.ts) and IDB via
// src/lib/vault/store.ts.
//
// Plan-06 ships an empty placeholder; plans 07-09 add Templates/SiteRules/
// Destinations selection state here as needed.

import { create } from 'zustand';

interface OptionsStore {
  /** Reserved — plans 07-09 extend this slice. Empty in plan-06. */
  _placeholder: null;
}

export const useOptionsStore = create<OptionsStore>(() => ({ _placeholder: null }));
