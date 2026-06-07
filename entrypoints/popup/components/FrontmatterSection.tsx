// Collapsible Frontmatter section (UI-SPEC §Layout zone 3).
//
// Default state collapsed (D-15). Header reads `▸ Frontmatter (YAML, N keys)`
// where N is the keystroke-counted key count of the current YAML draft.
//
// Expanded body (UI-SPEC §Frontmatter section internal layout):
//   3a. Image-mode segmented control (ImageModeControl)
//   3b. Include-frontmatter checkbox (D-19, defaults checked, session-only)
//   3c. Monospace YAML textarea (80px tall, internal scroll)
//   3d. Inline error slot (11px red font under textarea, D-18 + UI-SPEC
//       §Sub-12px exception)
//
// User edits are session-only (D-21) and persisted in the Zustand store.
// Re-expanding shows preserved edits intact (D-23).

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Checkbox } from '@/components/ui/checkbox';
import { Textarea } from '@/components/ui/textarea';
import { useClipperStore } from '../storeContext';
import { ImageModeControl } from './ImageModeControl';

interface FrontmatterSectionProps {
  busy: boolean;
}

/**
 * Best-effort key count from the YAML draft. Counts lines that look like
 * `^[a-z][\w-]*:` so the header label matches what the user sees in the
 * editor. Falls back to 7 (the canonical Article default count) when the
 * draft is empty (popup just opened, before pre-fill).
 */
function keyCount(yamlDraft: string): number {
  const matches = yamlDraft.match(/^[a-z][\w-]*:/gim);
  return matches?.length ?? 7;
}

export function FrontmatterSection({ busy }: FrontmatterSectionProps) {
  const yamlDraft = useClipperStore((s) => s.yamlDraft);
  const setYamlDraft = useClipperStore((s) => s.setYamlDraft);
  const yamlError = useClipperStore((s) => s.yamlError);
  const includeFrontmatter = useClipperStore((s) => s.includeFrontmatter);
  const toggleIncludeFrontmatter = useClipperStore(
    (s) => s.toggleIncludeFrontmatter,
  );
  const isExpanded = useClipperStore((s) => s.isFrontmatterExpanded);
  const toggleExpanded = useClipperStore((s) => s.toggleFrontmatterExpanded);

  const count = keyCount(yamlDraft);

  return (
    <Collapsible open={isExpanded} onOpenChange={toggleExpanded}>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="text-[11px] text-muted-foreground hover:text-foreground transition-colors h-7 w-full text-left font-medium tracking-tight"
          aria-label={chrome.i18n.getMessage('ui_toggle_frontmatter_section')}
        >
          {chrome.i18n.getMessage('ui_frontmatter_section_header', [
            isExpanded ? '▾' : '▸',
            String(count),
          ])}
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-2">
        {/* 3a — image-mode segmented control */}
        <ImageModeControl busy={busy} />

        {/* 3b — Include-frontmatter checkbox (D-19 default ON) */}
        <label className="flex items-center gap-2 text-xs text-foreground">
          <Checkbox
            checked={includeFrontmatter}
            onCheckedChange={toggleIncludeFrontmatter}
            disabled={busy}
            aria-label={chrome.i18n.getMessage(
              'ui_include_frontmatter_this_session_aria',
            )}
          />
          <span>
            {chrome.i18n.getMessage('ui_include_frontmatter_this_session')}
          </span>
        </label>

        {/* 3c — YAML textarea (80px fixed; internal scroll). bg-background-inset
            gives the monospace draft a sunken-well feel, distinct from the
            elevated card surface above it. */}
        <Textarea
          value={yamlDraft}
          onChange={(e) => setYamlDraft(e.target.value)}
          disabled={busy}
          className="h-[80px] font-mono text-[11px] leading-snug bg-background-inset focus-visible:ring-1"
          aria-label={chrome.i18n.getMessage('ui_yaml_frontmatter_editor')}
          spellCheck={false}
        />

        {/* 3d — inline error slot (D-18, 11px sub-12px exception) */}
        {yamlError && (
          <p className="text-[11px] font-medium text-destructive leading-tight">
            {chrome.i18n.getMessage('error_invalid_yaml_at_line', [
              String(yamlError.lineNumber),
              yamlError.message,
            ])}
          </p>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
