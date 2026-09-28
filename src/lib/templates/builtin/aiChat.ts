// src/lib/templates/builtin/aiChat.ts
// TMPL-01 / D-09 step 2 — AI chat URL prefixes + schema:@Conversation type.
// Verbatim from RESEARCH.md §Code Examples (lines 1115-1144).
//
// D-44 OUTPUT FORMAT (plan 07-03) — `{{content}}` arrives PRE-SHAPED.
//   Before interpolation, the offscreen pipeline runs `shapeAiChatTurns`
//   (src/lib/site-rules/aichat/headings.ts) over Defuddle's extracted content
//   whenever the resolved template is this one. That transform replaces
//   Defuddle's flat `<p><strong>You</strong></p>` speaker markers with real
//   `<h2>` elements, so the Markdown `{{content}}` expands to carries a
//   `## User` / `## Assistant` (or model-name) heading per conversation turn.
//   That is what makes a clipped chat fold by turn in an outline view and
//   gives each turn a deep-linkable anchor.
//
//   Consequence for anyone editing this template: `noteContentFormat` stays
//   `'{{content}}'`. Do NOT add a heading wrapper here — the headings are
//   already in the content, and adding more would double them. Turn structure
//   is an EXTRACTION concern (it needs the DOM), not a template concern.

import type { Template } from '../schema';

/**
 * Canonical id of the built-in AI-chat template.
 *
 * Exported because the offscreen pipeline keys the D-44 `shapeAiChatTurns`
 * step off it — a string literal duplicated at the call site would silently
 * stop matching if this id ever changed.
 */
export const AI_CHAT_TEMPLATE_ID = 'builtin:ai-chat';

export const aiChatTemplate: Template = {
  id: AI_CHAT_TEMPLATE_ID,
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
