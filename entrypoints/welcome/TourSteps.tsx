// entrypoints/welcome/TourSteps.tsx
//
// Quick-260526-1ck (rewrite) — 3-step feature tour (canvas
// .design/project/welcome.jsx lines 45-56). The H2 "How clipping works"
// is DELETED — canvas has no group heading; the numbered cards stand
// alone in a `flex flex-col gap-3` section. Each card carries its
// numbered circle (1/2/3) as a decorative visual ordinal.
//
// Tour body shape: 3-segment for steps 1 + 2 (prefix + Kbd chord +
// suffix), single body string for step 3 (no keyboard chord).
//
//   Step 1: Press <Kbd>⌥</Kbd> <Kbd>⇧</Kbd> <Kbd>S</Kbd> on any page.
//           The popup opens with the page already extracted to Markdown.
//   Step 2: Adjust the title, frontmatter, or content in the popup —
//           or press <Kbd>⌥</Kbd> <Kbd>⇧</Kbd> <Kbd>C</Kbd> to clip the
//           current tab straight to your default destination without
//           opening the popup.
//
// Reality-check on Step 2 copy: `wxt.config.ts` wires Alt+Shift+C to the
// `clip_default` command (lines 76-79) — it clips the active tab to
// whatever destination the user last used. The canvas's "open in a full
// tab" copy was FACTUALLY WRONG (there is no keyboard chord for the
// Edit-in-tab handoff today). We honor the canvas intent of "second
// useful shortcut after ⌥⇧S" but truthfully describe what the chord
// actually does — teaching a fake shortcut would be worse than canvas
// drift (advisor concurred).

import { TourCard } from './TourCard';
import { Kbd } from './Kbd';

export function TourSteps() {
  return (
    <section className="flex flex-col gap-3">
      <TourCard
        num="1"
        title={chrome.i18n.getMessage('welcome_tour_step_1_title')}
        body={
          <>
            {chrome.i18n.getMessage('welcome_tour_step_1_body_prefix')}
            <Kbd>⌥</Kbd> <Kbd>⇧</Kbd> <Kbd>S</Kbd>
            {chrome.i18n.getMessage('welcome_tour_step_1_body_suffix')}
          </>
        }
      />
      <TourCard
        num="2"
        title={chrome.i18n.getMessage('welcome_tour_step_2_title')}
        body={
          <>
            {chrome.i18n.getMessage('welcome_tour_step_2_body_prefix')}
            <Kbd>⌥</Kbd> <Kbd>⇧</Kbd> <Kbd>C</Kbd>
            {chrome.i18n.getMessage('welcome_tour_step_2_body_suffix')}
          </>
        }
      />
      <TourCard
        num="3"
        title={chrome.i18n.getMessage('welcome_tour_step_3_title')}
        body={chrome.i18n.getMessage('welcome_tour_step_3_body')}
      />
    </section>
  );
}
