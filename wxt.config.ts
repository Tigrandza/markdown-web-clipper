import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';
import { formatStripResult, stripLocaleDescriptions } from './scripts/lib/locale-strip';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  hooks: {
    // quick-261030-gw7: strip the translator-only `description` fields from
    // the non-en locale catalogs on EVERY build. `wxt zip` runs its own build
    // before zipping, so a strip chained after `wxt build` in package.json
    // never reached the zips. Dev builds are skipped: the output is
    // rewritten on every HMR cycle and the size does not matter there.
    'build:done': (wxt) => {
      if (wxt.config.command === 'serve') return;
      wxt.logger.info(formatStripResult(stripLocaleDescriptions(wxt.config.outDir)));
    },
  },
  // quick-261031-3nw (P2 Firefox): `wxt zip -b firefox` also writes a sources
  // zip (the bundles are minified). Keep it to what
  // `pnpm install && pnpm zip:firefox` needs.
  zip: {
    excludeSources: ['e2e/**', 'playwright.config.ts'],
  },
  // Make WXT's reserved `@` alias resolve to `./src/*` (matches shadcn/ui's
  // expected layout). `@` is hardcoded to `<srcDir>`, so we set srcDir to
  // `src` and point entrypointsDir back to project-root `entrypoints/`
  // (entrypointsDir is resolved relative to srcDir).
  srcDir: 'src',
  entrypointsDir: '../entrypoints',
  vite: () => ({
    plugins: [tailwindcss()],
    build: {
      // Phase 5 plan-13f (T-5-DEPLOY-03): production builds emit zero
      // `.map` files. Defense-in-depth alongside the zip-level exclusion
      // applied during `store-assets/clipper-v0.1.0.zip` packaging. Vite
      // defaults emit sourcemaps for code-split chunks even in production;
      // the explicit `false` here guarantees the CWS .zip contains no
      // sourcemap leakage of the lemonSqueezy WORKER_BASE_URL constant or
      // any internal module structure.
      sourcemap: false,
    },
  }),
  // quick-261030-f3c: the manifest branches per `-b` target. Every Firefox
  // branch below is a spread or filter that leaves the chrome/edge object
  // untouched. Runtime feature checks live in src/lib/platform.
  manifest: ({ browser }) => ({
    name: '__MSG_appName__',
    description: '__MSG_appDesc__',
    default_locale: 'en',
    version: '0.12.0',
    // Toolbar + extensions-page icon (committed PNGs under public/icon/).
    // Chrome MV3 picks the closest size for each surface: 16/32 for the
    // toolbar action button, 48 for extensions-page cards, 128 for install
    // prompt + CWS listing.
    icons: {
      16: 'icon/16.png',
      32: 'icon/32.png',
      48: 'icon/48.png',
      128: 'icon/128.png',
    },
    permissions: [
      'activeTab',
      'storage',
      'downloads',
      'contextMenus',
      'scripting',
      'offscreen',
      'clipboardWrite',
      // Firefox has no `chrome.offscreen` and rejects the unknown permission
      // (web-ext lint); its background page runs the offscreen handler.
    ].filter((p) => !(browser === 'firefox' && p === 'offscreen')),
    // Declare host access OPTIONALLY using match-pattern syntax so the
    // optional aggressive-SPA capture mode can call
    // `chrome.permissions.request({origins: ['<all_urls>']})` from a user
    // gesture without granting `<all_urls>` at install. The runtime request
    // payload accepts the literal `<all_urls>` placeholder; the manifest
    // declaration MUST use match-pattern syntax — putting `<all_urls>` here
    // causes Chrome to reject the manifest. Install-time `permissions`
    // array is unchanged.
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    // Toolbar action icon. action.default_popup is auto-derived by WXT from
    // the popup entrypoint; manifest.action.default_icon merges with that.
    action: {
      default_icon: {
        16: 'icon/16.png',
        32: 'icon/32.png',
      },
    },
    commands: {
      '_execute_action': {
        suggested_key: { default: 'Alt+Shift+S' },
        description: 'Open Clipper popup',
      },
      'clip_default': {
        suggested_key: { default: 'Alt+Shift+C' },
        description: 'Clip with default destination',
      },
      'copy_default': {
        suggested_key: { default: 'Alt+Shift+M' },
        description: 'Copy Markdown to clipboard',
      },
      'clip_selection': {
        suggested_key: { default: 'Alt+Shift+X' },
        description: 'Clip selection as Markdown',
      },
    },
    // Firefox needs an add-on ID for MV3 and, since Firefox 140, the
    // built-in data-consent declaration. The free edition sends nothing off
    // the device, so `required: ['none']`. 140 (desktop) and 142 (Android)
    // are the first versions that read data_collection_permissions.
    // The ID is the open-source build's own (src/lib/storeIds.ts
    // FIREFOX_ADDON_ID), not the published Firefox Add-ons listing's.
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: 'markdown-web-clipper@users.noreply.github.com',
              strict_min_version: '140.0',
              data_collection_permissions: {
                required: ['none'],
              },
            },
            gecko_android: { strict_min_version: '142.0' },
          },
        }
      : {}),
  }),
});
