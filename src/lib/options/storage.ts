// src/lib/options/storage.ts
// UI-02: settings live in chrome.storage.sync ≤8KB; oversize falls back to
// chrome.storage.local under `fallback:<key>`.
// Pattern from RESEARCH.md §Pattern 7 (lines 770-796).
//
// Templates and site rules MUST live in .local (D-21 storage tier mapping
// — see src/lib/templates/storage.ts and the future src/lib/site-rules/
// store). Only General-section settings are routed through this helper.
//
// T-OPT-02 mitigation: pre-flight TextEncoder size check + catch-block
// fallback. Always succeeds even if .sync per-item quota is hit at runtime.

const SAFETY_BYTES = 7800; // safety margin under chrome.storage.sync 8192 per-item quota

export async function setOption<T>(key: string, value: T): Promise<void> {
  const json = JSON.stringify(value);
  if (new TextEncoder().encode(json).length > SAFETY_BYTES) {
    await chrome.storage.local.set({ [`fallback:${key}`]: value });
    // Best-effort cleanup of any stale sync entry (a previously-small
    // value may have been written to sync; we don't want both tiers to
    // hold divergent values).
    await chrome.storage.sync.remove(key).catch(() => {});
    return;
  }
  try {
    await chrome.storage.sync.set({ [key]: value });
  } catch {
    // QUOTA_BYTES_PER_ITEM exceeded → fallback to local
    await chrome.storage.local.set({ [`fallback:${key}`]: value });
  }
}

export async function getOption<T>(key: string): Promise<T | undefined> {
  const fb = await chrome.storage.local.get(`fallback:${key}`);
  if (fb[`fallback:${key}`] !== undefined) return fb[`fallback:${key}`] as T;
  const sync = await chrome.storage.sync.get(key);
  return sync[key] as T | undefined;
}
