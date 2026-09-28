# compare-capture

Clips the same five hard pages with Obsidian Web Clipper, MarkSnip and
Markdown Web Clipper, then checks each Markdown output with plain regular
expressions. Results are published at https://markdownwebclipper.com/compare.

macOS only. Two of the three extensions request only `activeTab`, which Chrome
grants on a real user gesture, so the script sends the extension's keyboard
shortcut as an OS-level key event through a small Swift tool (`cgtool`).

## Requirements

- macOS with Xcode Command Line Tools (`swiftc`).
- The app running the script (your terminal) allowed under
  System Settings → Privacy & Security → **Accessibility**. Without it the key
  events are dropped silently and `bin/cgtool trusted` prints `false`.
- Obsidian Web Clipper and MarkSnip installed in your normal Chrome profile.
  They are loaded unpacked from
  `~/Library/Application Support/Google/Chrome/Default/Extensions/<id>/<version>/`
  into a throwaway Chromium profile. Your real profile is never used.
- `pnpm install`, then `pnpm build` so `.output/chrome-mv3` holds this
  extension.

## Run

```bash
bash scripts/compare-capture/build-cgtool.sh
COMPARE_CHATGPT_URL='https://chatgpt.com/share/<id>' pnpm tsx scripts/compare-capture/capture.ts
```

Options: `--only <caseId>` and `--clipper <obsidian-web-clipper|marksnip|clipper>`.
Outputs go to `./compare-output/` (override with `COMPARE_OUT`): one `.md` per
case and clipper, plus `manifest.json` with versions and a timestamp.

Keystrokes and clicks go only to the throwaway Chromium window the script
opens. Do not type in other apps while it runs.

## Files

- `cases.ts`: the five pages and their probes.
- `probe.ts`: pure helpers (`probeOutput`, `excerpt`, `rawFileName`).
- `capture.ts`: the Playwright driver.
- `cgtool.swift`: posts key and mouse events, and reads and writes the
  clipboard through `NSPasteboard`, because `pbpaste` corrupts non-ASCII text
  copied from Chromium.
