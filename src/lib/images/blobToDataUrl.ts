/**
 * Convert a Blob to a base64 `data:` URL.
 *
 * Why the `mime` override exists
 * ──────────────────────────────
 * The offscreen base64 image pipeline fetches cross-origin images with
 * `mode: 'no-cors'` because we deliberately do not request `host_permissions`
 * at install time (PRD privacy constraint). Chromium then returns an
 * "opaque response": the response bytes are still readable on the blob
 * (Chromium quirk), but the response's `Content-Type` is hidden — so
 * `blob.type` comes back as the empty string.
 *
 * `FileReader.readAsDataURL` derives the data-URL MIME prefix from
 * `blob.type`. When `blob.type === ''`, the standard says the prefix
 * defaults to `application/octet-stream`, which Obsidian + most Markdown
 * viewers do not render as an image — the user sees a blank or broken
 * image.
 *
 * The fetcher at `src/lib/images/fetcher.ts:276` already resolves the
 * correct MIME from a fallback chain (`blob.type || mimeFromUrl(url) ||
 * 'application/octet-stream'`). This helper accepts that resolved MIME
 * and rewrites the data URL's prefix accordingly. The base64 payload is
 * untouched — we only swap the token between `data:` and the first `;`.
 */
export function blobToDataUrl(blob: Blob, mime?: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result ?? '');
      if (mime && mime.length > 0) {
        // Rewrite only the MIME segment (between `data:` and the first `;`).
        // The base64 payload after `;base64,` is preserved verbatim.
        resolve(raw.replace(/^data:[^;]*/, `data:${mime}`));
      } else {
        resolve(raw);
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}
