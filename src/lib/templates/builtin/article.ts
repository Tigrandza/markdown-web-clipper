// src/lib/templates/builtin/article.ts
// TMPL-01 / D-09 step 3 — universal fallback. Empty `triggers` array
// signals "matches nothing on its own; ranks below built-ins in autoPick".
// Verbatim from RESEARCH.md §Code Examples (lines 1085-1110).

import type { Template } from '../schema';

export const articleTemplate: Template = {
  id: 'builtin:article',
  schemaVersion: '0.1.0',
  name: 'Article',
  behavior: 'create',
  noteNameFormat: '{{title|safe_name}}',
  path: 'Clippings',
  noteContentFormat: '{{content}}',
  imageMode: 'reference',
  triggers: [],
  properties: [
    { name: 'title', value: '{{title}}', type: 'text' },
    { name: 'source', value: '{{url}}', type: 'text' },
    { name: 'author', value: '{{author}}', type: 'text' },
    { name: 'published', value: '{{published}}', type: 'date' },
    { name: 'created', value: '{{date}}', type: 'date' },
    { name: 'description', value: '{{description}}', type: 'text' },
    { name: 'tags', value: 'clippings', type: 'multitext' },
  ],
};
