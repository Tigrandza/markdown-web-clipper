// entrypoints/options/sections/ImageHandling.tsx
// D-21 + D-25 — Image Handling section. Closes the Phase 2 IMG-01 / IMG-03 /
// D-25 / D-28 carve-outs in the Options page surface.
//
// All four controls bind to the imageHandling.ts schema. Persistence is
// optimistic-write: each onChange fires saveImageHandling without awaiting,
// so the UI stays snappy. The Zod schema clamps min/max ranges as a
// defense-in-depth layer behind the HTML input attributes (T-OPT-IMG-01).

import { useEffect, useState } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import {
  loadImageHandling,
  saveImageHandling,
  type ImageHandlingSettings,
} from '@/lib/options/imageHandling';

interface Props {
  subroute: string;
}

export function ImageHandlingSection(_props: Props) {
  const [s, setS] = useState<ImageHandlingSettings | null>(null);

  useEffect(() => {
    void loadImageHandling().then(setS);
  }, []);

  function update<K extends keyof ImageHandlingSettings>(
    key: K,
    value: ImageHandlingSettings[K],
  ) {
    if (!s) return;
    const next = { ...s, [key]: value };
    setS(next);
    void saveImageHandling(next);
  }

  if (!s) {
    return (
      <div className="text-sm text-zinc-500">
        {chrome.i18n.getMessage('ui_status_loading')}
      </div>
    );
  }

  return (
    <section className="space-y-6">
      <h2 className="text-2xl font-semibold">
        {chrome.i18n.getMessage('ui_image_handling')}
      </h2>

      <div className="space-y-2">
        <label className="text-sm font-medium">
          {chrome.i18n.getMessage('ui_default_image_mode')}
        </label>
        <ToggleGroup
          type="single"
          value={s.defaultMode}
          onValueChange={(v) => {
            if (!v) return; // ToggleGroup permits empty selection — guard
            update('defaultMode', v as ImageHandlingSettings['defaultMode']);
          }}
          className="justify-start"
        >
          <ToggleGroupItem value="skip">
            {chrome.i18n.getMessage('ui_skip')}
          </ToggleGroupItem>
          <ToggleGroupItem value="reference">
            {chrome.i18n.getMessage('ui_field_reference_url')}
          </ToggleGroupItem>
          <ToggleGroupItem value="base64">
            {chrome.i18n.getMessage('ui_image_mode_base64_inline')}
          </ToggleGroupItem>
        </ToggleGroup>
        <p className="text-xs text-zinc-500">
          {/* i18n-todo: composition — leading text in catalog as
              `ui_template_image_mode_fallback_helper`; the `<code>imageMode</code>`
              and trailing `(D-25)` resist a single-key representation. */}
          {chrome.i18n.getMessage('ui_template_image_mode_fallback_helper')}{' '}
          <code>imageMode</code>. (D-25)
        </p>
      </div>

      <Separator />

      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="sizeCapKb">
          {chrome.i18n.getMessage('ui_inline_base64_size_cap_kb')}
        </label>
        <Input
          id="sizeCapKb"
          type="number"
          className="w-32"
          min={10}
          max={2048}
          value={s.sizeCapKb}
          onChange={(e) => update('sizeCapKb', Number(e.target.value))}
        />
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_inline_base64_size_cap_helper')}
        </p>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="concurrency">
          {chrome.i18n.getMessage('ui_concurrent_image_fetches_label')}
        </label>
        <Input
          id="concurrency"
          type="number"
          className="w-32"
          min={1}
          max={8}
          value={s.concurrency}
          onChange={(e) => update('concurrency', Number(e.target.value))}
        />
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_concurrent_image_fetches_helper')}
        </p>
      </div>

      <div className="space-y-2">
        <label className="flex items-center gap-3 text-sm font-medium">
          <Switch
            checked={s.capPerPageEnabled}
            onCheckedChange={(v) => update('capPerPageEnabled', !!v)}
          />
          {chrome.i18n.getMessage('ui_cap_images_per_page')}
        </label>
        <p className="text-xs text-zinc-500">
          {chrome.i18n.getMessage('ui_cap_images_per_page_helper')}
        </p>
      </div>
    </section>
  );
}
