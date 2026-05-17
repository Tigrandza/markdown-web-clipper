// entrypoints/options/App.tsx
// UI-02 shell: 240px sidebar + flex-grow content pane (D-19, D-22).
// Hash routes: #general, #templates, #templates/<id>, #site-rules,
// #site-rules/<id>, #destinations, #image-handling, #shortcuts, #privacy,
// #advanced. Default landing is #general.
//
// Plan-06 ships 4 FULL sections (General, Shortcuts read-only, Privacy,
// Advanced) and 4 STUB sections (Templates, Destinations, SiteRules,
// ImageHandling) — Wave 6 plans 07/08/09 fill in the stubs.

import { useEffect, useState } from 'react';
import { Sidebar } from './Sidebar';
import { GeneralSection } from './sections/General';
import { TemplatesSection } from './sections/Templates';
import { DestinationsSection } from './sections/Destinations';
import { SiteRulesSection } from './sections/SiteRules';
import { ImageHandlingSection } from './sections/ImageHandling';
import { ShortcutsSection } from './sections/Shortcuts';
import { PrivacySection } from './sections/Privacy';
import { AdvancedSection } from './sections/Advanced';
import { Toaster } from '@/components/ui/sonner';

export type SectionKey =
  | 'general'
  | 'templates'
  | 'destinations'
  | 'site-rules'
  | 'image-handling'
  | 'shortcuts'
  | 'privacy'
  | 'advanced';

const SECTION_COMPONENTS: Record<SectionKey, React.FC<{ subroute: string }>> = {
  'general': GeneralSection,
  'templates': TemplatesSection,
  'destinations': DestinationsSection,
  'site-rules': SiteRulesSection,
  'image-handling': ImageHandlingSection,
  'shortcuts': ShortcutsSection,
  'privacy': PrivacySection,
  'advanced': AdvancedSection,
};

function parseHash(): { section: SectionKey; subroute: string } {
  const h = window.location.hash.slice(1) || 'general';
  const [section = 'general', ...rest] = h.split('/');
  const sec = (section in SECTION_COMPONENTS ? section : 'general') as SectionKey;
  return { section: sec, subroute: rest.join('/') };
}

function App() {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const Section = SECTION_COMPONENTS[route.section];

  return (
    <div className="min-h-screen flex flex-col">
      {/* 48px header bar — UI-SPEC §Outer shell line 287 */}
      <header className="h-12 border-b border-zinc-200 dark:border-zinc-800 px-6 flex items-center justify-between bg-white dark:bg-zinc-900">
        <span className="text-sm font-semibold">Clipper Settings</span>
        {/* Theme toggle reserved for the General section's RadioGroup; header
            keeps its sole job (wordmark + visual anchor). */}
      </header>
      {/* 240px sidebar + flex-grow content pane (UI-SPEC §Outer shell). The
          1280px max width centers the rail+pane combo on wide displays. */}
      <div className="flex-1 grid grid-cols-[240px_1fr] max-w-screen-xl mx-auto w-full">
        <Sidebar active={route.section} />
        {/* Content pane padding 32px (canonical scale); prose sections use
            max-w-3xl per UI-SPEC line 115. */}
        <main className="p-8">
          <div className="max-w-3xl">
            <Section subroute={route.subroute} />
          </div>
        </main>
      </div>
      <Toaster />
    </div>
  );
}

export default App;
