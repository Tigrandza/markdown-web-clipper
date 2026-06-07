// src/lib/edit-handoff/handoff.test.ts
//
// quick-260519-p8a Task 2 — edit-handoff session util unit tests.
//
// The popup hands the current Re-save buffer to the new full-tab edit page
// via a ONE-TIME chrome.storage.session key written BEFORE chrome.tabs.create
// and consumed-and-deleted by the edit page on mount.
//
// Stub: chrome.storage.session — a Map-backed get/set/remove, mirroring the
// established chrome.storage.* stub idiom used across the storage modules
// (Map-backed get/set + vi.fn).
//
// Coverage (5 tests, RED→GREEN):
//   1. writeHandoff returns a uuid; value retrievable under the namespaced key.
//   2. readAndConsumeHandoff returns the exact round-tripped buffer.
//   3. second readAndConsumeHandoff(sameId) → null (one-time: first read
//      deleted it).
//   4. readAndConsumeHandoff(missing-id) → null, no throw.
//   5. corrupt/garbage stored value → null, no throw (safeParse posture).

import { describe, it, expect, beforeEach, vi } from 'vitest';

// ---- chrome.storage.session stub (Map-backed) ---------------------------

const sessionStore = new Map<string, unknown>();

const sessionGet = vi.fn(
  async (
    keys: string | string[] | Record<string, unknown> | null | undefined,
  ) => {
    if (keys == null) return Object.fromEntries(sessionStore);
    if (typeof keys === 'string')
      return { [keys]: sessionStore.get(keys) };
    if (Array.isArray(keys)) {
      const out: Record<string, unknown> = {};
      for (const k of keys) out[k] = sessionStore.get(k);
      return out;
    }
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(keys)) {
      out[k] = sessionStore.has(k)
        ? sessionStore.get(k)
        : (keys as Record<string, unknown>)[k];
    }
    return out;
  },
);
const sessionSet = vi.fn(async (obj: Record<string, unknown>) => {
  for (const [k, v] of Object.entries(obj)) sessionStore.set(k, v);
});
const sessionRemove = vi.fn(async (keys: string | string[]) => {
  if (typeof keys === 'string') sessionStore.delete(keys);
  else for (const k of keys) sessionStore.delete(k);
});

vi.stubGlobal('chrome', {
  storage: {
    session: { get: sessionGet, set: sessionSet, remove: sessionRemove },
  },
});

// ---- module under test (dynamic import after vi.stubGlobal) -------------

const { writeHandoff, readAndConsumeHandoff } = await import('./handoff');
import type { EditHandoffBuffer } from './handoff';

const SAMPLE: EditHandoffBuffer = {
  mdDraft: '# Hello\n\nbody text',
  yamlDraft: 'title: Hello',
  includeFrontmatter: true,
  imageMode: 'reference',
  lastDestination: 'download',
  originalSavedFilename: 'Hello.md',
  vault: { configured: false },
  title: 'Hello',
};

beforeEach(() => {
  sessionStore.clear();
  sessionGet.mockClear();
  sessionSet.mockClear();
  sessionRemove.mockClear();
});

describe('edit-handoff session util', () => {
  it('Test 1: writeHandoff returns a uuid and namespaces the stored value', async () => {
    const id = await writeHandoff(SAMPLE);
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    // Stored under `clipper:edit-handoff:<uuid>`.
    expect(sessionStore.has(`clipper:edit-handoff:${id}`)).toBe(true);
    expect(sessionStore.get(`clipper:edit-handoff:${id}`)).toEqual(SAMPLE);
  });

  it('Test 2: readAndConsumeHandoff returns the exact round-tripped buffer (full field set)', async () => {
    const maximal: EditHandoffBuffer = {
      mdDraft: '# Title\n\n## Section\n\n- a\n- b\n\n`code`',
      yamlDraft: 'title: T\ntags:\n  - x\n  - y',
      includeFrontmatter: false,
      imageMode: 'base64',
      lastDestination: 'vault',
      originalSavedFilename: 'Clippings/T.md',
      vault: { configured: true, name: 'MyVault' },
      title: 'T',
    };
    const id = await writeHandoff(maximal);
    const got = await readAndConsumeHandoff(id);
    // Deep equality across EVERY field SharedEditorCore needs — proves the
    // schema drops nothing.
    expect(got).toEqual(maximal);
  });

  it('Test 3: second readAndConsumeHandoff(sameId) → null (one-time read+delete)', async () => {
    const id = await writeHandoff(SAMPLE);
    const first = await readAndConsumeHandoff(id);
    expect(first).toEqual(SAMPLE);
    // The first read must have deleted the key.
    expect(sessionStore.has(`clipper:edit-handoff:${id}`)).toBe(false);
    const second = await readAndConsumeHandoff(id);
    expect(second).toBeNull();
  });

  it('Test 4: readAndConsumeHandoff(missing-id) → null, no throw', async () => {
    await expect(
      readAndConsumeHandoff('does-not-exist'),
    ).resolves.toBeNull();
  });

  it('Test 5: corrupt/garbage stored value → null, no throw (safeParse)', async () => {
    const id = crypto.randomUUID();
    // Inject a shape that fails the strict schema (wrong types + extra key).
    sessionStore.set(`clipper:edit-handoff:${id}`, {
      mdDraft: 123,
      junk: true,
    });
    await expect(readAndConsumeHandoff(id)).resolves.toBeNull();
    // Even corrupt values are consumed (deleted) — refresh shows empty state.
    expect(sessionStore.has(`clipper:edit-handoff:${id}`)).toBe(false);
  });
});
