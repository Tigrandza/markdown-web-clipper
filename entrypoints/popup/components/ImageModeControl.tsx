// 3-segment image-mode segmented control (UI-SPEC §Image-mode segmented
// control). Lives inside the FrontmatterSection (UI-SPEC §Layout zone 3a).
//
// Segments (D-24, D-25): Skip / Reference URL / Inline base64.
// Default = Reference URL (D-25 — zero network cost; works for every
// destination; aligns with the LLM-paste persona).
// (Co-located image-on-disk mode was removed in the free edition.)
//
// Persistence (D-31): selection writes to chrome.storage.local under
// 'clipper:imageMode' (single global key, NOT per-origin).
//
// Phase 1 BLOCKER #1 reconciliation: every icon-only segment has BOTH
// Tooltip AND aria-label.

import { Ban, Link, FileText } from 'lucide-react';
import {
  ToggleGroup,
  ToggleGroupItem,
} from '@/components/ui/toggle-group';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { useClipperStore } from '../store';
import type { ImageMode } from '@/lib/messages/types';
import { setImageMode as persistImageMode } from '@/lib/images/modes';
import type { ComponentType, SVGProps } from 'react';

interface Segment {
  value: ImageMode;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** sr-only label key exposed via aria-label (UI-SPEC §Copywriting). */
  labelKey: string;
  /** Tooltip key shown on hover (UI-SPEC §Copywriting). */
  tooltipKey: string;
}

const SEGMENTS: readonly Segment[] = [
  { value: 'skip',       Icon: Ban,      labelKey: 'ui_image_mode_skip',          tooltipKey: 'ui_image_mode_skip' },
  { value: 'reference',  Icon: Link,     labelKey: 'ui_image_mode_reference',     tooltipKey: 'ui_image_mode_reference_default' },
  { value: 'base64',     Icon: FileText, labelKey: 'ui_image_mode_inline_base64', tooltipKey: 'ui_image_mode_inline_base64_tooltip' },
];

interface ImageModeControlProps {
  busy: boolean;
}

export function ImageModeControl({ busy }: ImageModeControlProps) {
  const imageMode = useClipperStore((s) => s.imageMode);
  const setImageMode = useClipperStore((s) => s.setImageMode);

  return (
    <ToggleGroup
      type="single"
      value={imageMode}
      onValueChange={(v) => {
        if (!v) return; // ToggleGroup permits empty selection — guard
        const next = v as ImageMode;
        setImageMode(next);
        // D-31 persist globally; await is unnecessary in the hot path because
        // chrome.storage.local writes are fast and the store is already in
        // sync with the UI optimistically.
        void persistImageMode(next);
      }}
      disabled={busy}
      className="h-7"
    >
      {SEGMENTS.map(({ value, Icon, labelKey, tooltipKey }) => (
        <Tooltip key={value}>
          <TooltipTrigger asChild>
            <span className="relative inline-flex items-center">
              <ToggleGroupItem
                value={value}
                aria-label={chrome.i18n.getMessage(labelKey)}
                className="w-[60px] h-7 data-[state=on]:bg-zinc-900 data-[state=on]:text-zinc-50 dark:data-[state=on]:bg-zinc-100 dark:data-[state=on]:text-zinc-900"
              >
                <Icon className="h-4 w-4" />
              </ToggleGroupItem>
            </span>
          </TooltipTrigger>
          <TooltipContent>
            {chrome.i18n.getMessage(tooltipKey)}
          </TooltipContent>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}
