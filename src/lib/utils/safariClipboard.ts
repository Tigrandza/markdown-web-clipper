// P3 Safari: Safari allows a clipboard write only while the click that asked
// for it is fresh, and Clipper captures and converts the page first, which
// can take longer (the write then fails with NotAllowedError). Safari does
// accept a ClipboardItem whose value is a Promise: the write is started
// inside the click and the text is supplied when it is ready.

export interface SafariClipboardWrite {
  /** Supply the text and wait until it is on the clipboard. */
  finish(text: string): Promise<void>;
  /** The clip failed: drop the pending write without touching the clipboard. */
  cancel(): void;
}

/** Call synchronously inside the click handler, before any await. */
export function startSafariClipboardWrite(): SafariClipboardWrite {
  let supply!: (blob: Blob) => void;
  let drop!: (reason: Error) => void;
  const pending = new Promise<Blob>((resolve, reject) => {
    supply = resolve;
    drop = reject;
  });
  const write = navigator.clipboard.write([new ClipboardItem({ 'text/plain': pending })]);
  // cancel() rejects the write on purpose; do not report that as unhandled.
  write.catch(() => undefined);
  return {
    finish(text) {
      supply(new Blob([text], { type: 'text/plain' }));
      return write;
    },
    cancel() {
      drop(new Error('clip failed'));
    },
  };
}
