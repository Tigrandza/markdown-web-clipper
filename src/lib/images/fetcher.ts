// src/lib/images/fetcher.ts
//
// Network-side image fetcher used by the offscreen-doc image-fetch handler
// (plan 02-07) and any caller that needs raw image bytes for base64 / co-located
// destinations.
//
// Three threat mitigations encoded here (see 02-05-PLAN.md threat_model):
//   T-IMG-01 (SSRF): isAllowedImageUrl() rejects non-https schemes, loopback,
//                    RFC 1918 ranges, link-local, IPv6 loopback/link-local,
//                    file:, chrome:, chrome-extension:, javascript:, and
//                    invalid URLs BEFORE any network call.
//   T-IMG-02 (DoS): two-layer 10MB cap. Layer 1 inspects Content-Length
//                   (often hidden by mode:'no-cors' but populated for
//                   same-origin / explicit-CORS responses). Layer 2 checks
//                   blob.size after read — covers servers that omit the header.
//                   Caller's image-mode dispatcher (D-30) falls back to a
//                   reference URL on the resulting `oversize` error.
//   T-IMG-03 (cookies): fetch is invoked with `credentials:'omit'` so the user's
//                       authentication cookies for the image origin are never
//                       sent. Combined with `mode:'no-cors'` (D-37, RESEARCH
//                       Pitfall 3) this gives us bytes from any third-party
//                       CDN without requiring host_permissions and without
//                       leaking user identity.

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
};

const EXT_BY_MIME: Record<string, string> = Object.fromEntries(
  Object.entries(MIME_BY_EXT).map(([ext, mime]) => [mime, ext]),
);

/**
 * 10 MiB cap (T-IMG-02). Co-located image mode uses this; base64 mode
 * applies its own tighter cap (200KB per D-30) at a different layer.
 */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export interface FetchedImage {
  blob: Blob;
  mime: string;
  ext: string;
}

/**
 * T-IMG-01 SSRF guard predicate. Rejects the broad class of "internal"
 * hosts an attacker could try to coerce the offscreen fetcher into reaching.
 *
 * Coverage (W-01 / 02-REVIEW.md hardening over the prior regex):
 *   IPv4:
 *     127.0.0.1                IPv4 loopback
 *     0.0.0.0                  binds to localhost on Linux
 *     10.0.0.0/8               RFC 1918
 *     172.16.0.0/12            RFC 1918 (16-31 in second octet)
 *     192.168.0.0/16           RFC 1918
 *     169.254.0.0/16           link-local + AWS metadata
 *   IPv6:
 *     ::1                      loopback
 *     fe80::/10                link-local
 *     fc00::/7                 unique-local (ULA — Docker overlays, home VPNs)
 *     ::ffff:<ipv4>            IPv4-mapped — recurse on the embedded IPv4
 *   DNS:
 *     localhost                loopback DNS form
 *
 * The prior regex-only approach missed:
 *   - IPv4-mapped IPv6 (::ffff:127.0.0.1) — bracket form on Chromium
 *   - IPv6 ULA fc00::/7 — common on Docker overlays + home VPNs
 *   - IPv6 link-local outside of literal `fe80::` (`fe[8-b]` covers /10)
 *   - 0.0.0.0
 *
 * Numeric IPv4 forms NOT explicitly enumerated (decimal `2130706433`,
 * octal `0177.0.0.1`, hex `0x7f000001`) are still defended by the
 * `https:`-only gate (line 88) — a public CA never issues for those.
 * The structural decimal-IPv4 match below catches the `127.0.0.1`
 * canonical form that the URL parser DOES normalize them into.
 */
