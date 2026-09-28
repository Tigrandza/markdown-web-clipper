// scripts/compare-capture/capture.ts
// Clips every case with every clipper and writes raw outputs. Run with
//   pnpm compare:capture [--only <caseId>] [--clipper <name>]
// Requirements: pnpm build (Clipper), Obsidian Web Clipper + MarkSnip installed
// in the owner's Chrome, bin/cgtool built and Accessibility-trusted.
//
// Two ways to trigger a clip, chosen per extension's permissions:
//  - Obsidian Web Clipper has <all_urls>: open popup.html as a popup WINDOW from
//    its service worker; Playwright can click inside it.
//  - MarkSnip and Clipper only have activeTab: a popup opened that way cannot
//    read the tab. Send the real OS shortcut via cgtool instead, which is a
//    genuine gesture and grants activeTab.
import { chromium, type BrowserContext, type Page } from 'playwright';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { tmpdir, homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { CASES, CLIPPERS, type Clipper, type CompareCase } from './cases';
import { rawFileName } from './probe';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, '..', '..');
// Output folder: COMPARE_OUT wins; otherwise the landing site's raw folder when
// this runs inside the private repo, else ./compare-output (public source repo).
const OUT = process.env.COMPARE_OUT
  ? resolve(process.env.COMPARE_OUT)
  : existsSync(join(REPO, 'landing'))
    ? join(REPO, 'landing', 'compare-raw')
    : join(REPO, 'compare-output');
const CGTOOL = join(here, 'bin', 'cgtool');
const PROFILE_EXT = join(homedir(), 'Library/Application Support/Google/Chrome/Default/Extensions');
const IDS: Record<Clipper, string | null> = {
  'obsidian-web-clipper': 'cnjifjpddelmedmihgijeibhnjfabmlf',
  marksnip: 'kcbaglhfgbkjdnpeokaamjjkddempipm',
  clipper: null, // built from this repo
};
// macOS virtual keycodes: C = 8, M = 46.
const SHORTCUT: Partial<Record<Clipper, { code: number; mods: string[] }>> = {
  marksnip: { code: 8, mods: ['alt', 'shift'] }, // Alt+Shift+C copy_tab_as_markdown
  clipper: { code: 46, mods: ['alt', 'shift'] }, // Alt+Shift+M copy_default
};
const SENTINEL = '__compare-capture-sentinel__';

interface ResultRecord { caseId: string; clipper: Clipper; file: string; chars: number; ok: boolean; error?: string }
interface Manifest { capturedAt: string; chromium: string; clippers: Partial<Record<Clipper, { version: string }>>; results: ResultRecord[] }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Clipboard I/O goes through cgtool (NSPasteboard, UTF-8). pbpaste re-encodes
// Chromium's clipboard text through the process locale and emits '?' for
// anything it cannot represent — that corrupted the first capture run.
const pbpaste = () => {
  const r = spawnSync(CGTOOL, ['paste'], { maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.toString('utf8') : '';
};
const pbcopy = (s: string) => execFileSync(CGTOOL, ['copy'], { input: s });

function extDir(c: Clipper): string {
  if (c === 'clipper') {
    const d = join(REPO, '.output', 'chrome-mv3');
    if (!existsSync(join(d, 'manifest.json'))) throw new Error(`Run pnpm build first: ${d}`);
    return d;
  }
  const base = join(PROFILE_EXT, IDS[c]!);
  if (!existsSync(base)) throw new Error(`${c} is not installed in Chrome (${base})`);
  const versions = readdirSync(base).sort();
  return join(base, versions[versions.length - 1]);
}
const extVersion = (dir: string) => JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).version as string;

async function launch(c: Clipper): Promise<BrowserContext> {
  const dir = extDir(c);
  const udd = mkdtempSync(join(tmpdir(), `compare-${c}-`));
  const ctx = await chromium.launchPersistentContext(udd, {
    channel: 'chromium',
    headless: false,
    args: [
      `--disable-extensions-except=${dir}`,
      `--load-extension=${dir}`,
      '--window-position=100,100',
      '--window-size=1280,900',
    ],
  });
  await sleep(2500);
  for (const p of ctx.pages().slice(1)) await p.close(); // welcome tabs
  return ctx;
}

async function openArticle(ctx: BrowserContext, url: string): Promise<Page> {
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  // domcontentloaded: SPA pages such as chatgpt.com keep long-polling and never fire 'load'.
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.bringToFront();
  await sleep(3000); // let lazy content settle
  return page;
}

async function clipObsidian(ctx: BrowserContext): Promise<string> {
  const sw = ctx.serviceWorkers().find((s) => s.url().includes(IDS['obsidian-web-clipper']!));
  if (!sw) throw new Error('Obsidian Web Clipper service worker not found');
  pbcopy(SENTINEL);
  await sw.evaluate(() =>
    chrome.windows.create({ url: chrome.runtime.getURL('popup.html'), type: 'popup', width: 420, height: 720, focused: false }),
  );
  await sleep(4000);
  const pop = ctx.pages().find((p) => p.url().includes('popup.html'));
  if (!pop) throw new Error('popup window did not appear');
  await pop.click('#more-btn');
  await pop.getByText('Copy to clipboard').click();
  const md = await waitClipboard();
  await pop.close();
  return md;
}

// Clipper 0.9.0's Alt+Shift+M handler messages the offscreen document without
// creating it first (see the "Fix Alt+Shift+M copy" follow-up task), so in a
// fresh profile the shortcut silently does nothing. Create the document the
// same way the extension's own ensureOffscreenDocument() does. Harmless once
// the fix ships: createDocument is skipped when the context already exists.
async function ensureClipperOffscreen(ctx: BrowserContext): Promise<void> {
  const sw = ctx.serviceWorkers()[0];
  if (!sw) throw new Error('Clipper service worker not found');
  await sw.evaluate(async () => {
    const rt = chrome.runtime as unknown as {
      getContexts: (f: { contextTypes: string[] }) => Promise<unknown[]>;
    };
    const existing = await rt.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (existing.length > 0) return;
    await chrome.offscreen.createDocument({
      url: chrome.runtime.getURL('/offscreen.html'),
      reasons: [chrome.offscreen.Reason.DOM_PARSER, chrome.offscreen.Reason.CLIPBOARD],
      justification: 'compare capture',
    });
  });
}

async function clipViaShortcut(page: Page, c: Clipper): Promise<string> {
  const s = SHORTCUT[c]!;
  if (c === 'clipper') await ensureClipperOffscreen(page.context());
  pbcopy(SENTINEL);
  const g = await page.evaluate(() => ({
    x: window.screenX, y: window.screenY, w: window.outerWidth, h: window.outerHeight, ih: window.innerHeight,
  }));
  const cx = Math.round(g.x + g.w / 2);
  const cy = Math.round(g.y + (g.h - g.ih) + 300);
  execFileSync(CGTOOL, ['click', String(cx), String(cy)]);
  await sleep(400);
  if (!(await page.evaluate(() => document.hasFocus()))) throw new Error('throwaway Chromium did not take focus');
  execFileSync(CGTOOL, ['key', String(s.code), ...s.mods]);
  return waitClipboard();
}

async function waitClipboard(timeoutMs = 20_000): Promise<string> {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const v = pbpaste();
    if (v !== SENTINEL && v.trim().length > 0) return v;
    await sleep(500);
  }
  throw new Error('clipboard did not change within timeout');
}

