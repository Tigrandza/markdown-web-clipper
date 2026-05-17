// Tests for src/lib/images/fetcher.ts — image fetcher with SSRF + size guards.
//
// Threat coverage:
//   T-IMG-01 SSRF: pre-fetch URL guard rejects loopback / RFC 1918 / link-local /
//                  file: / chrome: / javascript: / non-https schemes.
//   T-IMG-02 size: Content-Length precheck (header) AND post-fetch blob.size cap
//                  (header missing) both reject >10MB.
//   T-IMG-03 cookies: fetch is invoked with `credentials: 'omit'` (and `mode: 'no-cors'`)
//                     to prevent leaking the user's identity to image origins.
//
// Mock strategy: `vi.stubGlobal('fetch', ...)` returns a stub Response-shaped
// object. Headers are mocked as a `Map` because the implementation only calls
// `headers.get('Content-Length')` (case-sensitive lookup is fine because we
// seed with the exact key the impl uses).

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchImage,
  isAllowedImageUrl,
  MAX_IMAGE_BYTES,
  type FetchedImage,
} from '@/lib/images/fetcher';

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// ---- T-IMG-01 SSRF guard: isAllowedImageUrl predicate -----------------------

describe('isAllowedImageUrl SSRF guard (T-IMG-01)', () => {
  it.each([
    'http://127.0.0.1/x.png',           // loopback
    'http://localhost/x.png',           // loopback (DNS form)
    'http://10.5.5.5/x.png',            // RFC 1918 — 10.0.0.0/8
    'http://172.16.5.5/x.png',          // 172.16.0.0/12 lower bound
    'http://172.31.5.5/x.png',          // 172.16.0.0/12 upper bound
    'http://172.32.5.5/x.png',          // out of 172.16/12 — but rejected for http: scheme
    'http://192.168.1.1/x.png',         // 192.168.0.0/16
    'http://169.254.169.254/x.png',     // link-local (AWS metadata)
    'file:///etc/passwd.png',           // file: scheme
    'chrome://settings/x.png',          // chrome: scheme
    'javascript:alert(1)',              // javascript: scheme
    'not-a-url',                        // URL parse failure
  ])('rejects %s', (u) => {
    expect(isAllowedImageUrl(u).ok).toBe(false);
  });

  it('accepts https: with public hostname', () => {
    expect(isAllowedImageUrl('https://cdn.example.com/x.png').ok).toBe(true);
  });

  it('accepts https: case-insensitive host (Test 14)', () => {
    expect(isAllowedImageUrl('https://CDN.example.com/x.png').ok).toBe(true);
  });

  it('returns reason on rejection', () => {
    const r = isAllowedImageUrl('http://127.0.0.1/x.png');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(typeof r.reason).toBe('string');
  });

  // W-01 / 02-REVIEW.md — SSRF guard hardening. The prior regex missed
  // these classes; the structured isPrivateHost predicate covers them.
  describe('W-01: extended private-host coverage', () => {
    // 0.0.0.0 binds to localhost on Linux / Docker. Without this, an
    // attacker on a corp net with an internal CA could coerce the
    // offscreen fetcher into reaching `https://0.0.0.0/admin`.
    it('rejects 0.0.0.0 (binds to localhost on Linux)', () => {
      expect(isAllowedImageUrl('https://0.0.0.0/x.png').ok).toBe(false);
    });

    // IPv6 unique-local addresses fc00::/7 — Docker overlay default
    // network and many home-VPN setups use these.
    it('rejects IPv6 ULA fc00:: prefix (Docker overlays)', () => {
      expect(isAllowedImageUrl('https://[fc00::1]/x.png').ok).toBe(false);
    });
    it('rejects IPv6 ULA fd12:: prefix', () => {
      expect(isAllowedImageUrl('https://[fd12:3456:789a::1]/x.png').ok).toBe(false);
    });

    // IPv6 link-local fe80::/10 — `fe9X`, `feaX`, `febX` are all valid
    // link-local prefixes that the prior `^fe80::` literal missed.
    it('rejects IPv6 link-local fe90:: prefix (in fe80::/10)', () => {
      expect(isAllowedImageUrl('https://[fe90::1]/x.png').ok).toBe(false);
    });
    it('rejects IPv6 link-local feab:: prefix (in fe80::/10)', () => {
      expect(isAllowedImageUrl('https://[feab::1]/x.png').ok).toBe(false);
    });

    // IPv4-mapped IPv6 — `::ffff:127.0.0.1` is the canonical loopback
    // form when an IPv4 address is encoded in a dual-stack IPv6 address.
    // The Chromium URL parser may normalize this either as
    // `[::ffff:127.0.0.1]` (dotted) or `[::ffff:7f00:1]` (hex). Test both.
    it('rejects IPv4-mapped IPv6 loopback ::ffff:127.0.0.1', () => {
      expect(isAllowedImageUrl('https://[::ffff:127.0.0.1]/x.png').ok).toBe(false);
    });
    it('rejects IPv4-mapped IPv6 RFC-1918 ::ffff:10.0.0.5', () => {
      expect(isAllowedImageUrl('https://[::ffff:10.0.0.5]/x.png').ok).toBe(false);
    });

    // Loopback /8 — 127.0.0.1 is the canonical, but 127.x.y.z is also
    // loopback per RFC 1122.
    it('rejects 127.0.0.2 (loopback /8 not just .1)', () => {
      expect(isAllowedImageUrl('https://127.0.0.2/x.png').ok).toBe(false);
    });
    it('rejects 127.255.255.255 (loopback /8 upper bound)', () => {
      expect(isAllowedImageUrl('https://127.255.255.255/x.png').ok).toBe(false);
    });

    // Defense-in-depth: the prior regex's literal `localhost` still matches.
    it('still rejects literal localhost', () => {
      expect(isAllowedImageUrl('https://localhost/x.png').ok).toBe(false);
    });

    // Public address that looks IPv6-ish — the public DNS form
    // 2001:db8::1 is documentation range, technically routable; we
    // only block the explicit private/loopback ranges, not all IPv6.
    it('still accepts public IPv6 (e.g. 2001:db8::1 documentation range)', () => {
      // Documentation prefix; we don't include it in the block list
      // because it's not a runtime risk surface.
      expect(isAllowedImageUrl('https://[2001:db8::1]/x.png').ok).toBe(true);
    });
  });
});

