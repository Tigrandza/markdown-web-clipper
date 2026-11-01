import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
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
  manifest: {
    name: '__MSG_appName__',
    description: '__MSG_appDesc__',
    default_locale: 'en',
    version: '0.10.3',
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
    ],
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
  },
});
