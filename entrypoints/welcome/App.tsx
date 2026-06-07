// entrypoints/welcome/App.tsx
// Phase 5 plan-15 — welcome page composition root. Four sections in order:
// brand header, pin-the-extension step, 3-step feature tour, feedback
// footer. All strings via chrome.i18n.getMessage per the 8-locale fan-out.
//
// Quick-260526-1ck — outer container dims matched to canvas
// .design/project/welcome.jsx line 9-10:
//   max-w-720, padding 96px 48px 64px, gap 56px.

import { WelcomeHeader } from './WelcomeHeader';
import { PinStep } from './PinStep';
import { TourSteps } from './TourSteps';
import { FeedbackFooter } from './FeedbackFooter';

export default function App() {
  return (
    <div className="min-h-screen bg-background text-foreground-strong">
      <main className="max-w-[720px] mx-auto px-12 pt-24 pb-16 space-y-14">
        <WelcomeHeader />
        <PinStep />
        <TourSteps />
        <FeedbackFooter />
      </main>
    </div>
  );
}
