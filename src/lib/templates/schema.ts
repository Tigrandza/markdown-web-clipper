// src/lib/templates/schema.ts
// PATTERNS.md §schema layout (lines 100-148); RESEARCH.md §Verified Schema (lines 219-240).
// T-TMPL-01: prototype-pollution mitigation via Zod .strict() — unknown top-level
// keys (including __proto__, constructor, prototype) are REJECTED at parse time.
// T-TMPL-02: ReDoS mitigation — /regex/ trigger forms are length-capped at 200 chars.

import { z } from 'zod';
import { ImageModeEnum } from '@/lib/messages/types';

export const PropertySchema = z
  .object({
    name: z.string().min(1),
    value: z.string(),
    type: z.enum([
      'text',
      'multitext',
      'number',
      'date',
      'datetime',
      'checkbox',
    ]),
  })
  .strict();
export type Property = z.infer<typeof PropertySchema>;

// Trigger forms (RESEARCH.md lines 244-253):
//   - prefix string: "https://chatgpt.com/share"
//   - /regex/ slash-delimited: "/^https:\\/\\/.*\\.wikipedia\\.org.*/"
//   - schema:@Type: "schema:@Article"
// Length cap: 200 chars (T-TMPL-02 ReDoS defense for /regex/ form).
export const TriggerSchema = z.string().max(200);

export const TemplateSchema = z
  .object({
    id: z.string().min(1),
    schemaVersion: z.literal('0.1.0'), // VERIFIED upstream value
    name: z.string().min(1),
    behavior: z
      .enum([
        'create',
        'append-specific-note',
        'append-daily-note',
        'overwrite',
        'append-existing-note',
      ])
      .default('create'),
    noteNameFormat: z.string(),
    path: z.string(),
    noteContentFormat: z.string(),
    properties: z.array(PropertySchema),
    triggers: z.array(TriggerSchema),
    imageMode: ImageModeEnum.optional(), // D-11 our extension
    // upstream `context` field intentionally omitted in v1 (out-of-scope per RESEARCH line 232)
  })
  .strict();
export type Template = z.infer<typeof TemplateSchema>;
