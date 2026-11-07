// P3 Safari: tell the user where a saved Markdown file went. Safari saves
// in two different places (see safariSave.ts), and a file the app writes
// does not show in Safari's own Downloads list, so "Saved as X" alone left
// users looking in the wrong place.

import type { SafariSaveResult } from './safariSave';

/** Toast text for a Safari save, or null when the reply has no location. */
export function safariSaveToast(reply: Partial<SafariSaveResult> | undefined): string | null {
  if (!reply?.savedTo || !reply.filename) return null;
  return chrome.i18n.getMessage(
    reply.savedTo === 'downloads-folder' ? 'toast_saved_to_downloads_folder' : 'toast_saving_safari_download',
    [reply.filename],
  );
}
