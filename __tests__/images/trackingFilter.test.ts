// Tests for src/lib/images/trackingFilter.ts (D-28 third OR-clause: known-tracker
// domains). T-IMG-02 mitigation: every entry in KNOWN_TRACKER_DOMAINS must be
// recognized as a tracker.
//
// Hostname matching is case-insensitive; subdomain match is allowed; entries
// containing '/' are matched as host + exact path prefix (e.g. facebook.com/tr).

import { describe, it, expect } from 'vitest';
import { isTrackingPixel, KNOWN_TRACKER_DOMAINS } from '../../src/lib/images/trackingFilter';

describe('KNOWN_TRACKER_DOMAINS contents', () => {
  it('contains the 8 documented baseline entries (RESEARCH §Don\'t Hand-Roll line 409)', () => {
    const required = [
      'doubleclick.net',
      'googletagmanager.com',
      'google-analytics.com',
      'facebook.com/tr',
      'scorecardresearch.com',
      'quantserve.com',
      'krxd.net',
      'demdex.net',
    ];
    for (const entry of required) {
      expect(KNOWN_TRACKER_DOMAINS).toContain(entry);
    }
  });
});

describe('isTrackingPixel — domain enumeration (T-IMG-02 verification)', () => {
  // it.each enumerates every entry in the exported set so adding a new entry
  // automatically extends the test coverage.
  it.each(KNOWN_TRACKER_DOMAINS.map((d) => [d]))(
    'returns true for %s entry',
    (entry) => {
      let url: string;
      if (entry.includes('/')) {
        const [domain, ...path] = entry.split('/');
        url = `https://${domain}/${path.join('/')}`;
      } else {
        url = `https://${entry}/path.png`;
      }
      expect(isTrackingPixel(url)).toBe(true);
    },
  );
});

describe('isTrackingPixel — match semantics', () => {
  it('matches subdomain (www.doubleclick.net)', () => {
    expect(isTrackingPixel('https://www.doubleclick.net/foo')).toBe(true);
  });

  it('matches facebook.com/tr beacon path on subdomain', () => {
    expect(isTrackingPixel('https://www.facebook.com/tr')).toBe(true);
  });

  it('does NOT match facebook.com on non-tracker paths', () => {
    expect(isTrackingPixel('https://www.facebook.com/users/photo')).toBe(false);
  });

  it('does NOT match arbitrary CDN hosts', () => {
    expect(isTrackingPixel('https://example.com/image.png')).toBe(false);
  });

  it('does NOT match popular non-tracker image CDNs', () => {
    expect(isTrackingPixel('https://images.unsplash.com/photo.jpg')).toBe(false);
  });

  it('returns false (safe default) for an invalid URL', () => {
    expect(isTrackingPixel('not-a-url')).toBe(false);
  });

  it('matches case-insensitively on hostname', () => {
    expect(isTrackingPixel('https://DOUBLECLICK.NET/x')).toBe(true);
  });
});