async function main() {
  const argv = process.argv.slice(2);
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
  const onlyClipper = argv.includes('--clipper') ? (argv[argv.indexOf('--clipper') + 1] as Clipper) : null;
  if (execFileSync(CGTOOL, ['trusted'], { encoding: 'utf8' }).trim() !== 'true') {
    throw new Error('cgtool is not Accessibility-trusted; grant it in System Settings → Privacy & Security → Accessibility');
  }
  mkdirSync(OUT, { recursive: true });
  const manifestPath = join(OUT, 'manifest.json');
  const manifest: Manifest = existsSync(manifestPath)
    ? (JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest)
    : { capturedAt: '', chromium: '', clippers: {}, results: [] };
  const cases: CompareCase[] = CASES.filter((c) => !only || c.id === only);
  for (const c of cases.filter((x) => !x.url)) console.warn(`SKIP ${c.id}: no url (set COMPARE_CHATGPT_URL)`);

  for (const clipper of CLIPPERS.filter((x) => !onlyClipper || x === onlyClipper)) {
    const runnable = cases.filter((x) => x.url);
    if (runnable.length === 0) continue;
    const ctx = await launch(clipper);
    manifest.chromium = ctx.browser()?.version() ?? 'unknown';
    manifest.clippers[clipper] = { version: extVersion(extDir(clipper)) };
    for (const c of runnable) {
      const file = rawFileName(c.id, clipper);
      const rec: ResultRecord = { caseId: c.id, clipper, file, chars: 0, ok: false };
      try {
        const page = await openArticle(ctx, c.url);
        const md = clipper === 'obsidian-web-clipper' ? await clipObsidian(ctx) : await clipViaShortcut(page, clipper);
        writeFileSync(join(OUT, file), md);
        rec.chars = md.length;
        rec.ok = true;
        console.log(`ok   ${clipper.padEnd(20)} ${c.id.padEnd(28)} ${md.length} chars`);
      } catch (e) {
        rec.error = (e as Error).message;
        console.log(`FAIL ${clipper.padEnd(20)} ${c.id.padEnd(28)} ${rec.error}`);
      }
      manifest.results = manifest.results.filter((r) => !(r.caseId === c.id && r.clipper === clipper));
      manifest.results.push(rec);
    }
    await ctx.close();
  }
  manifest.capturedAt = new Date().toISOString();
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`wrote ${manifestPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
