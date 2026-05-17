// src/lib/templates/builtin/aiChat.ts
// TMPL-01 / D-09 step 2 — AI chat URL prefixes + schema:@Conversation type.
// Verbatim from RESEARCH.md §Code Examples (lines 1115-1144).

import type { Template } from '../schema';

export const aiChatTemplate: Template = {
  id: 'builtin:ai-chat',
  schemaVersion: '0.1.0',
  name: 'AI chat',
  behavior: 'create',
  noteNameFormat: '{{title|safe_name}}',
  path: 'Clippings',
  noteContentFormat: '{{content}}',
  imageMode: 'skip', // chats rarely have meaningful images
  triggers: [
    'https://chatgpt.com/share',
    'https://chatgpt.com/c',
    'https://claude.ai/share',
    'https://claude.ai/chat',
    'https://gemini.google.com',
    'https://grok.x.ai',
    'https://x.com/i/grok',
    'schema:@Conversation', // schema.org type fallback (rare)
  ],
  properties: [
    { name: 'title', value: '{{title}}', type: 'text' },
    { name: 'conversation_url', value: '{{url}}', type: 'text' },
    { name: 'site', value: '{{site}}', type: 'text' },
    { name: 'created', value: '{{date}}', type: 'date' },
    { name: 'tags', value: 'ai-chat', type: 'multitext' },
  ],
};
