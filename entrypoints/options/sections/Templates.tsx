// entrypoints/options/sections/Templates.tsx
// Templates section — free edition: built-in templates rendered READ-ONLY.
// The user create/edit/import/delete surface was removed for the free build
// (single-page clipper, built-ins only). Built-in templates ship with the
// extension and cannot be edited.

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { articleTemplate } from '@/lib/templates/builtin/article';
import { aiChatTemplate } from '@/lib/templates/builtin/aiChat';
import { arxivTemplate } from '@/lib/templates/builtin/arxiv';
import type { Template } from '@/lib/templates/schema';

interface Props {
  subroute: string;
}

export function TemplatesSection(_props: Props) {
  return <TemplatesList />;
}

const BUILTINS: Template[] = [articleTemplate, aiChatTemplate, arxivTemplate];

function TemplatesList() {
  function renderCard(t: Template) {
    // i18n-todo: composition — triggerPreview is assembled from URL trigger
    // strings joined with separators ", " and a count suffix (`, +N more`);
    // the empty-triggers fallback "Default fallback" is also user-facing.
    const triggerPreview =
      t.triggers.length > 0
        ? t.triggers.slice(0, 2).join(', ') +
          (t.triggers.length > 2 ? `, +${t.triggers.length - 2} more` : '')
        : 'Default fallback';
    return (
      <Card key={t.id}>
        <CardHeader className="pb-2 flex-row items-center gap-2 space-y-0">
          <CardTitle className="text-base flex-1">{t.name}</CardTitle>
          <Badge variant="secondary">
            {chrome.i18n.getMessage('ui_badge_built_in')}
          </Badge>
        </CardHeader>
        <CardContent className="text-sm text-zinc-500 dark:text-zinc-400">
          <span className="truncate">{triggerPreview}</span>
        </CardContent>
      </Card>
    );
  }

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold">
          {chrome.i18n.getMessage('ui_templates')}
        </h2>
      </div>

      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        {chrome.i18n.getMessage('ui_built_in_templates_ship_helper')}
      </p>

      <div className="grid gap-3">{BUILTINS.map(renderCard)}</div>
    </section>
  );
}
