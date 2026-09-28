// scripts/placeholder-shield.test.ts
//
// quick-260809-obp — round-trip regression guard for the DeepL placeholder
// shield.
//
// Why this test exists: `review_banner_body` is the first key in the 481-key
// catalog to use the NAMED Chrome i18n placeholder form (`$COUNT$`). The
// original shield only understood the numeric form (`$1`), so it handed DeepL a
// bare uppercase English word inside a sentence — exactly the thing a
// translation engine rewrites. If DeepL renames it, Chrome finds no matching
// placeholder and the live clip count never renders, and repairing that means
// re-positioning a token inside a Vietnamese / Korean / Turkish sentence that
// nobody on the team can verify. Cheaper to prevent than to detect.
//
// The shield lives in its own side-effect-free module rather than inside
// `translate-locale.ts` because that script calls `process.exit` at module top
// level (missing-key check, CLI arg validation) — importing it from vitest
// would kill the worker.

import { describe, it, expect } from 'vitest';
import {
  shieldPlaceholders,
  unshieldPlaceholders,
  substituteNamedExamples,
  restoreNamedExamples,
} from './placeholder-shield';

/** Shield → unshield must be the identity for every real catalog string. */
function roundTrip(message: string): string {
  return unshieldPlaceholders(shieldPlaceholders(message));
}

describe('shieldPlaceholders / unshieldPlaceholders', () => {
  describe('named form ($WORD$)', () => {
    const NAMED = "You've clipped $COUNT$ pages with Clipper.";

    it('shields the named placeholder into an ignorable <x/> tag', () => {
      const shielded = shieldPlaceholders(NAMED);
      expect(shielded).toBe("You've clipped <x id=\"n_COUNT\"/> pages with Clipper.");
      // The bare English word must NOT survive into the text DeepL sees.
      expect(shielded).not.toContain('$COUNT$');
    });

    it('round-trips the real review_banner_body message', () => {
      expect(roundTrip(NAMED)).toBe(NAMED);
    });

    it('round-trips a lowercase / underscored placeholder name', () => {
      const m = 'Saved $file_name$ to $vault_name$.';
      expect(roundTrip(m)).toBe(m);
    });
  });

  describe('legacy numeric form ($N) — existing behavior unchanged', () => {
    it('shields $1 to the bare-number id, exactly as before', () => {
      expect(shieldPlaceholders('Clipped $1 of $2 pages')).toBe(
        'Clipped <x id="1"/> of <x id="2"/> pages',
      );
    });

    it('round-trips a numeric-placeholder message', () => {
      const m = 'Clipped $1 of $2 pages';
      expect(roundTrip(m)).toBe(m);
    });
  });

  describe('mixed forms', () => {
    it('round-trips a message using both the named and the numeric form', () => {
      const m = 'You clipped $COUNT$ pages, $1 of them today.';
      expect(roundTrip(m)).toBe(m);
    });

    it('never lets the numeric pass re-read a shielded named token', () => {
      const shielded = shieldPlaceholders('$COUNT$ of $1');
      expect(shielded).toBe('<x id="n_COUNT"/> of <x id="1"/>');
    });
  });

  describe('doubled-dollar literal escape (quick-260809-h6j pricing keys)', () => {
    // Chrome i18n renders a real dollar glyph from a doubled dollar. These
    // strings were hardened in quick-260809-h6j; the fan-out must not corrupt
    // them.
    it('round-trips a single escaped price', () => {
      const m = 'Upgrade to Pro for $$9 per month';
      expect(roundTrip(m)).toBe(m);
    });

    it('round-trips multiple escaped prices in one message', () => {
      const m = 'Pro $$9/mo, Team $$19/mo, Lifetime $$99';
      expect(roundTrip(m)).toBe(m);
    });

    it('round-trips an escaped dollar adjacent to a real named placeholder', () => {
      const m = 'Pay $$9 for $COUNT$ seats';
      expect(roundTrip(m)).toBe(m);
    });

    it('round-trips a trailing doubled dollar with no digits after it', () => {
      const m = 'Prices are in $$';
      expect(roundTrip(m)).toBe(m);
    });
  });

  describe('lenient unshield — however DeepL re-emits the tag', () => {
    it('restores a numeric tag with a space before the slash', () => {
      expect(unshieldPlaceholders('Clipped <x id="1" /> pages')).toBe('Clipped $1 pages');
    });

    it('restores a single-quoted numeric tag', () => {
      expect(unshieldPlaceholders("Clipped <x id='1'/> pages")).toBe('Clipped $1 pages');
    });

    it('restores a numeric tag re-emitted with a separate closing tag', () => {
      expect(unshieldPlaceholders('Clipped <x id="1"></x> pages')).toBe('Clipped $1 pages');
    });

    it('restores a named tag with a space before the slash', () => {
      expect(unshieldPlaceholders('Clipped <x id="n_COUNT" /> pages')).toBe(
        'Clipped $COUNT$ pages',
      );
    });

    it('restores a single-quoted named tag with a separate closing tag', () => {
      expect(unshieldPlaceholders("Clipped <x id='n_COUNT'></x> pages")).toBe(
        'Clipped $COUNT$ pages',
      );
    });

    it('restores a named placeholder whose own name starts with n_', () => {
      // shield gives id="n_n_total"; unshield strips exactly one prefix.
      const m = 'Total: $n_total$';
      expect(roundTrip(m)).toBe(m);
    });
  });

  describe('messages with no placeholders at all', () => {
    it('leaves a plain message untouched in both directions', () => {
      const m = 'Rate on Chrome Web Store';
      expect(shieldPlaceholders(m)).toBe(m);
      expect(unshieldPlaceholders(m)).toBe(m);
      expect(roundTrip(m)).toBe(m);
    });

    it('leaves the empty string untouched', () => {
      expect(shieldPlaceholders('')).toBe('');
      expect(unshieldPlaceholders('')).toBe('');
    });
  });

  describe('the three keys this task fans out', () => {
    const REVIEW_KEYS = [
      "You've clipped $COUNT$ pages with Clipper. A quick review helps others find it.",
      'Rate on Chrome Web Store',
      'Never ask again',
    ];

    it('round-trips every review_banner_* source string exactly', () => {
      for (const m of REVIEW_KEYS) {
        expect(roundTrip(m)).toBe(m);
      }
    });
  });
});

