import { defineConfig } from 'vitest/config';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  test: {
    environment: 'node',
    // Include colocated entrypoint + src/lib tests (e.g.
    // entrypoints/background/offscreen.test.ts) so those file paths are
    // discovered by vitest. Positional CLI args FILTER the include glob —
    // they don't override it; without these entries, a colocated test path
    // passed on the CLI would silently match zero files and exit 0
    // (false-green). Colocated *.test.tsx files use a per-file
    // `// @vitest-environment happy-dom` directive to switch the env; node
    // remains the default so existing tests don't change.
    include: [
      '__tests__/**/*.test.ts',
      '__tests__/**/*.test.tsx',
      'entrypoints/**/*.test.ts',
      'entrypoints/**/*.test.tsx',
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'scripts/**/*.test.ts',
    ],
    globals: true,
    pool: 'forks',
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
});
