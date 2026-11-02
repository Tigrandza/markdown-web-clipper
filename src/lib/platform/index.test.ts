// src/lib/platform — build target + runtime Edge detection + feature checks.
//
// Vitest does not run WXT's define step, so `import.meta.env.BROWSER` is
// stubbed per case with vi.stubEnv. `navigator` and `window` are stubbed with
// vi.stubGlobal to model Chrome, Edge (with and without Client Hints), Brave
// with the picker off, and the service worker (no `window`).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasFolderPicker, hasOffscreen, store } from './index';

const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const EDGE_UA = `${CHROME_UA} Edg/130.0.0.0`;

function setBrowser(target: string | undefined) {
  vi.stubEnv('BROWSER', target);
}

function setNavigator(nav: { userAgent: string; brands?: string[] }) {
  vi.stubGlobal('navigator', {
    userAgent: nav.userAgent,
    ...(nav.brands ? { userAgentData: { brands: nav.brands.map((brand) => ({ brand })) } } : {}),
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('store()', () => {
  it('returns the build target for firefox and safari builds', () => {
    setNavigator({ userAgent: CHROME_UA });
    setBrowser('firefox');
    expect(store()).toBe('firefox');
    setBrowser('safari');
    expect(store()).toBe('safari');
  });

  it('returns edge for an edge build', () => {
    setNavigator({ userAgent: CHROME_UA, brands: ['Chromium', 'Google Chrome'] });
    setBrowser('edge');
    expect(store()).toBe('edge');
  });

  it('returns chrome for a chrome build in Chrome', () => {
    setBrowser('chrome');
    setNavigator({ userAgent: CHROME_UA, brands: ['Not?A_Brand', 'Chromium', 'Google Chrome'] });
    expect(store()).toBe('chrome');
  });

  it('detects Edge running the chrome build via Client Hints brands', () => {
    setBrowser('chrome');
    setNavigator({ userAgent: CHROME_UA, brands: ['Not?A_Brand', 'Chromium', 'Microsoft Edge'] });
    expect(store()).toBe('edge');
  });

  it('trusts Client Hints over the UA string when both are present', () => {
    setBrowser('chrome');
    setNavigator({ userAgent: EDGE_UA, brands: ['Chromium', 'Google Chrome'] });
    expect(store()).toBe('chrome');
  });

  it('falls back to the Edg/ UA token without Client Hints', () => {
    setBrowser('chrome');
    setNavigator({ userAgent: EDGE_UA });
    expect(store()).toBe('edge');
    setNavigator({ userAgent: CHROME_UA });
    expect(store()).toBe('chrome');
  });

  it('treats an unset or unknown target as chrome', () => {
    setNavigator({ userAgent: CHROME_UA });
    setBrowser(undefined);
    expect(store()).toBe('chrome');
    setBrowser('opera');
    expect(store()).toBe('chrome');
  });

  it('works with no navigator at all', () => {
    setBrowser('chrome');
    vi.stubGlobal('navigator', undefined);
    expect(store()).toBe('chrome');
  });
});

describe('hasOffscreen()', () => {
  it.each([
    ['chrome', true],
    ['edge', true],
    ['firefox', false],
    ['safari', false],
  ])('%s build → %s', (target, expected) => {
    setBrowser(target);
    expect(hasOffscreen()).toBe(expected);
  });
});

describe('hasFolderPicker()', () => {
  it('is false on firefox and safari builds even if the function exists', () => {
    vi.stubGlobal('window', { showDirectoryPicker: () => undefined });
    setBrowser('firefox');
    expect(hasFolderPicker()).toBe(false);
    setBrowser('safari');
    expect(hasFolderPicker()).toBe(false);
  });

  it('is true on a chromium page that has showDirectoryPicker', () => {
    setBrowser('chrome');
    vi.stubGlobal('window', { showDirectoryPicker: () => undefined });
    expect(hasFolderPicker()).toBe(true);
  });

  it('is false on a chromium page with the picker turned off (Brave default)', () => {
    setBrowser('chrome');
    vi.stubGlobal('window', {});
    expect(hasFolderPicker()).toBe(false);
  });

  it('answers for the browser in the service worker (no window)', () => {
    setBrowser('edge');
    vi.stubGlobal('window', undefined);
    expect(hasFolderPicker()).toBe(true);
  });
});