function isPrivateHost(hostname: string): boolean {
  // Strip surrounding brackets that the URL parser leaves on IPv6
  // hostnames (`[::1]` → `::1`). Lowercase for case-insensitive matching
  // against IPv6 hex digits.
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');

  // DNS / wildcard zero
  if (lower === 'localhost' || lower === '0.0.0.0') return true;

  // IPv4 dotted-decimal — match the canonical form that URL.hostname
  // produces (the URL parser converts decimal/octal/hex to dotted form
  // on Chromium; Firefox does not, but we ship Chromium-only per CLAUDE.md).
  const ipv4 = lower.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 0) return true;                              // 0.0.0.0/8
    if (a === 10) return true;                             // 10.0.0.0/8
    if (a === 127) return true;                            // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true;               // 169.254.0.0/16 link-local
    if (a === 172 && b >= 16 && b <= 31) return true;      // 172.16.0.0/12
    if (a === 192 && b === 168) return true;               // 192.168.0.0/16
  }

  // IPv6 loopback `::1` — handle both bracket-stripped and stray-bracket forms.
  if (lower === '::1') return true;

  // IPv6 link-local fe80::/10 — second nibble is 8/9/a/b in /10 notation
  // (fe80, fe90, fea0, feb0 prefixes all valid). Anchored.
  if (/^fe[89ab][0-9a-f]:/.test(lower)) return true;

  // IPv6 unique-local fc00::/7 — first nibble is c/d, two-char prefix `fc` or `fd`.
  if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true;

  // IPv4-mapped IPv6 `::ffff:<ipv4>` — both the dotted-decimal form
  // (`::ffff:127.0.0.1`) and the hex-pair form (`::ffff:7f00:1`) are
  // valid representations. Browsers/Node normalize to the hex form
  // (verified: `new URL('https://[::ffff:127.0.0.1]/').hostname` →
  // `[::ffff:7f00:1]`); the URL parser may also let the dotted form
  // through unchanged in some edge cases. Handle both.
  if (lower.startsWith('::ffff:')) {
    const tail = lower.slice(7);
    // Hex-pair form: two `xxxx:xxxx` 16-bit groups encoding the IPv4.
    const hex = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hex) {
      const high = parseInt(hex[1] ?? '0', 16);
      const low = parseInt(hex[2] ?? '0', 16);
      // Reconstruct dotted-decimal: high → `a.b`, low → `c.d`
      const a = (high >> 8) & 0xff;
      const b = high & 0xff;
      const c = (low >> 8) & 0xff;
      const d = low & 0xff;
      return isPrivateHost(`${a}.${b}.${c}.${d}`);
    }
    // Dotted-decimal form (rare but possible per spec).
    return isPrivateHost(tail);
  }

  return false;
}

/**
 * T-IMG-01 SSRF guard. Returns `{ok:true}` only when the URL is safe to fetch
 * — https: scheme AND non-private hostname.
 *
 * Why https-only: Defuddle's image rules resolve src URLs but don't validate
 * scheme; a hostile / misconfigured page could embed `<img src="http://internal/">`.
 * Allowing http: would broaden the SSRF surface materially and only saves
 * a tiny number of legitimate http: image hosts.
 */
export function isAllowedImageUrl(
  url: string,
): { ok: true } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: 'invalid URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: `unsupported scheme: ${parsed.protocol}` };
  }
  if (isPrivateHost(parsed.hostname)) {
    return { ok: false, reason: `private host: ${parsed.hostname}` };
  }
  return { ok: true };
}

/**
 * Phase 4 plan-11 (gap closure Test 2 BLOCKER):
 * AbortSignal-aware options for fetchImage. Pre-fix the call had no abort
 * plumbing AND no setTimeout — a slow / unresponsive CDN hung
 * runImagePrePass's Promise.all forever, which in turn hung the SW's
 * `await runtime.sendMessage(PROCESS_HTML)`, which hung createSwPipeline,
 * which hung the orchestrator, which left every batch row stuck on
 * 'in-progress' indefinitely (the symptom the user reported in
 * 04-HUMAN-UAT.md Test 2).
 *
 * Defaults: 15s per-image cap. Caller may pass an outer signal to bound
 * the whole pre-pass cumulatively (offscreen/main.ts's runImagePrePass
 * uses an inner 60s controller for that).
 */
export interface FetchImageOptions {
  /** Optional outer signal — caller can abort mid-flight (per-pre-pass overall cap). */
  signal?: AbortSignal;
  /** Per-image timeout in ms (default 15_000 — hard cap so a single slow image cannot hang the pre-pass). */
  timeoutMs?: number;
}

/**
 * Fetch one image with full SSRF + size + abort guards. Throws on rejection
 * so callers can map the error to a per-image fallback (D-30).
 *
 *   - Non-allowed URL → throws `Error("SSRF: <reason>")`
 *   - Content-Length > 10MB → throws `Error("oversize: ...")`
 *   - blob.size > 10MB → throws `Error("oversize: ...")`
 *   - Network failure → propagates the underlying fetch error
 *   - Pre-aborted outer signal → throws AbortError BEFORE any network call
 *   - Per-image 15s timer fires → throws AbortError or TimeoutError-shaped
 *     DOMException; offscreen/main.ts:594 maps to imageMap[url].error='fetch'
 *
 * Chrome 116+ compatibility: signal composition uses Chrome 103+
 * `AbortSignal.timeout` for the per-image cap PLUS an inner AbortController
 * fed by `addEventListener('abort')` from BOTH the outer caller signal AND
 * the per-image timeout signal (Chrome 64+). The shorter `AbortSignal[.]any`
 * helper is Chrome 124+ and is FORBIDDEN — would TypeError on Chrome
 * 116-123 per CLAUDE.md baseline.
 */
