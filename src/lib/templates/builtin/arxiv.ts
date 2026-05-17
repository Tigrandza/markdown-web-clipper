// src/lib/templates/builtin/arxiv.ts
// TMPL-01 / D-09 step 2 — arXiv URL patterns + schema:@ScholarlyArticle.
// Verbatim from RESEARCH.md §Code Examples (lines 1146-1175).
// arXiv URL shape: https://arxiv.org/abs/2401.12345
// arxiv id extraction is a v2 filter (|split:); for v1 we settle for the URL.

import type { Template } from '../schema';

export const arxivTemplate: Template = {
  id: 'builtin:arxiv',
  schemaVersion: '0.1.0',
  name: 'arXiv',
  behavior: 'create',
  noteNameFormat: '{{title|safe_name}}',
  path: 'Clippings',
  noteContentFormat: '{{content}}',
  imageMode: 'reference', // arXiv figure URLs are stable
  triggers: [
    'https://arxiv.org/abs/',
    'https://arxiv.org/pdf/',
    'https://arxiv.org/html/',
    'schema:@ScholarlyArticle',
  ],
  properties: [
    { name: 'title', value: '{{title}}', type: 'text' },
    { name: 'authors', value: '{{author}}', type: 'multitext' },
    { name: 'url', value: '{{url}}', type: 'text' },
    { name: 'published', value: '{{published}}', type: 'date' },
    { name: 'description', value: '{{description}}', type: 'text' },
    { name: 'tags', value: 'paper, arxiv', type: 'multitext' },
  ],
};
