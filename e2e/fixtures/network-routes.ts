// e2e/fixtures/network-routes.ts
//
// Playwright `context.route()`-based network interception for the
// third-party HTTP boundaries the extension talks to (image fetches and
// any future opt-in network surface).
//
// This is preferable to page-side `globalThis.fetch` monkey-patches for
// tests that prefer to exercise the REAL `fetch` implementation. Playwright's
// route handler runs at the network layer, so headers, redirects,
// abort/timeout semantics, and cors behavior all match production.
//
// Why this is preferable to monkey-patching:
//   - Page-side `globalThis.fetch` wraps don't catch SW-side fetches
//     (SW has its own globalThis), so we needed two different fixtures.
//   - Init scripts run at document-start; if a page is opened before
//     the fixture is installed, the wrap is missed.
//   - Production fetch error semantics (TypeError on network failure,
//     AbortError on signal abort) can't be simulated faithfully via
//     a wrapped function.
//   - Playwright route() applies at the BrowserContext level — every
//     request from every context (popup, options, SW, offscreen)
//     routes through the same handler.
//
// API:
//   await installGitHubRoutes(context, { gistResponse?, userResponse? })
//     — intercepts api.github.com/{gists,user} with configurable per-
//       endpoint responses (default: 201 gist created, 200 valid PAT).
//
// The helper RETURNS a `routes` object whose mutators (e.g.
// `routes.setGistResponse(...)`) reconfigure subsequent matches without
// re-installing. Idempotent within a context — calling twice replaces.

import type { BrowserContext, Route } from '@playwright/test';

export interface RouteResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export interface GitHubRouteOptions {
  /** Default response served on POST /gists (default: 201 created). */
  gistResponse?: RouteResponse;
  /** Default response served on GET /user (default: 200 with gist scope). */
  userResponse?: RouteResponse;
}

export interface GitHubRouteHandle {
  /** Route call log — every intercepted request lands here. */
  calls: Array<{ url: string; method: string; headers: Record<string, string>; body: string | null }>;
  /** Reconfigure the response served for POST /gists. */
  setGistResponse(r: RouteResponse): void;
  /** Reconfigure the response served for GET /user. */
  setUserResponse(r: RouteResponse): void;
  /** Remove the routes from the context (cleanup). */
  unroute(): Promise<void>;
}

const DEFAULT_GIST_RESPONSE: RouteResponse = {
  status: 201,
  body: {
    html_url: 'https://gist.github.com/u/abc123',
    files: { 'tab-1.md': { truncated: false } },
  },
};

const DEFAULT_USER_RESPONSE: RouteResponse = {
  status: 200,
  body: { login: 'mock-user' },
  headers: { 'X-OAuth-Scopes': 'gist' },
};

/**
 * Intercept api.github.com fetches at the network layer. Both page-side
 * (validatePat in popup) and SW-side (createGist in background) routes
 * funnel through the same handler.
 */
export async function installGitHubRoutes(
  context: BrowserContext,
  opts: GitHubRouteOptions = {},
): Promise<GitHubRouteHandle> {
  let gistResp = opts.gistResponse ?? DEFAULT_GIST_RESPONSE;
  let userResp = opts.userResponse ?? DEFAULT_USER_RESPONSE;
  const calls: GitHubRouteHandle['calls'] = [];

  const handler = async (route: Route): Promise<void> => {
    const req = route.request();
    const url = req.url();
    const method = req.method().toUpperCase();
    const body = req.postData();
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(await req.allHeaders())) headers[k] = v;
    calls.push({ url, method, headers, body });

    let resp: RouteResponse;
    if (/\/gists(?:\/|$|\?)/.test(url)) {
      resp = gistResp;
    } else if (/\/user(?:\/|$|\?)/.test(url)) {
      resp = userResp;
    } else {
      // Unknown api.github.com path → 404 with empty body.
      resp = { status: 404, body: { message: 'Not Found' } };
    }
    await route.fulfill({
      status: resp.status,
      headers: { 'content-type': 'application/json', ...(resp.headers ?? {}) },
      body: typeof resp.body === 'string' ? resp.body : JSON.stringify(resp.body),
    });
  };

  await context.route('**/api.github.com/**', handler);

  return {
    calls,
    setGistResponse(r) {
      gistResp = r;
    },
    setUserResponse(r) {
      userResp = r;
    },
    async unroute() {
      await context.unroute('**/api.github.com/**', handler);
    },
  };
}
