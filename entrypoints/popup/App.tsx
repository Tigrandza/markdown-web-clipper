// entrypoints/popup/App.tsx
//
// Phase 3 plan-05: Edit and Settings tabs activate (closes UI-01).
//   - Clip   tab: always enabled — primary surface (Phase 1/2/3 ClipTab).
//   - Edit   tab: enabled when `editTabActive === true` (D-02 — flips on
//                 first successful clip in this popup session). Renders
//                 <EditTab/>; CodeMirror 6 lazy-loads on first mount.
//   - Settings tab: TabsTrigger now enabled (no "Coming soon" hover-card
//                 wrapper). Click handler opens the options page in a new
//                 tab and immediately closes the popup (UI-SPEC §Settings
//                 tab activation). The brief "Opening settings…" copy is
//                 the 1-line filler that flashes while window.close() takes
//                 effect.
//
// Hover-card relocation note: Phase 1/2 wrapped the entire popup in a
// provider for the "Coming soon" Edit/Settings hovers AND the Clip-tab
// Re-capture hover. Phase 3 plan-05 removes the disabled-tab hovers, so
// the only remaining hover consumer is ClipTab itself — the provider now
// lives inside ClipTab.tsx. App.tsx is hover-card-free.
//
// Toaster import note: keep the shadcn-themed `@/components/ui/sonner`
// wrapper (not the bare `sonner` Toaster) — it carries the theme picker
// integration plus the lucide-react icons that the popup relies on.

import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Toaster } from '@/components/ui/sonner';
import { ClipTab } from './components/ClipTab';
import { EditTab } from './components/EditTab';
import { useClipperStore } from './store';

// T-1-02 mitigation: no raw-HTML-injection escape hatch is used in this
// component or any child. React 19 JSX auto-escaping handles all dynamic
// text safely.
export default function App() {
  const editTabActive = useClipperStore((s) => s.editTabActive);

  function handleSettingsClick() {
    chrome.runtime.openOptionsPage();
    // UI-SPEC §Settings tab activation: close the popup immediately so the
    // options page becomes the user's next focus. The 1-line copy in the
    // Settings TabsContent below only renders for the ~150ms it takes for
    // window.close() to dispatch.
    window.close();
  }

  return (
    <div className="w-[300px] h-[460px] flex flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <Tabs defaultValue="clip" className="flex flex-col flex-1">
        <TabsList className="w-full h-9 grid grid-cols-3 rounded-none border-b border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900 p-0">
          <TabsTrigger value="clip" className="text-sm rounded-none">
            Clip
          </TabsTrigger>
          <TabsTrigger
            value="edit"
            className="text-sm rounded-none"
            disabled={!editTabActive}
            aria-label="Edit"
          >
            Edit
          </TabsTrigger>
          <TabsTrigger
            value="settings"
            className="text-sm rounded-none"
            onClick={handleSettingsClick}
            aria-label="Settings"
          >
            Settings
          </TabsTrigger>
        </TabsList>

        <TabsContent
          value="clip"
          className="flex-1 overflow-hidden p-4 mt-0"
        >
          <ClipTab />
        </TabsContent>
        <TabsContent value="edit" className="flex-1 overflow-hidden mt-0">
          <EditTab />
        </TabsContent>
        <TabsContent
          value="settings"
          className="flex-1 overflow-hidden p-4 mt-0 text-xs text-zinc-400"
        >
          Opening settings…
        </TabsContent>
      </Tabs>

      {/* Sonner toast portal — wired by Phase 1/2 toasts + plan-05 Re-save toasts */}
      <Toaster position="bottom-center" />
    </div>
  );
}
