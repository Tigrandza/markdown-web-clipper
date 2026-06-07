// entrypoints/popup/storeContext.tsx
//
// quick-260519-p8a Task 1: the ClipperStore is no longer a hard-imported
// singleton in the editor surface. The editor (SharedEditorCore +
// FrontmatterSection / StatusLine / TokenFooter) now reads whichever store
// instance the *surface* provides:
//   - the popup wraps SharedEditorCore in <ClipperStoreProvider store={popup
//     singleton}> (behavior byte-equivalent to the prior hard import).
//   - the new full-tab edit page wraps it in a provider bound to an ISOLATED
//     createClipperStore() instance hydrated from the session handoff.
//
// Drop-in compatibility is the hard requirement: every existing call site
// uses `useClipperStore(selector)` AND EditTab's CodeMirror lazy-mount effect
// calls `useClipperStore.getState()` / `.getState().setMdDraft(...)`
// imperatively. So the exported `useClipperStore` here is a context-aware
// hook with the SAME signatures plus `.getState` / `.setState` statics that
// resolve against the nearest Provider's store via a module ref.
//
// The module ref is safe here: the popup and the edit page are different
// documents/processes — only ONE ClipperStoreProvider is ever mounted per
// document, so the "current store" the statics resolve is unambiguous within
// a given page. (Same single-Provider-per-document assumption the plan's
// interface note records for the module-scoped _yamlDebounceId.)

import { createContext, useContext, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { useClipperStore as popupSingletonStore } from './store';
import type { ClipperStoreApi } from './store';

// Default = the popup singleton. The popup renders BOTH the editor surface
// (SharedEditorCore, wrapped by EditTab's Provider) AND ClipTab — and ClipTab
// transitively renders FrontmatterSection / StatusLine / TokenFooter, which
// (per Task 1) now read this context-aware `useClipperStore`. ClipTab is NOT
// wrapped in a ClipperStoreProvider (App.tsx is untouched), so without a
// default these components would crash on popup load. Defaulting the context
// to the popup singleton makes the no-Provider case byte-equivalent to the
// pre-260519-p8a hard import `import { useClipperStore } from '../store'`
// (SAME singleton instance), while a Provider (popup EditTab → singleton;
// edit page → isolated createClipperStore()) still overrides it for its
// subtree. This is the canonical zustand-context "default store" pattern.
const ClipperStoreContext = createContext<ClipperStoreApi>(popupSingletonStore);

// Module ref to the store api of the nearest mounted Provider. Set on render
// by ClipperStoreProvider so the imperative `.getState`/`.setState` statics
// (used inside SharedEditorCore's CodeMirror updateListener / initial-doc
// read) resolve against the surface-provided store WITHOUT needing a hook
// (those calls happen inside a non-React async closure). Defaults to the
// popup singleton so an imperative call on the popup's ClipTab path (no
// Provider) is byte-equivalent to the old direct `useClipperStore.getState()`.
let _currentStore: ClipperStoreApi = popupSingletonStore;

export function ClipperStoreProvider({
  store,
  children,
}: {
  store: ClipperStoreApi;
  children: ReactNode;
}) {
  // Bind the module ref synchronously during render so the lazy-mount effect
  // (which runs after first paint) and any imperative getState() see THIS
  // surface's store.
  _currentStore = store;
  return (
    <ClipperStoreContext.Provider value={store}>
      {children}
    </ClipperStoreContext.Provider>
  );
}

function resolveStore(): ClipperStoreApi {
  // Always non-null: _currentStore defaults to the popup singleton and is
  // re-bound by the nearest ClipperStoreProvider on render.
  return _currentStore;
}

type StoreState = ReturnType<ClipperStoreApi['getState']>;

/**
 * Context-aware drop-in replacement for the old
 * `import { useClipperStore } from '../store'` singleton hook.
 *
 * - `useClipperStore(selector)` → `selector(state)` from the nearest
 *   Provider's store, or the popup singleton when no Provider is mounted
 *   (subscribes via zustand's `useStore`).
 * - `useClipperStore.getState()` / `.setState(...)` → imperative accessors
 *   that resolve the nearest Provider's store via the module ref (popup
 *   singleton by default). These preserve the exact call shape
 *   SharedEditorCore's CodeMirror effect relied on.
 */
function useClipperStoreHook<T>(selector: (state: StoreState) => T): T {
  // Context defaults to the popup singleton (createContext default) and is
  // overridden by the nearest ClipperStoreProvider — so this is always a
  // valid store api, byte-equivalent to the old direct singleton import on
  // the popup's no-Provider ClipTab path.
  const store = useContext(ClipperStoreContext);
  return useStore(store, selector);
}

export const useClipperStore = useClipperStoreHook as typeof useClipperStoreHook & {
  getState: ClipperStoreApi['getState'];
  setState: ClipperStoreApi['setState'];
};

useClipperStore.getState = (() => resolveStore().getState()) as ClipperStoreApi['getState'];
useClipperStore.setState = ((...args: Parameters<ClipperStoreApi['setState']>) =>
  resolveStore().setState(...args)) as ClipperStoreApi['setState'];
