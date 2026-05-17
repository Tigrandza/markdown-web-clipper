// src/lib/images/trackingFilter.ts
//
// T-IMG-02 mitigation. Defuddle's `<33px` small-image filter
// (RESEARCH §Don't Hand-Roll line 408) catches dimension-based trackers; this
// filter catches DOMAIN-based trackers (D-28's third OR-clause).
//
// The 8-domain baseline is verbatim from RESEARCH line 409. Adding a new
// domain here automatically extends the it.each() coverage in
// __tests__/images/trackingFilter.test.ts.
//
// Match semantics:
//   - Hostname is lowercased before comparison (case-insensitive).
//   - A bare-domain entry (`doubleclick.net`) matches the host exactly OR any
//     subdomain (`www.doubleclick.net`, `ad.doubleclick.net`).
//   - A path-prefix entry (`facebook.com/tr`) matches when host = the bare
//     domain (or its subdomain) AND pathname is exactly the wanted path.
//     This is intentionally narrow: `https://www.facebook.com/users/photo` is
//     NOT a tracker; only the `/tr` beacon endpoint is.
//   - A URL parse failure returns `false` (safe default — never accidentally
//     drop a real image because the URL was malformed; downstream layers
//     will reject malformed URLs in their own way).

export const KNOWN_TRACKER_DOMAINS: readonly string[] = [
  'doubleclick.net',
  'googletagmanager.com',
  'google-analytics.com',
  'facebook.com/tr', // path-prefix beacon endpoint
  'scorecardresearch.com',
  'quantserve.com',
  'krxd.net',
  'demdex.net',
];

export function isTrackingPixel(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname;

  for (const entry of KNOWN_TRACKER_DOMAINS) {
    if (entry.includes('/')) {
      const slashIdx = entry.indexOf('/');
      const domain = entry.slice(0, slashIdx).toLowerCase();
      const wantedPath = entry.slice(slashIdx); // includes leading '/'
      const hostMatches = host === domain || host.endsWith('.' + domain);
      if (hostMatches && path === wantedPath) return true;
    } else {
      const domain = entry.toLowerCase();
      if (host === domain || host.endsWith('.' + domain)) return true;
    }
  }
  return false;
}
