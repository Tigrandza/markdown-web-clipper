// entrypoints/options/sections/Shortcuts.tsx
// UI-02 closes here (Phase 4 plan-04). Per D-15..D-17:
//   - Per-row [Rebind in Chrome] button (replaces single bottom-of-page button)
//   - Bindings rendered as keyboard-key chips (split shortcut on '+', each
//     segment is a <kbd>); modifier names mapped to Mac/system glyphs (⌥⇧⌃⌘)
//   - Explanatory paragraph (UI-SPEC line 242 verbatim) clarifying Chrome owns
//     the rebind flow; changes take effect immediately, no extension restart.
//   - Live chrome.commands.getAll() refresh on every Options mount preserved
//     (Phase 3 plan-06; D-15.3).
//
// D-16: NO in-page keystroke recorder. RESEARCH §Pattern 3 confirms
// chrome.commands.update does not exist in 2026; redirect to
// chrome://extensions/shortcuts is the only honest path.

import { useEffect, useState } from 'react';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';

interface CmdRow {
  name: string;
  /** Raw shortcut from chrome.commands.getAll (e.g. "Alt+Shift+S" or '' if unbound). */
  shortcut: string;
  description: string;
}

interface Props {
  subroute: string;
}

// LOCKED Mac/system modifier-symbol map (UI-SPEC §Component Inventory lines 325-330).
// Letter / digit keys fall through to a simple uppercase via mapSegment().
const MOD_GLYPH: Record<string, string> = {
  Alt: '⌥',         // ⌥ option
  Option: '⌥',      // ⌥
  Shift: '⇧',       // ⇧
  Ctrl: '⌃',        // ⌃ control
  Control: '⌃',     // ⌃
  Meta: '⌘',        // ⌘ command
  Cmd: '⌘',         // ⌘
  Command: '⌘',     // ⌘
};

function mapSegment(seg: string): string {
  const trimmed = seg.trim();
  return MOD_GLYPH[trimmed] ?? trimmed.toUpperCase();
}

export function ShortcutsSection(_props: Props) {
  const [cmds, setCmds] = useState<CmdRow[]>([]);

  useEffect(() => {
    // D-15.3: live mount-time refresh — always reflect the user's actual
    // bindings, not the wxt.config.ts suggested_key defaults. Pass the raw
    // shortcut string (including '') through so the empty-shortcut "No binding"
    // branch in render actually triggers (Rule 1 fix vs Phase 3 baseline that
    // forced '(unbound)' here and prevented the empty-state copy from ever showing).
    chrome.commands.getAll().then((list) => {
      setCmds(
        list.map((c) => ({
          name: c.name ?? '',
          shortcut: c.shortcut ?? '',
          description: c.description ?? '',
        })),
      );
    });
  }, []);

  function openChromeShortcuts() {
    chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  }

  return (
    <section className="space-y-6">
      <h2 className="text-2xl font-semibold">
        {chrome.i18n.getMessage('ui_shortcuts')}
      </h2>
      {/*
        UI-SPEC line 242 verbatim. After plan 05-03b's i18n codemod, this copy
        lives in public/_locales/en/messages.json under `ui_shortcuts_helper`
        — the Phase-4 plan-04-04 acceptance grep
        (`grep -c 'Click "Rebind in Chrome" on any row' entrypoints/options/...`)
        is now superseded by the equivalent grep against the i18n catalog.
      */}
      <p className="text-sm text-muted-foreground">
        {chrome.i18n.getMessage('ui_shortcuts_helper')}
      </p>

      <div className="grid gap-4">
        {cmds.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {chrome.i18n.getMessage('ui_loading_shortcuts')}
          </p>
        ) : (
          cmds.map((c) => {
            const segments = c.shortcut.split('+').filter(Boolean);
            return (
              <Card key={c.name}>
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">
                    {c.description || c.name}
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-1">
                    {segments.length > 0 ? (
                      segments.map((seg, i) => (
                        <kbd
                          key={i}
                          className="inline-flex items-center justify-center min-w-[1.75rem] h-7 px-1.5 py-0.5 text-xs font-mono border border-zinc-300 dark:border-zinc-700 rounded bg-zinc-50 dark:bg-zinc-800"
                        >
                          {mapSegment(seg)}
                        </kbd>
                      ))
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {chrome.i18n.getMessage('ui_no_binding')}
                      </span>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={openChromeShortcuts}
                  >
                    {chrome.i18n.getMessage('ui_rebind_in_chrome')}
                  </Button>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>
    </section>
  );
}
