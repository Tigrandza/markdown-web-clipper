// entrypoints/options/Sidebar.tsx
// D-22 sidebar order: General → Templates → Destinations → Site Rules →
// Image Handling → Shortcuts → Privacy → Advanced. Manual <nav> per UI-SPEC
// line 305 (no shadcn `command` / `navigation-menu` complexity).
//
// Width 240px, padding 16px (canonical scale — popup spacing exceptions DO NOT
// cascade here; UI-SPEC lines 122-127).

import type { SectionKey } from './App';

interface SidebarProps {
  active: SectionKey;
}

const ITEMS: ReadonlyArray<readonly [SectionKey, string]> = [
  ['general', chrome.i18n.getMessage('ui_general')],
  ['templates', chrome.i18n.getMessage('ui_templates')],
  ['destinations', chrome.i18n.getMessage('ui_destinations')],
  ['site-rules', chrome.i18n.getMessage('ui_site_rules')],
  ['image-handling', chrome.i18n.getMessage('ui_image_handling')],
  ['shortcuts', chrome.i18n.getMessage('ui_shortcuts')],
  ['privacy', chrome.i18n.getMessage('ui_privacy')],
  ['advanced', chrome.i18n.getMessage('ui_advanced')],
] as const;

export function Sidebar({ active }: SidebarProps) {
  return (
    <nav
      aria-label="Settings sections"
      className="border-r border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 p-4"
    >
      <ul className="space-y-1">
        {ITEMS.map(([id, label]) => (
          <li key={id}>
            <a
              href={`#${id}`}
              aria-current={active === id ? 'page' : undefined}
              className={
                'block px-3 py-2 rounded text-sm transition-colors ' +
                (active === id
                  ? 'bg-zinc-200 dark:bg-zinc-800 font-medium text-zinc-900 dark:text-zinc-100'
                  : 'hover:bg-zinc-200/50 dark:hover:bg-zinc-800/50 text-zinc-700 dark:text-zinc-300')
              }
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
