// src/lib/vault/featureCheck.ts
//
// D-04 (CONTEXT.md): the FSA destination is hidden entirely on Chrome <122.
// The feature check is the locked predicate `'requestPermission' in
// FileSystemHandle.prototype`.
//
// Reframing 2 (RESEARCH lines 116-120): this predicate detects FSA *presence*
// (Chrome 86+, when FSA shipped), NOT persistent permissions specifically.
// The Chrome 122 persistent-permissions UX is purely a Chrome-side change
// with no separate API surface. Sub-122 false-positives (the predicate
// returns true on Chrome 86-121, where persistent permissions don't exist)
// are acceptable — STATE.md / PROJECT.md set Chrome 122+ as the minimum
// supported version, so 86-121 users are out of scope. They would see the
// Vault icon and get the legacy re-prompt-every-tab-close behavior; that's a
// degraded UX we accept rather than gate behind UA-sniffing.

//
// P2 Firefox (quick-261031-3nw): this is also the "is the folder vault
// offered at all" check for every surface (popup button, Options, default
// destination). Firefox has FileSystemHandle (for
// OPFS) but no showDirectoryPicker, so the Firefox build answers false by
// build target. Chrome keeps the feature test unchanged. P3: Safari is the
// same (FileSystemHandle exists for OPFS, no picker).
export function isFsaPersistentSupported(): boolean {
  if (import.meta.env.FIREFOX || import.meta.env.SAFARI) return false;
  return (
    typeof FileSystemHandle !== 'undefined' &&
    'requestPermission' in FileSystemHandle.prototype
  );
}