// ---- T-IMG-01 SSRF guard inside fetchImage ----------------------------------

describe('fetchImage SSRF rejection (T-IMG-01)', () => {
  it('throws SSRF for loopback', async () => {
    await expect(fetchImage('http://127.0.0.1/x.png')).rejects.toThrow(/SSRF/);
  });

  it('throws SSRF for file: scheme', async () => {
    await expect(fetchImage('file:///etc/passwd.png')).rejects.toThrow(/SSRF/);
  });

  it('throws SSRF for javascript: scheme', async () => {
    await expect(fetchImage('javascript:alert(1)')).rejects.toThrow(/SSRF/);
  });

  it('throws SSRF for invalid URL', async () => {
    await expect(fetchImage('not-a-url')).rejects.toThrow(/SSRF/);
  });
});

// ---- T-IMG-02 size cap ------------------------------------------------------

describe('fetchImage size cap (T-IMG-02)', () => {
  it('exports MAX_IMAGE_BYTES === 10 * 1024 * 1024 (Test 18)', () => {
    expect(MAX_IMAGE_BYTES).toBe(10 * 1024 * 1024);
  });

  it('rejects when Content-Length exceeds MAX_IMAGE_BYTES (Test 15)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        headers: new Map([['Content-Length', String(MAX_IMAGE_BYTES + 1)]]),
        blob: async () => new Blob(),
      })),
    );
    await expect(fetchImage('https://x.example.com/y.png')).rejects.toThrow(/oversize/);
  });

  it('accepts when Content-Length is within cap (Test 16)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        headers: new Map([['Content-Length', String(5_000_000)]]),
        blob: async () => new Blob([new Uint8Array(1024)], { type: 'image/png' }),
      })),
    );
    const out = await fetchImage('https://x.example.com/y.png');
    expect(out.blob).toBeInstanceOf(Blob);
  });

  it('rejects when no Content-Length but blob.size exceeds cap (Test 17)', async () => {
    const big = new Blob([new Uint8Array(MAX_IMAGE_BYTES + 1)]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        headers: new Map(),
        blob: async () => big,
      })),
    );
    await expect(fetchImage('https://x.example.com/y.png')).rejects.toThrow(/oversize/);
  });

  it('accepts when no Content-Length and blob.size is within cap', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        headers: new Map(),
        blob: async () => new Blob([new Uint8Array(2048)], { type: 'image/jpeg' }),
      })),
    );
    const out = await fetchImage('https://x.example.com/y.jpg');
    expect(out.blob).toBeInstanceOf(Blob);
  });
});

