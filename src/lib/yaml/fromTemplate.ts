// src/lib/yaml/fromTemplate.ts
// D-12: templates fully OWN frontmatter via the properties array.
// RESEARCH.md Modification 1: replaces the special-cased Article-only
// flow in src/lib/yaml/defaults.ts. Each property's `value` is the
// template-string blueprint; the InterpolatorCtx supplies the runtime
// values; the `type` field controls coercion to YamlValue.
//
// Type coercion table:
//   text / date / datetime → pass through as string
//   multitext              → split on ',', trim, drop empties → string[]
//   number                 → Number(); on non-finite, drop to '' (graceful)
//   checkbox               → 'true' or '1' → true; else false

import type { Template } from '@/lib/templates/schema';
import type { YamlDoc } from '@/lib/yaml/serialize';
import { interpolate, type InterpolatorCtx } from '@/lib/templates/interpolator';

export function buildPropertiesFromTemplate(
  template: Template,
  ctx: InterpolatorCtx,
): YamlDoc {
  const doc: YamlDoc = {};
  for (const prop of template.properties) {
    const raw = interpolate(prop.value, ctx);
    if (prop.type === 'multitext') {
      doc[prop.name] = raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (prop.type === 'number') {
      const n = Number(raw);
      doc[prop.name] = Number.isFinite(n) && raw.trim() !== '' ? n : '';
    } else if (prop.type === 'checkbox') {
      doc[prop.name] = raw === 'true' || raw === '1';
    } else {
      // text / date / datetime — pass through as string
      doc[prop.name] = raw;
    }
  }
  return doc;
}
