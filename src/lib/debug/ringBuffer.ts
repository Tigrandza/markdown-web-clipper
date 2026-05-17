// src/lib/debug/ringBuffer.ts
// Phase 3 plan-06 — UI-05 'Copy debug log' affordance backing store. Ring
// buffer capped at MAX_ENTRIES=200 to prevent storage blow-up; oldest entries
// are dropped on append. Toast handlers (Phase 1 showErrorToast pattern) push
// entries via appendLog.
//
// The ring buffer is BOUNDED: storage is capped at 200 entries by the
// post-append slice, satisfying the "memory-bounded" semantics in CONTEXT.md
// D-21. Persistence in chrome.storage.local lets the Advanced section's
// debug viewer (and the Phase 2 'Copy debug log' toast affordance) read
// the buffer across popup reloads.
//
// SECURITY (RESEARCH §Action Items 4 / threat T-OPT-LOG): debug log MUST NOT
// contain PII. The schema below has no `userText` / `templateBody` /
// page-content fields — by design. Callers log STRUCTURAL metadata only
// (template id, rule id, error code, line numbers, durations).

import { z } from 'zod';

const KEY = 'clipper:debug:logs';
const MAX_ENTRIES = 200;

export const LogEntrySchema = z.object({
  /** ms epoch */
  ts: z.number().int().nonnegative(),
  level: z.enum(['info', 'warn', 'error']),
  /** Structural message — no PII. Hard cap 500 chars. */
  message: z.string().max(500),
  /** Optional structured context (ids, codes, durations). No free-text. */
  context: z.record(z.string(), z.unknown()).optional(),
});
export type LogEntry = z.infer<typeof LogEntrySchema>;

export async function appendLog(entry: Omit<LogEntry, 'ts'>): Promise<void> {
  const existing = await getLogs();
  existing.push({ ...entry, ts: Date.now() });
  const trimmed = existing.slice(-MAX_ENTRIES);
  await chrome.storage.local.set({ [KEY]: trimmed });
}

export async function getLogs(): Promise<LogEntry[]> {
  const result = await chrome.storage.local.get(KEY);
  const raw = result[KEY];
  if (!Array.isArray(raw)) return [];
  const parsed = z.array(LogEntrySchema).safeParse(raw);
  return parsed.success ? parsed.data : [];
}

export async function clearLogs(): Promise<void> {
  await chrome.storage.local.remove(KEY);
}

export const MAX_LOG_ENTRIES = MAX_ENTRIES;