// ── Example substitution ────────────────────────────────────────────────────
//
// The tag shield keeps the token alive but tells the engine nothing about what
// it IS. The first obp fan-out proved the cost: `<x id="n_COUNT"/>` next to the
// word "pages" was read as a proper noun, and 12 of 15 locales shipped a
// sentence meaning "You've saved pages from the site 12" (fr "du site", ru
// "с сайта", pl "z serwisu", pt_BR "do site", tr "adresindeki"). Handing DeepL
// the example numeral instead lets it resolve number agreement itself.
//
// Both directions must refuse to guess: an irreversible substitution has to fall
// back to the tag shield, and a numeral that did not survive translation has to
// surface rather than ship as a broken literal.

const COUNT_META = { count: { content: '$1', example: '12' } };

describe('substituteNamedExamples / restoreNamedExamples', () => {
  const BODY = "You've clipped $COUNT$ pages with Clipper.";

  it('inlines the example numeral so DeepL sees a number, not an opaque tag', () => {
    const r = substituteNamedExamples(BODY, COUNT_META);
    expect(r).not.toBeNull();
    expect(r!.text).toBe("You've clipped 12 pages with Clipper.");
    expect(r!.text).not.toContain('<x');
    expect(r!.text).not.toContain('$');
  });

  it('round-trips through an untouched translation', () => {
    const r = substituteNamedExamples(BODY, COUNT_META)!;
    expect(restoreNamedExamples(r.text, r.restore)).toBe(BODY);
  });

  it('restores the token from real translated prose', () => {
    const r = substituteNamedExamples(BODY, COUNT_META)!;
    // Shape of a genuine DeepL return: the numeral moves, the prose changes.
    expect(restoreNamedExamples('Sie haben 12 Seiten geclippt.', r.restore)).toBe(
      'Sie haben $COUNT$ Seiten geclippt.',
    );
  });

  it('matches the placeholder name case-insensitively, as Chrome does', () => {
    // Message says $COUNT$; metadata key is `count`.
    expect(substituteNamedExamples(BODY, COUNT_META)).not.toBeNull();
  });

  it('declines when no example is declared', () => {
    expect(substituteNamedExamples(BODY, { count: { content: '$1' } })).toBeNull();
  });

  it('declines when the example already occurs in the prose', () => {
    // Back-substitution could bind to the wrong "12".
    const m = "You've clipped $COUNT$ of 12 pages.";
    expect(substituteNamedExamples(m, COUNT_META)).toBeNull();
  });

  it('declines when another placeholder marker would survive the swap', () => {
    // Mixed named + numeric still needs the xml path.
    const m = 'Clipped $COUNT$ pages for $1.';
    expect(substituteNamedExamples(m, COUNT_META)).toBeNull();
  });

  it('declines when there is no named placeholder at all', () => {
    expect(substituteNamedExamples('Saved $1 pages.', COUNT_META)).toBeNull();
    expect(substituteNamedExamples('Pro $$9 / Team $$19', COUNT_META)).toBeNull();
  });

  it('declines without placeholder metadata', () => {
    expect(substituteNamedExamples(BODY, undefined)).toBeNull();
  });

  it('fails loud when the numeral did not survive translation', () => {
    const r = substituteNamedExamples(BODY, COUNT_META)!;
    // Engine spelled the number out instead of keeping digits.
    expect(restoreNamedExamples('Sie haben zwölf Seiten geclippt.', r.restore)).toBeNull();
  });

  it('fails loud when the numeral came back more than once', () => {
    const r = substituteNamedExamples(BODY, COUNT_META)!;
    expect(restoreNamedExamples('12 von 12 Seiten.', r.restore)).toBeNull();
  });
});
