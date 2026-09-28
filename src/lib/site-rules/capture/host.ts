// src/lib/site-rules/capture/host.ts
//
// One host-normalization function, shared by every allow-list in this
// directory.
//
// It lives in its own module rather than in `index.ts` because `guided.ts`
// needs it and `index.ts` re-exports `guided.ts` — importing it from there
// would make the two modules mutually dependent, and `index.ts` builds frozen
// tables at module-evaluation time, which is exactly where an import cycle
// stops being harmless.
//
// SCOPE CONTAINMENT (T-07-05-02): normalization must never WIDEN a match set.
// Lowercasing, dropping a port and dropping a trailing FQDN dot are all
// identity-preserving for the hostname. Stripping `www.`, matching suffixes or
// accepting subdomains would not be, and none of them happen here.

/**
 * Normalize a `location.hostname` (or `location.host`) for exact matching:
 * lowercase, port removed, trailing FQDN dot removed. Deliberately does NOT
 * strip `www.` — widening the match set is the scope creep T-07-05-02 forbids.
 */
export function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, '').split(':')[0] ?? '';
}
