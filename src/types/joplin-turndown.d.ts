// Ambient module declarations for @joplin/turndown and @joplin/turndown-plugin-gfm.
//
// The Joplin turndown fork does not ship its own .d.ts files, and there is no
// @types/joplin__turndown package on npm. The fork's runtime API is API-compatible
// with mainline turndown for the surface this project uses (constructor options,
// addRule, use, turndown), so we declare a minimal type surface mirroring
// upstream turndown's documented API.
//
// CRITICAL: Pitfall 1 (RESEARCH.md lines 664-669) — these declarations are
// ONLY for the Joplin fork. The `overrides` entry in pnpm-workspace.yaml aliases
// any transitive `turndown` dependency to `@joplin/turndown` so this is the
// only turndown surface anywhere in the build.

declare module '@joplin/turndown' {
  export interface Options {
    headingStyle?: 'setext' | 'atx';
    hr?: string;
    bulletListMarker?: '-' | '*' | '+';
    codeBlockStyle?: 'indented' | 'fenced';
    fence?: '```' | '~~~';
    emDelimiter?: '_' | '*';
    strongDelimiter?: '__' | '**';
    linkStyle?: 'inlined' | 'referenced';
    linkReferenceStyle?: 'full' | 'collapsed' | 'shortcut';
    br?: string;
    preformattedCode?: boolean;
    blankReplacement?: (content: string, node: HTMLElement) => string;
    keepReplacement?: (content: string, node: HTMLElement) => string;
    defaultReplacement?: (content: string, node: HTMLElement) => string;
  }

  export type Filter =
    | string
    | string[]
    | ((node: HTMLElement, options: Options) => boolean);

  export interface Rule {
    filter: Filter;
    replacement?: (
      content: string,
      node: HTMLElement,
      options: Options,
    ) => string;
  }

  export type Plugin = (service: TurndownService) => void;

  export default class TurndownService {
    constructor(options?: Options);
    options: Options;
    rules: unknown;
    addRule(key: string, rule: Rule): this;
    keep(filter: Filter): this;
    remove(filter: Filter): this;
    use(plugin: Plugin | Plugin[]): this;
    escape(input: string): string;
    turndown(input: string | HTMLElement | Document): string;
  }
}

declare module '@joplin/turndown-plugin-gfm' {
  import type TurndownService from '@joplin/turndown';

  export const gfm: (service: TurndownService) => void;
  export const tables: (service: TurndownService) => void;
  export const strikethrough: (service: TurndownService) => void;
  export const taskListItems: (service: TurndownService) => void;
}
