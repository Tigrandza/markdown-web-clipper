// entrypoints/options/sections/General.tsx
// D-21 General — FULL behavior. Renders 6 fields per UI-SPEC §Section: General
// (lines 315-338): theme RadioGroup, default destination Select, default
// extraction mode ToggleGroup, default template Select (Article-only fallback
// in plan-06 — plan-07 wires user templates), noteNameFormat Input,
// includeFrontmatterByDefault Switch.
//
// Storage round-trip via src/lib/options/general.ts (setOption .sync with
// .local fallback). Save is fire-and-forget on every change — toast feedback
// is intentionally OMITTED here (would be noisy on rapid edits); errors
// surface via the underlying setOption helper's automatic .local fallback.

import { useEffect, useState } from 'react';
import {
  RadioGroup,
  RadioGroupItem,
} from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  ToggleGroup,
  ToggleGroupItem,
} from '@/components/ui/toggle-group';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import {
  loadGeneral,
  saveGeneral,
  type GeneralSettings,
} from '@/lib/options/general';

interface Props {
  subroute: string;
}

export function GeneralSection(_props: Props) {
  const [s, setS] = useState<GeneralSettings | null>(null);

  useEffect(() => {
    void loadGeneral().then(setS);
  }, []);

  if (!s) {
    return (
      <section className="space-y-6">
        <h2 className="text-2xl font-semibold">
          {chrome.i18n.getMessage('ui_general')}
        </h2>
        <p className="text-sm text-zinc-500">
          {chrome.i18n.getMessage('ui_status_loading')}
        </p>
      </section>
    );
  }

  function update<K extends keyof GeneralSettings>(
    key: K,
    value: GeneralSettings[K],
  ) {
    if (!s) return;
    const next = { ...s, [key]: value };
    setS(next);
    void saveGeneral(next);
  }

  return (
    <section className="space-y-6">
      <h2 className="text-2xl font-semibold">
        {chrome.i18n.getMessage('ui_general')}
      </h2>

      {/* Theme — RadioGroup, three options inline */}
      <div className="space-y-2">
        <label className="text-sm font-medium">
          {chrome.i18n.getMessage('ui_theme')}
        </label>
        <RadioGroup
          value={s.theme}
          onValueChange={(v) => update('theme', v as GeneralSettings['theme'])}
          className="flex gap-4"
        >
          <label className="flex items-center gap-2 text-sm">
            <RadioGroupItem value="system" id="theme-system" />
            {chrome.i18n.getMessage('ui_theme_system')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <RadioGroupItem value="light" id="theme-light" />
            {chrome.i18n.getMessage('ui_theme_light')}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <RadioGroupItem value="dark" id="theme-dark" />
            {chrome.i18n.getMessage('ui_theme_dark')}
          </label>
        </RadioGroup>
      </div>

      {/* Default destination — Select; matches Phase 2 Destination union */}
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="default-destination">
          {chrome.i18n.getMessage('ui_default_destination_label')}
        </label>
        <Select
          value={s.defaultDestination}
          onValueChange={(v) =>
            update('defaultDestination', v as GeneralSettings['defaultDestination'])
          }
        >
          <SelectTrigger id="default-destination" className="w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="download">
              {chrome.i18n.getMessage('ui_destination_download')}
            </SelectItem>
            <SelectItem value="copy">
              {chrome.i18n.getMessage('ui_destination_copy')}
            </SelectItem>
            <SelectItem value="vault">
              {chrome.i18n.getMessage('ui_destination_fsa_vault')}
            </SelectItem>
            <SelectItem value="obsidian">
              {chrome.i18n.getMessage('ui_destination_obsidian_uri')}
            </SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_default_destination_helper')}
        </p>
      </div>

      {/* Default extraction mode — ToggleGroup, three segments */}
      <div className="space-y-2">
        <label className="text-sm font-medium">
          {chrome.i18n.getMessage('ui_default_extraction_mode')}
        </label>
        <ToggleGroup
          type="single"
          value={s.defaultExtractionMode}
          onValueChange={(v) =>
            v && update('defaultExtractionMode', v as GeneralSettings['defaultExtractionMode'])
          }
        >
          <ToggleGroupItem value="auto">
            {chrome.i18n.getMessage('ui_extraction_mode_auto')}
          </ToggleGroupItem>
          <ToggleGroupItem value="full-page">
            {chrome.i18n.getMessage('ui_full_page')}
          </ToggleGroupItem>
          <ToggleGroupItem value="selection">
            {chrome.i18n.getMessage('ui_selection')}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {/* Default template — Select. Plan-06 ships built-in:article only;
          plan-07 expands the list with user templates + remaining built-ins. */}
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="default-template">
          {chrome.i18n.getMessage('ui_default_template_label')}
        </label>
        <Select
          value={s.defaultTemplateId}
          onValueChange={(v) => update('defaultTemplateId', v)}
        >
          <SelectTrigger id="default-template" className="w-64">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="builtin:article">
              {chrome.i18n.getMessage('ui_template_article')}
            </SelectItem>
            <SelectItem value="builtin:ai-chat">
              {chrome.i18n.getMessage('ui_template_ai_chat')}
            </SelectItem>
            <SelectItem value="builtin:arxiv">
              {chrome.i18n.getMessage('ui_template_arxiv')}
            </SelectItem>
          </SelectContent>
        </Select>
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_default_template_helper')}
        </p>
      </div>

      {/* Note name format — Input with monospace helper text */}
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="noteNameFormat">
          {chrome.i18n.getMessage('ui_default_note_name_format')}
        </label>
        <Input
          id="noteNameFormat"
          className="w-96 font-mono text-sm"
          value={s.noteNameFormat}
          onChange={(e) => update('noteNameFormat', e.target.value)}
        />
        {/* i18n-todo: composition — the leading text "You can use template
            variables. Try" wraps an inline `<code>{{title|safe_name}}</code>`
            element. The rev2 SUMMARY enumerated this as JSX-composition
            residue; future plan can split into a key + JSX joiner. */}
        <p className="text-xs text-zinc-500">
          You can use template variables. Try{' '}
          <code className="font-mono">{'{{title|safe_name}}'}</code>.
        </p>
      </div>

      {/* Include frontmatter by default — Switch */}
      <div className="space-y-2">
        <label className="flex items-center gap-3 text-sm font-medium">
          <Switch
            checked={s.includeFrontmatterByDefault}
            onCheckedChange={(v) => update('includeFrontmatterByDefault', !!v)}
          />
          {chrome.i18n.getMessage('ui_include_frontmatter_by_default')}
        </label>
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_include_frontmatter_helper')}
        </p>
      </div>
    </section>
  );
}
