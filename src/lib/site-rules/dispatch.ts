// src/lib/site-rules/dispatch.ts
//
// quick-261102-2ew — the PROCESS_HTML `siteRule` contract, SENDER side.
//
// THE BUG THIS EXISTS TO KILL: offscreen has applied `siteRule.contentSelector`
// / `removeSelectors` as a Defuddle pre-pass since Phase 3, and
// ProcessHtmlSchema has carried an optional `siteRule` for as long. But no
// sender ever put one on the envelope. Only Settings → Site Rules "Test on
// current tab" (RUN_SITE_RULE) resolved a rule, so a user rule changed the
// test preview and never a real clip — on every browser. Found by the Safari
// feature suite on PR #59.
//
// Every PROCESS_HTML sender (popup CLIP_REQUEST, context menu, keyboard copy)
// spreads this next to resolveTemplateForDispatch(), so the D-17
// resolve runs once per clip in the SW, where chrome.storage is reliable.
//
// Free edition: there is no site-rule editor, so in practice the built-in
// rules (the arXiv rule is the one with selectors) are what reaches clips.

import { resolveSiteRule } from './registry';
import type { SiteRule } from './schema';

/**
 * Resolve the best site rule (user > built-in, D-17) for one PROCESS_HTML
 * dispatch. Returns an object to spread into the envelope: `{ siteRule }`
 * when a rule matches, `{}` when none does.
 *
 * Never throws. A storage failure degrades to "no rule", which is the plain
 * Defuddle path — a clip must never be lost to a rule lookup.
 *
 * @param url The CAPTURE envelope's url, not the tab's, so a mid-clip
 *   navigation cannot apply a rule for a different page.
 */
export async function resolveSiteRuleForDispatch(
  url: string,
): Promise<{ siteRule?: SiteRule }> {
  try {
    const siteRule = await resolveSiteRule(url);
    return siteRule ? { siteRule } : {};
  } catch {
    return {};
  }
}
