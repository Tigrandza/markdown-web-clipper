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

import { useEffect } from 'react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Toaster } from '@/components/ui/sonner';
import { ClipTab } from './components/ClipTab';
import { EditTab } from './components/EditTab';
// Phase 7 plan 07-02 — post-clip review prompt (D-39/D-40). Mounted as a
// DISTINCT row above <Tabs>, deliberately outside the slot-3 alert mutex
// (CloudSync > Obsidian > Frontmatter) inside ClipTab and unrelated to the
// Phase 5 welcome/feedback surfaces (UI-SPEC alert-mutex note). It renders
// null until the 5th successful clip, so mounting it unconditionally costs
// nothing before the threshold.
import { ReviewPromptBanner } from './components/ReviewPromptBanner';
import { useClipperStore } from './store';
// quick-260809-skf / quick-260809-w9a — conditional popup height. While the
// review banner renders the popup is the at-rest height PLUS the banner's own
// measured box, clamped at Chrome's 600px ceiling; at-rest 460px otherwise.
// Both numbers live in style.css — this module writes only the measured delta.
import { applyBannerHeight } from './popupHeight';

// T-1-02 mitigation: no raw-HTML-injection escape hatch is used in this
// component or any child. React 19 JSX auto-escaping handles all dynamic
// text safely.
export default function App() {
  const editTabActive = useClipperStore((s) => s.editTabActive);
  // quick-260809-skf — the SAME shared slice ReviewPromptBanner writes.
  const reviewBannerVisible = useClipperStore((s) => s.reviewBannerVisible);
  // quick-260809-w9a — …and the height that same banner measures off itself.
  const reviewBannerHeight = useClipperStore((s) => s.reviewBannerHeight);

  // Write --review-banner-height on <html> so it inherits to body and #root
  // (the elements that carry the popup's box in style.css). VISIBILITY IS THE
  // GATE, the height is only the amount: when the banner is not rendering we
  // write 0, which removes the property and hands layout back to the at-rest
  // height — so a stale measurement can never size an absent banner.
  useEffect(() => {
    applyBannerHeight(
      reviewBannerVisible ? reviewBannerHeight : 0,
      document.documentElement,
    );
  }, [reviewBannerVisible, reviewBannerHeight]);

  function handleSettingsClick() {
    chrome.runtime.openOptionsPage();
    // UI-SPEC §Settings tab activation: close the popup immediately so the
    // options page becomes the user's next focus. The 1-line copy in the
    // Settings TabsContent below only renders for the ~150ms it takes for
    // window.close() to dispatch.
    window.close();
  }

  return (
    <div className="w-[300px] h-full flex flex-col bg-card text-foreground">
      <ReviewPromptBanner />
      <Tabs defaultValue="clip" className="flex flex-col flex-1">
        <TabsList className="w-full grid grid-cols-3">
          <TabsTrigger value="clip">Clip</TabsTrigger>
          {/* Fix A (quick-260518-vsa) — the disabled Edit tab is a plain
              disabled <button>; its "why disabled" explanation is the
              always-rendered inline hint below the TabsList (the prior
              quick-260518-uhq Radix hover surface was clipped by the
              300×460 overflow:hidden popup and never visible). editTabActive
              / disabled / aria-label semantics are unchanged. */}
          <TabsTrigger
            value="edit"
            disabled={!editTabActive}
            aria-label="Edit"
          >
            Edit
          </TabsTrigger>
          <TabsTrigger
            value="settings"
            onClick={handleSettingsClick}
            aria-label="Settings"
          >
            Settings
          </TabsTrigger>
        </TabsList>

        {/* Fix A (quick-260518-vsa) — inline disabled-Edit-tab hint. Only
            slot that works in a 300px overflow:hidden popup (the disabled
            Edit TabsContent is unreachable while the tab is disabled).
            text-xs + px-4 keeps it inside the popup width (wrap is fine);
            disappears the moment editTabActive flips true. Reuses the
            existing i18n key — no new key added. */}
        {!editTabActive && (
          <p className="text-[11px] text-muted-foreground px-3 pt-1 leading-tight">
            {chrome.i18n.getMessage('ui_edit_tab_disabled_hint')}
          </p>
        )}

        <TabsContent
          value="clip"
          className="flex-1 overflow-hidden p-3 mt-0"
        >
          <ClipTab />
        </TabsContent>
        <TabsContent value="edit" className="flex-1 overflow-hidden mt-0">
          <EditTab />
        </TabsContent>
        <TabsContent
          value="settings"
          className="flex-1 overflow-hidden p-3 mt-0 text-xs text-muted-foreground flex items-center justify-center"
        >
          Opening settings…
        </TabsContent>
      </Tabs>

      {/* Sonner toast portal — wired by Phase 1/2 toasts + plan-05 Re-save toasts */}
      <Toaster position="bottom-center" />
    </div>
  );
}
