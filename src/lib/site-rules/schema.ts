// src/lib/site-rules/schema.ts
//
// Zod schema for SiteRule (RULES-01).
//
// RESEARCH.md Modification 3 (lines 919-934): v1 extractor literal is
// `'defuddle'` ONLY. CONTEXT.md D-18 lists a sitespecific variant as
// illustrative — DO NOT include in v1. Plan-checker flags dead-code branches
// if a future second extractor literal is added speculatively.
//
// T-RULES-01: urlPattern length-capped at 200 chars (ReDoS defense matching
// the `globToRegex` consumer in `./match.ts`). Glob → regex conversion has
// no nested-quantifier explosion (consecutive `*` → `.*` is harmless), but a
// pathologically long pattern would still cost compile time.
//
// T-RULES-02: urlPattern scheme MUST be http://, https://, or `*://`. Patterns
// starting with chrome-extension://, file://, or javascript: are REJECTED at
// schema parse time so a user rule cannot target the extension's own pages or
// local-file URLs.
//
// `.strict()` rejects unknown top-level keys and prototype-pollution
// payloads (__proto__, constructor, prototype) per the templates-schema
// convention established in src/lib/templates/schema.ts.

import { z } from 'zod';

const URL_PATTERN_MAX = 200;

const UrlPatternSchema = z
  .string()
  .min(1)
  .max(URL_PATTERN_MAX, `urlPattern exceeds ${URL_PATTERN_MAX}-char cap (T-RULES-01)`)
  .refine(
    (s) => /^(https?|\*):\/\//.test(s),
    'urlPattern must start with http://, https://, or *:// (T-RULES-02)',
  );

export const SiteRuleSchema = z
  .object({
    id: z.string().min(1),
    urlPattern: UrlPatternSchema,
    priority: z.enum(['built-in', 'user']),
    extractor: z.literal('defuddle'), // RESEARCH Mod 3 — ONLY 'defuddle' in v1
    contentSelector: z.string().max(500).optional(),
    removeSelectors: z.array(z.string().max(500)).optional(),
    template: z.string().min(1).optional(), // template id (cross-references plan-01 templates)
    lastEditedAt: z.number().int().nonnegative(), // ms epoch; built-ins use 0
  })
  .strict();

export type SiteRule = z.infer<typeof SiteRuleSchema>;
