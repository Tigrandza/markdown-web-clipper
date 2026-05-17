// Local Turndown rule shape mirrored from upstream turndown's TS types.
// Intentionally NOT imported from '@joplin/turndown' — that fork does not
// guarantee a `Rule` type export, and a missing export blocks the whole
// pipeline build (W#1 from checker iteration 1).
//
// The `options` parameter is intentionally typed `unknown` rather than
// `Options` so this interface remains decoupled from the @joplin/turndown
// surface. Rule implementations don't read options today, and using
// `unknown` keeps this type assignable to TurndownService.addRule()
// across both the local and ambient declarations.
export interface TurndownRule {
  filter:
    | string
    | string[]
    | ((node: HTMLElement, options: unknown) => boolean);
  replacement: (
    content: string,
    node: HTMLElement,
    options: unknown,
  ) => string;
}
