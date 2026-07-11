# Markdown Web Clipper

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/dpkinbemdemheacegfjbbkclcpbfedif?label=Chrome%20Web%20Store&logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/markdown-web-clipper-save-pages-to-obsidian/dpkinbemdemheacegfjbbkclcpbfedif)
[![Chrome Web Store users](https://img.shields.io/chrome-web-store/users/dpkinbemdemheacegfjbbkclcpbfedif?label=users)](https://chromewebstore.google.com/detail/markdown-web-clipper-save-pages-to-obsidian/dpkinbemdemheacegfjbbkclcpbfedif)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

### ▸ [Add to Chrome — free](https://chromewebstore.google.com/detail/markdown-web-clipper-save-pages-to-obsidian/dpkinbemdemheacegfjbbkclcpbfedif?utm_source=github&utm_medium=readme&utm_campaign=repo) &nbsp;·&nbsp; [Website](https://markdownwebclipper.com/?utm_source=github&utm_medium=readme&utm_campaign=repo)

A web clipper that saves any webpage as clean, high-fidelity Markdown, straight
into your notes — one keystroke, fully local, no account required. HTML to
Markdown conversion that gets code blocks, tables, math, and images right where
other clippers fall short.

Built for people who live in plain-text notes: Obsidian users, developers,
researchers, and anyone piping web content into an LLM. It is a local-first
Manifest V3 Chrome extension, and the output is plain `.md` files — they work
with anything that reads Markdown: Obsidian, Logseq, Joplin, Google NotebookLM.

## Features

- **One-keystroke clip** — turn the current page into clean Markdown instantly.
- **High-fidelity extraction** — Defuddle removes chrome/nav/ads; Turndown +
  GFM + math + footnote conversion preserves code blocks, tables, LaTeX math,
  and footnotes losslessly.
- **Save where your notes live:**
  - Download a `.md` file
  - Copy Markdown to the clipboard
  - Write directly into a single Obsidian vault folder (File System Access)
- **Image modes:** skip images, keep reference URLs, or inline as base64.
- **Built-in templates** — ready-to-use note templates (article, AI chat,
  arXiv) rendered read-only in Options.
- **Built-in site rules** — sensible per-site extraction defaults that apply
  automatically.
- **Privacy-respecting** — no analytics, no remote calls except the image
  fetches you opt into; minimal permissions (`activeTab` at install).

Single-page clip only — clip the page you are on, exactly where you keep
your notes.

## From the blog

- [Life after Pocket: the local-first read-later setup I actually use](https://markdownwebclipper.com/blog/pocket-alternative-markdown-obsidian?utm_source=github&utm_medium=readme&utm_campaign=repo)

## Tech stack

TypeScript (strict) · WXT · React 19 · Tailwind CSS v4 · Zustand · Zod ·
CodeMirror 6 · Defuddle · Turndown (+ Joplin GFM) · idb · Vitest · Playwright.

## Development

Requires Node 18+ and [pnpm](https://pnpm.io/) 9+.

```bash
pnpm install        # install dependencies
pnpm dev            # run the extension in dev mode (loads .output/chrome-mv3)
pnpm build          # production build → .output/chrome-mv3
pnpm test           # unit + component tests (Vitest)
pnpm typecheck      # TypeScript strict typecheck
pnpm verify         # typecheck + test + build + manifest/bundle/i18n audits
```

Load the unpacked extension from `.output/chrome-mv3/` via
`chrome://extensions` → "Load unpacked".

## License

Licensed under the MIT License. See [LICENSE](LICENSE).
