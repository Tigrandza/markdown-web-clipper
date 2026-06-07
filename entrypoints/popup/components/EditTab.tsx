// entrypoints/popup/components/EditTab.tsx
//
// quick-260519-p8a Task 1: EditTab is now a THIN pass-through. The entire
// editor body (frontmatter + lazy CodeMirror + status + dynamic Re-save
// button + token footer) + all 5 destination-aware Re-save handlers moved
// VERBATIM into SharedEditorCore.tsx so the same surface renders
// byte-equivalently in the popup AND the new full-tab edit page
// (entrypoints/edit/).
//
// Behavior is UNCHANGED for the popup: this binds SharedEditorCore to the
// EXISTING popup singleton store (`useClipperStore` from '../store') via
// ClipperStoreProvider — same store instance, same default state, same
// actions, same reset() exclusions as before the extraction. App.tsx is
// untouched: it still renders <EditTab/> behind the editTabActive-gated
// trigger exactly as it did pre-260519-p8a.
//
// The popup is the only surface that gets the "Open in full tab" button
// (Task 4 wires `showOpenInTab`); the edit page omits the prop so the
// button is absent there (one-way handoff).

import { ClipperStoreProvider } from '../storeContext';
import { useClipperStore } from '../store';
import { SharedEditorCore } from './SharedEditorCore';

export function EditTab() {
  return (
    <ClipperStoreProvider store={useClipperStore}>
      {/* The popup is the only surface that gets the "Open in full tab"
          button (one-way handoff). The edit page renders SharedEditorCore
          WITHOUT this prop so the button is absent there. */}
      <SharedEditorCore showOpenInTab />
    </ClipperStoreProvider>
  );
}