export async function fetchImage(
  url: string,
  opts: FetchImageOptions = {},
): Promise<FetchedImage> {
  const guard = isAllowedImageUrl(url);
  if (!guard.ok) throw new Error(`SSRF: ${guard.reason}`);

  // Pre-aborted-outer fast-path: if the caller's signal is already aborted,
  // throw an AbortError immediately. Skips the network call entirely (the
  // colocated test "rejects immediately with AbortError when outer signal
  // is already aborted (no fetch invoked)" verifies fetch is not invoked).
  if (opts.signal?.aborted) {
    const reason = opts.signal.reason;
    if (reason instanceof Error) throw reason;
    throw new DOMException('Aborted', 'AbortError');
  }

  const timeoutMs = opts.timeoutMs ?? 15_000;

  // Per-image timeout signal (Chrome 103+ — safe on the 116+ floor)
  const perImageSignal = AbortSignal.timeout(timeoutMs);

  // Manual composition: inner controller forwards aborts from BOTH the outer
  // caller signal (if any) AND the per-image timeout. Chrome 64+; works on
  // every Chromium >= 116. The shorter `AbortSignal[.]any` helper (Chrome
  // 124+) is intentionally NOT used per CLAUDE.md baseline.
  const inner = new AbortController();
  const onOuterAbort = (): void => {
    const reason = opts.signal?.reason;
    if (reason instanceof Error) inner.abort(reason);
    else inner.abort(new DOMException('Aborted', 'AbortError'));
  };
  const onTimeoutAbort = (): void =>
    inner.abort(new DOMException('Per-image timeout', 'TimeoutError'));
  opts.signal?.addEventListener('abort', onOuterAbort, { once: true });
  perImageSignal.addEventListener('abort', onTimeoutAbort, { once: true });

  try {
    // T-IMG-03: credentials:'omit' prevents the user's cookies for this origin
    // from being attached. mode:'no-cors' (D-37 + RESEARCH Pitfall 3) lets us
    // read bytes from cross-origin CDNs that don't send permissive CORS headers.
    const res = await fetch(url, {
      mode: 'no-cors',
      credentials: 'omit',
      signal: inner.signal,
    });

    // T-IMG-02 layer 1: Content-Length precheck. With no-cors the headers
    // are usually opaque/empty — the precheck still fires when the runtime
    // does expose the value (Chrome sometimes does for image MIME types).
    const cl = res.headers.get('Content-Length');
    if (cl) {
      const n = parseInt(cl, 10);
      if (Number.isFinite(n) && n > MAX_IMAGE_BYTES) {
        throw new Error(`oversize: Content-Length ${cl} > ${MAX_IMAGE_BYTES}`);
      }
    }

    const blob = await res.blob();
    // T-IMG-02 layer 2: post-fetch blob.size cap. Covers servers that omit
    // Content-Length AND opaque-response cases where header inspection failed.
    if (blob.size > MAX_IMAGE_BYTES) {
      throw new Error(`oversize: blob.size ${blob.size} > ${MAX_IMAGE_BYTES}`);
    }

    const mime = blob.type || mimeFromUrl(url) || 'application/octet-stream';
    // Prefer the URL's actual extension (preserves user's `.jpg` over canonical
    // `.jpeg` from the MIME reverse-map) and only fall back to the MIME-derived
    // extension when the URL has none. Final fallback `.bin` for unknown both.
    const ext = extFromUrl(url) ?? EXT_BY_MIME[mime] ?? '.bin';
    return { blob, mime, ext };
  } finally {
    // Always detach listeners so the inner controller and the perImageSignal
    // don't leak into long-lived contexts (defensive — both are short-lived
    // here, but the discipline matters per T-4-TIMEOUT-LEAK in the threat
    // register: paired addEventListener / removeEventListener keeps listener
    // count bounded across the SW idle-suspension contract from plan 04-10).
    opts.signal?.removeEventListener('abort', onOuterAbort);
    perImageSignal.removeEventListener('abort', onTimeoutAbort);
  }
}

function mimeFromUrl(url: string): string | null {
  const ext = extFromUrl(url);
  return ext ? (MIME_BY_EXT[ext] ?? null) : null;
}

function extFromUrl(url: string): string | null {
  try {
    const path = new URL(url).pathname.toLowerCase();
    const m = path.match(/\.(jpg|jpeg|png|webp|gif|svg|avif)$/);
    return m?.[1] ? `.${m[1]}` : null;
  } catch {
    return null;
  }
}
