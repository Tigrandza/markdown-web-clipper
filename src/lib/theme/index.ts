// src/lib/theme/index.ts — public barrel for the theme helper.
// G3 (UAT.md): consumed by entrypoints/{options,popup}/main.tsx and by
// src/components/ui/sonner.tsx (which reads <html class="dark"> live via
// MutationObserver, see useResolvedTheme).
export { applyTheme, bootstrapTheme } from './apply';
