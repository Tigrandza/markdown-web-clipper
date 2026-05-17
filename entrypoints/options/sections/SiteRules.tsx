// entrypoints/options/sections/SiteRules.tsx
//
// RULES-04 + UI-02 (Site Rules section). Free edition: built-in site rules
// rendered READ-ONLY. The user create/edit/delete surface was removed for
// the free build. Built-in rules ship with the extension, are auto-applied,
// and cannot be edited.

import { useEffect, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { loadAllRules } from '@/lib/site-rules/registry';
import type { SiteRule } from '@/lib/site-rules/schema';

interface Props {
  subroute: string;
}

export function SiteRulesSection(_props: Props) {
  return <SiteRulesList />;
}

function SiteRulesList() {
  const [builtin, setBuiltin] = useState<SiteRule[]>([]);

  useEffect(() => {
    void loadAllRules().then((all) => {
      setBuiltin(all.builtin);
    });
  }, []);

  function renderCard(rule: SiteRule) {
    // i18n-todo: composition — extractor badge composes the lowercase
    // "defuddle" identifier with an optional " + selectors" suffix.
    const extractorBadge = `defuddle${rule.contentSelector ? ' + selectors' : ''}`;
    const templateLabel =
      rule.template ?? chrome.i18n.getMessage('ui_extractor_auto_marker');
    return (
      <Card key={rule.id}>
        <CardHeader className="pb-2 flex-row items-center gap-2 space-y-0">
          <CardTitle className="text-sm font-mono flex-1 truncate">
            {rule.urlPattern}
          </CardTitle>
          <Badge variant="secondary">{extractorBadge}</Badge>
        </CardHeader>
        <CardContent className="text-sm text-zinc-500 dark:text-zinc-400">
          <span className="truncate">
            {chrome.i18n.getMessage('ui_template_pattern_format', [
              templateLabel,
            ])}
          </span>
        </CardContent>
      </Card>
    );
  }

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-semibold">
          {chrome.i18n.getMessage('ui_site_rules')}
        </h2>
      </div>

      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        {chrome.i18n.getMessage('ui_site_rules_helper')}
      </p>

      <div className="space-y-3">
        <h3 className="text-base font-semibold">
          {chrome.i18n.getMessage('ui_built_in_count_format', [
            String(builtin.length),
          ])}
        </h3>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          {chrome.i18n.getMessage('ui_read_only_override_helper')}
        </p>
        <div className="grid gap-3">
          {builtin.map((r) => renderCard(r))}
        </div>
      </div>
    </section>
  );
}