// ---- T-IMG-03 cookie isolation ---------------------------------------------

describe('fetchImage cookie isolation (T-IMG-03)', () => {
  it('invokes fetch with mode:no-cors and credentials:omit (Test 19)', async () => {
    const fetchMock = vi.fn(async () => ({
      headers: new Map(),
      blob: async () => new Blob([new Uint8Array(8)], { type: 'image/png' }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchImage('https://example.com/x.png');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Phase 4 plan-11: fetch init now also includes a `signal` (the inner
    // controller's signal — composed from the optional outer caller signal
    // and the per-image AbortSignal.timeout). Assert the load-bearing
    // T-IMG-03 fields (mode, credentials) shape via objectContaining so the
    // test is robust to additional init fields the abort-signal surface adds.
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(calledUrl).toBe('https://example.com/x.png');
    expect(calledInit.mode).toBe('no-cors');
    expect(calledInit.credentials).toBe('omit');
    expect(calledInit.signal).toBeInstanceOf(AbortSignal);
  });
});

// ---- Returns shape ----------------------------------------------------------

describe('fetchImage returns shape (Test 20)', () => {
  it('returns {blob, mime, ext} with mime from Blob.type when present', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        headers: new Map(),
        blob: async () => new Blob([new Uint8Array(4)], { type: 'image/png' }),
      })),
    );
    const out: FetchedImage = await fetchImage('https://example.com/foo.png');
    expect(out.mime).toBe('image/png');
    expect(out.ext).toBe('.png');
    expect(out.blob).toBeInstanceOf(Blob);
  });

  it('infers mime from URL extension when Blob.type is empty', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        headers: new Map(),
        blob: async () => new Blob([new Uint8Array(4)]),  // no type
      })),
    );
    const out = await fetchImage('https://example.com/picture.jpg');
    expect(out.mime).toBe('image/jpeg');
    expect(out.ext).toBe('.jpg');
  });

  it('falls back to .bin for unknown mime AND unknown URL extension', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        headers: new Map(),
        blob: async () => new Blob([new Uint8Array(4)]),  // no type
      })),
    );
    const out = await fetchImage('https://example.com/asset');
    expect(out.mime).toBe('application/octet-stream');
    expect(out.ext).toBe('.bin');
  });

  it('handles webp', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        headers: new Map(),
        blob: async () => new Blob([new Uint8Array(4)], { type: 'image/webp' }),
      })),
    );
    const out = await fetchImage('https://example.com/x.webp');
    expect(out.ext).toBe('.webp');
  });

  it('handles svg', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        headers: new Map(),
        blob: async () => new Blob([new Uint8Array(4)], { type: 'image/svg+xml' }),
      })),
    );
    const out = await fetchImage('https://example.com/x.svg');
    expect(out.ext).toBe('.svg');
  });
});
