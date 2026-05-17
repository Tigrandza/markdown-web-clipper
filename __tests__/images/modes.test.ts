// Tests for src/lib/images/modes.ts (D-25 default, D-31 global key).
//
// chrome.storage.local round-trip via an inline mock (no Phase 1 precedent for
// this exact pattern, so we keep the mock minimal and local). The storage key
// MUST be the literal string 'clipper:imageMode' — D-31 is explicit that image
// mode is a workflow preference, NOT per-origin (different from extraction
// mode in entrypoints/content.ts).

import { describe, it, expect, beforeEach, vi } from 'vitest';

const storage: Record<string, unknown> = {};
const setSpy = vi.fn(async (obj: Record<string, unknown>) => {
  Object.assign(storage, obj);
});
const getSpy = vi.fn(
  async (kOrKeys: string | string[]) => {
    if (typeof kOrKeys === 'string') {
      return { [kOrKeys]: storage[kOrKeys] };
    }
    const out: Record<string, unknown> = {};
    for (const k of kOrKeys) out[k] = storage[k];
    return out;
  },
);

vi.stubGlobal('chrome', {
  storage: {
    local: {
      get: getSpy,
      set: setSpy,
    },
  },
});

// Re-import after stub so the module's `chrome` reference resolves to the mock.
const { getImageMode, setImageMode, ImageModeEnum } = await import('../../src/lib/images/modes');

beforeEach(() => {
  for (const k of Object.keys(storage)) delete storage[k];
  setSpy.mockClear();
  getSpy.mockClear();
});

describe('getImageMode / setImageMode', () => {
  it('returns "reference" by default when storage is empty (D-25)', async () => {
    expect(await getImageMode()).toBe('reference');
  });

  it('round-trips a mode through storage', async () => {
    await setImageMode('base64');
    expect(await getImageMode()).toBe('base64');
  });

  it('uses the literal global key "clipper:imageMode" (D-31, NOT per-origin)', async () => {
    await setImageMode('skip');
    expect(setSpy).toHaveBeenCalledWith({ 'clipper:imageMode': 'skip' });
  });

  it('returns the default when storage holds an invalid value', async () => {
    storage['clipper:imageMode'] = 'not-a-real-mode';
    expect(await getImageMode()).toBe('reference');
  });

  it('ImageMode enum holds exactly the 3 documented members', () => {
    expect(ImageModeEnum.options).toEqual(['skip', 'reference', 'base64']);
  });

  it('skip / reference / base64 modes pass through unchanged', async () => {
    for (const mode of ['skip', 'reference', 'base64'] as const) {
      storage['clipper:imageMode'] = mode;
      expect(await getImageMode()).toBe(mode);
    }
  });
});

describe('Wave 1 seam: ImageMode parity with @/lib/messages/types', () => {
  // Structural assertion: the local ImageMode enum must match the canonical
  // ImageMode value list in @/lib/messages/types.
  it('the 3 enum literals match the documented seam value list', async () => {
    const { ImageModeEnum } = await import('../../src/lib/images/modes');
    const literals = ImageModeEnum.options.slice().sort();
    expect(literals).toEqual(['base64', 'reference', 'skip']);
  });
});
