// scripts/compare-capture/cases.ts
// The five hard pages and what each one is expected to break. Probes are
// mechanical checks on the Markdown output; verdicts are written by a human
// after reading the raw files (verdicts.json).
import type { Probe } from './probe';

export type Clipper = 'obsidian-web-clipper' | 'marksnip' | 'clipper';
export const CLIPPERS = ['obsidian-web-clipper', 'marksnip', 'clipper'] as const satisfies readonly Clipper[];
export const CLIPPER_LABEL: Record<Clipper, string> = {
  'obsidian-web-clipper': 'Obsidian Web Clipper',
  marksnip: 'MarkSnip',
  clipper: 'Markdown Web Clipper',
};

export interface CompareCase {
  id: string;
  title: string;
  url: string;
  /** One sentence: what usually breaks on this page. Shown on the page. */
  breaks: string;
  /** Text that marks the interesting region; excerpt() centres on it. */
  anchor: string;
  probes: Probe[];
}

const noRawHtml = (tag: string): Probe => ({
  id: `no-raw-${tag}`,
  label: `No raw <${tag}> HTML`,
  pattern: new RegExp(`<${tag}\\b`, 'i'),
  expect: false,
  ignoreFences: true,
});

export const CASES: CompareCase[] = [
  {
    id: 'wikipedia-periodic-table',
    title: 'Wikipedia: Periodic table',
    url: 'https://en.wikipedia.org/wiki/Periodic_table',
    breaks: 'Cells that span rows or columns get flattened, shifted or dropped. GFM tables cannot express rowspan, so the only lossless output is HTML.',
    anchor: 'Hydrogen',
    probes: [
      { id: 'gfm-table', label: 'Simple tables become GFM tables', pattern: /^\|[^\n]*\|\s*\n\|\s*:?-+/m, expect: true },
      { id: 'grid-intact', label: 'Spanning grid kept intact as an HTML table', pattern: /<table\b[\s\S]{0,4000}?rowspan=/i, expect: true },
      { id: 'no-split-rows', label: 'No table row broken across lines', pattern: /^\|[^\n|]*\n\n/m, expect: false },
      { id: 'no-wiki-attrs', label: 'No MediaWiki attributes leaked into prose', pattern: /<sup about="#mwt|typeof="mw:/, expect: false },
    ],
  },
  {
    id: 'arxiv-attention',
    title: 'arXiv HTML: Attention Is All You Need',
    url: 'https://arxiv.org/html/1706.03762v7',
    breaks: 'Equations come out as Unicode soup, get dropped, or leak MathML.',
    anchor: 'softmax',
    probes: [
      { id: 'display-math', label: 'Display equations as $$ blocks on their own lines', pattern: /^\$\$\s*$/m, expect: true },
      { id: 'no-unicode-latex-dup', label: 'No equation duplicated as Unicode glued to LaTeX', pattern: /softmax\S*\(QK\S*dk\)V\\mathrm/, expect: false },
      { id: 'inline-math', label: 'Inline math as $…$ or \\(…\\)', pattern: /\$[^$\n]+\$|\\\([^)\n]+\\\)/, expect: true },
      { id: 'sqrt-dk', label: 'The √d_k scaling survives as LaTeX', pattern: /\\sqrt\{?\s*d_?\{?k/, expect: true },
      noRawHtml('math'),
    ],
  },
  {
    id: 'github-defuddle-readme',
    title: 'GitHub README: kepano/defuddle',
    url: 'https://github.com/kepano/defuddle',
    breaks: 'Code fences lose their language tag, or indentation is reflowed.',
    anchor: 'npm install',
    probes: [
      { id: 'fenced-lang', label: 'A fence carries a language hint', pattern: /^```(ts|js|typescript|javascript|bash|sh|shell|json)\b/m, expect: true },
      { id: 'import-line', label: 'An import statement survives verbatim', pattern: /^import .+ from ['"]defuddle/m, expect: true },
      noRawHtml('pre'),
    ],
  },
  {
    id: 'chatgpt-share',
    title: 'ChatGPT shared conversation',
    url: process.env.COMPARE_CHATGPT_URL ?? '',
    breaks: 'Who said what is lost, and code inside answers is mangled.',
    anchor: '```',
    probes: [
      { id: 'roles', label: 'Speaker turns are labelled', pattern: /^(#{1,4}\s*|\*\*)(You|User|ChatGPT|Assistant)\b/m, expect: true },
      { id: 'whole-thread', label: 'The first message of the thread is present, not just the visible tail', pattern: /small time-series smoothing library/, expect: true },
      { id: 'fence', label: 'A code fence exists', pattern: /^```/m, expect: true },
      { id: 'display-math', label: 'Display equations as $$ blocks', pattern: /^\$\$\s*$/m, expect: true },
      noRawHtml('div'),
    ],
  },
  {
    id: 'gwern-scaling-hypothesis',
    title: 'gwern.net: The Scaling Hypothesis',
    url: 'https://gwern.net/scaling-hypothesis',
    breaks: 'Footnotes get inlined, dropped, or left as dangling links.',
    anchor: '[^',
    probes: [
      { id: 'footnote-ref', label: 'Footnote references as [^n]', pattern: /\[\^[\w-]+\]/, expect: true },
      { id: 'footnote-def', label: 'Footnote definitions as [^n]:', pattern: /^\[\^[\w-]+\]:/m, expect: true },
      { id: 'no-fn-links', label: 'No footnotes left as #fn links', pattern: /\]\(https?:\/\/[^)\s]*#fn\d+\)/, expect: false },
    ],
  },
];
