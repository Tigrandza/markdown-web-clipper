// Which store build this is, and which browser-only features it can use.
//
// The build target is the first source of truth. WXT replaces
// `import.meta.env.BROWSER` at build time with the `-b` value ('chrome',
// 'edge', 'firefox', 'safari'), so a Firefox build never ships the Chrome-only
// code paths behind these checks.
//
// The one thing the build cannot tell is Edge running the Chrome zip: Edge
// Add-ons accepts the same package the Chrome Web Store gets, so a 'chrome'
// build asks the browser itself (see `isEdgeRuntime`).
//
// Feature checks are functions, not constants: the folder-picker answer
// depends on the context (an extension page has `window`, the service worker
// does not), and functions keep them stubbable in tests.

export type Store = 'chrome' | 'edge' | 'firefox' | 'safari';

type BrandsNavigator = Navigator & {
  userAgentData?: { brands?: ReadonlyArray<{ brand: string }> };
};

/** The `-b` target this bundle was built for. Unknown or unset → 'chrome'. */
function buildTarget(): Store {
  const target = import.meta.env.BROWSER;
  return target === 'edge' || target === 'firefox' || target === 'safari' ? target : 'chrome';
}

/**
 * True when the browser running this code is Microsoft Edge. Uses User-Agent
 * Client Hints first (Chromium 90+, also in the service worker), then falls
 * back to the `Edg/` token in the UA string.
 */
function isEdgeRuntime(): boolean {
  if (typeof navigator === 'undefined') return false;
  const brands = (navigator as BrandsNavigator).userAgentData?.brands;
  if (brands && brands.length > 0) {
    return brands.some((b) => b.brand === 'Microsoft Edge');
  }
  return / Edg\//.test(navigator.userAgent ?? '');
}

/** The store this install came from. A 'chrome' build reports 'edge' inside Edge. */
export function store(): Store {
  const target = buildTarget();
  if (target === 'chrome' && isEdgeRuntime()) return 'edge';
  return target;
}

function isChromiumBuild(): boolean {
  const target = buildTarget();
  return target === 'chrome' || target === 'edge';
}

/** `chrome.offscreen` (DOM parsing for Defuddle). Chromium only. */
export function hasOffscreen(): boolean {
  return isChromiumBuild();
}

/**
 * `window.showDirectoryPicker` (the FSA vault destination). Chromium only,
 * and even there a browser can turn it off (Brave does by default), so an
 * extension page checks for the real function. The service worker never has
 * the picker; there this answers for the browser, not the context.
 */
export function hasFolderPicker(): boolean {
  if (!isChromiumBuild()) return false;
  if (typeof window === 'undefined') return true;
  return typeof (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}
