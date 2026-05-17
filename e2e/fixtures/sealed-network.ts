// e2e/fixtures/sealed-network.ts
//
// Block all outbound network traffic except an explicit allowlist. Used to
// catch silent-internet-leak regressions: production code that secretly
// fetches a CDN, telemetry endpoint, font file, etc. without going
// through one of our intercept fixtures (e.g. network-routes).
//
// Allowlist (default):
//   - chrome-extension://* — every extension page + module load
//   - file://* — fixture article HTML (tests load these)
//   - data: / blob: — synthesized URLs
//   - about: — about:blank for navigations
//   - localhost / 127.0.0.1 — Playwright's own infra
//
// Anything NOT in the allowlist is route.abort()'d with `failed`. Tests
// that need extra origins (e.g. api.github.com) MUST install the matching
// route handler BEFORE installSealedNetwork — the route handlers register
// first and take precedence.
//
// Usage:
//   await installGitHubRoutes(context);
//   await installSealedNetwork(context, { extraAllow: [/example\.com/] });
//   // any non-allowlisted request now aborts
//
// Reporting:
//   The handle's `aborted` array logs every blocked URL. Specs can assert
//   `expect(handle.aborted).toEqual([])` to enforce zero-leak.

import type { BrowserContext, Route } from '@playwright/test';

export interface SealedNetworkHandle {
  /** Every blocked request URL — for "no internet leak" assertions. */
  aborted: string[];
  /** Tear down the route. */
  unroute(): Promise<void>;
}

export interface SealedNetworkOptions {
  /**
   * Additional URL patterns to allow through (unblocked).
   * Each is a RegExp tested against the full URL.
   */
  extraAllow?: RegExp[];
}

const DEFAULT_ALLOW: RegExp[] = [
  /^chrome-extension:\/\//,
  /^file:\/\//,
  /^data:/,
  /^blob:/,
  /^about:/,
  /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/)/,
];

export async function installSealedNetwork(
  context: BrowserContext,
  opts: SealedNetworkOptions = {},
): Promise<SealedNetworkHandle> {
  const allow = [...DEFAULT_ALLOW, ...(opts.extraAllow ?? [])];
  const aborted: string[] = [];

  const handler = async (route: Route): Promise<void> => {
    const url = route.request().url();
    const allowed = allow.some((re) => re.test(url));
    if (allowed) {
      await route.fallback();
      return;
    }
    aborted.push(url);
    await route.abort('failed');
  };

  // Catch-all matcher; runs AFTER any earlier-registered specific routes
  // (Playwright applies routes in registration order, so per-endpoint
  // intercepts like installGitHubRoutes win).
  await context.route('**/*', handler);

  return {
    aborted,
    async unroute() {
      await context.unroute('**/*', handler);
    },
  };
}
