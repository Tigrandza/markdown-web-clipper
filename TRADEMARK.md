# Trademark Audit — Markdown Web Clipper

_Last updated: 2026-05-09 (plan-05-11)_

This document is the DIY trademark audit trail for the Markdown Web
Clipper extension. The extension's name is intentionally a
**descriptive phrase** (file format + product category) and is not
claimed as a brand. We use it as a category descriptor only. This
artifact records the searches we ran (or scheduled to run) before
publishing to the Chrome Web Store, the third-party brand-policy
constraints we operate under, and the proof of the
`markdownwebclipper.com` registration that hosts the listing's
privacy URL and landing page.

## USPTO TESS query log

The following USPTO TESS searches were planned at plan-time
(2026-05-09) and are scheduled to be executed live as part of the
day-1 launch checklist in `docs/OPERATIONAL-RUNBOOK.md`. See that
file for the operator who runs them and pastes the result counts
back into this section before CWS submission.

| # | Query                              | TESS basic-word-mark URL                                                                              | Expected result | Actual run |
|---|------------------------------------|-------------------------------------------------------------------------------------------------------|-----------------|------------|
| 1 | `markdown web clipper`             | `https://tmsearch.uspto.gov/bin/showfield?f=toc&state=4801:abcd&p_search=searchss&p_L=50&BackReference=&p_plural=yes&p_s_PARA1=markdown+web+clipper&p_tagrepl%7E%3A=PARA1%24LD&expr=PARA1+AND+PARA2&p_s_PARA2=&p_tagrepl%7E%3A=PARA2%24LD&p_op_ALL=AND&a_default=search&a_search=Submit+Query&a_search=Submit+Query` | 0 live registered marks (descriptive phrase per §2(e)(1)) | _scheduled — log result here_ |
| 2 | `markdown clipper`                 | _per TESS basic-word-mark search UI for the literal phrase_                                           | 0 live registered marks | _scheduled — log result here_ |
| 3 | `clipmd`                           | _per TESS basic-word-mark search UI for the literal token_                                            | 0 live registered marks | _scheduled — log result here_ |
| 4 | `markdownwebclipper`               | _per TESS basic-word-mark search UI for the chosen-domain token_                                      | 0 live registered marks | _scheduled — log result here_ |

The expected zero-result outcome reflects RESEARCH §3.4: USPTO denies
trademark registration for purely descriptive marks under §2(e)(1) of
the Lanham Act unless secondary meaning is established. "Markdown
Web Clipper" is purely descriptive (markdown = file format; web
clipper = product category), so any prior registrant would have had
to overcome the same descriptiveness bar — making a pre-existing live
mark improbable but not impossible. The day-1 operator must confirm
zero live marks before CWS submission.

## Obsidian brand policy excerpt

Quoted verbatim from <https://obsidian.md/brand> (RESEARCH §3.3):

> "The Obsidian name, logo and app icon are trademarks."
>
> "Please do not edit, change, distort, recolor, or reconfigure the
> Obsidian logo."
>
> "You are free to customize the Obsidian app icon for your personal
> use."
>
> "If you would like to use any of the Obsidian assets commercially,
> please contact us."

The Markdown Web Clipper listing copy, landing page, demo GIF, and
promotional tile **do not** use the Obsidian name in a brand-claiming
position, do not use the Obsidian logo or app icon, and do not imply
official affiliation. We exclusively use the descriptive
"Obsidian-compatible" / "Save Pages to Obsidian" / "for Obsidian"
phrasings (see "Safe phrasings used in listing copy" below).

## CWS prior-listing scan

Scheduled to be executed live as part of the day-1 launch checklist
in `docs/OPERATIONAL-RUNBOOK.md`. Search URLs:

- `https://chromewebstore.google.com/search/markdown%20web%20clipper`
- `https://chromewebstore.google.com/search/markdown%20clipper`

Known prior-listing collisions to document explicitly:

- **Obsidian Web Clipper** (~300k installs) — first-party Obsidian
  product. Our listing must NOT collide on the literal phrase
  "Obsidian Web Clipper". Our `manifest.name` "Markdown Web Clipper"
  is distinguishable; our long description begins with the word
  "Markdown" (not "Obsidian") to make the SEO + reviewer signal
  unambiguous (per RESEARCH §3.5 trip-wire 3).
- **MarkDownload** (MV2, pulled from Chrome Store) — historical
  collision; not currently listed.
- **MarkSnip** (MV3 fork of MarkDownload) — distinguishable name,
  no collision concern.

The day-1 operator pastes any additional collision findings into
this section before CWS submission.

## Descriptive-phrase rationale

Per USPTO §2(e)(1) of the Lanham Act and RESEARCH §3.4:

> "Markdown Web Clipper" is a purely descriptive phrase (markdown =
> file format; web clipper = product category). USPTO denies
> trademark registration for purely descriptive marks under §2(e)(1)
> unless secondary meaning is established.

We do **not** claim the phrase as a brand. We use it as a category
descriptor in `manifest.name`, the listing title, the landing page
H1, and the demo GIF caption. **A trademark registration application
is not pursued for v1**, both because it is unlikely to succeed
(descriptiveness bar) and because the ~$350 USPTO fee is not
justified at the v1 cost basis.

If at v2+ the listing accumulates secondary meaning (large install
base, distinctive UI/branding, third-party reviews), we may revisit
filing for a Supplemental Register application. That decision is
deferred to Phase 6+.

## Domain registered

| Field             | Value                                                |
|-------------------|------------------------------------------------------|
| Domain            | `markdownwebclipper.com`                             |
| Registrar         | **Cloudflare Registrar**                             |
| TLD               | `.com`                                               |
| Registration cost | ~$10/year (Cloudflare at-cost ICANN pricing)         |
| Registration date | _scheduled at day-1 (operator pastes WHOIS evidence)_|
| WHOIS reference   | `whois markdownwebclipper.com` — operator pastes the registrar field, registration date, and expiration date into this row before CWS submission |
| Privacy URL       | `https://markdownwebclipper.com/privacy`             |
| Landing URL       | `https://markdownwebclipper.com/`                    |
| Pro FAQ URL       | `https://markdownwebclipper.com/pro-faq`             |
| Hosting           | Cloudflare Pages (free tier; `landing/` directory)   |

The chosen domain was selected from the D-04 candidate list
(`markdownwebclipper.com`, `clipmd.com`, `md-clipper.com`,
`webtomd.app`) for maximum descriptiveness, .com TLD, and free
Cloudflare Pages integration via Cloudflare Registrar (per RESEARCH
§4.4 landing-page stack recommendation).

## Safe phrasings used in listing copy

Per the Obsidian brand policy excerpt above and RESEARCH §3.3:

**Allowed** (used in listing copy + landing page):
- ✓ "Save Pages to Obsidian"
- ✓ "Obsidian-compatible"
- ✓ "Works with your Obsidian vault"
- ✓ "for Obsidian, Notion, GitHub Gist, and clipboard"

**Forbidden** (never used anywhere — listing, landing, demo,
screenshots, promotional tile):
- ✗ "Obsidian Clipper" (implies official Obsidian product;
  distinguishable from Obsidian's own first-party "Obsidian Web
  Clipper" but still a trademark risk)
- ✗ "Obsidian Web Clipper" (verbatim collision with first-party
  product)
- ✗ Any use of the Obsidian logo or app icon in the demo GIF, the
  promotional tile, the screenshots, or the marquee
- ✗ "Official" / "Approved by Obsidian" / "Built by Obsidian"

The same posture applies to **Notion**, **OpenAI/ChatGPT**, **Claude
(Anthropic)**, and **Gemini (Google)**: descriptive use-case copy is
allowed ("Save ChatGPT conversations"); logo/brand use is forbidden.

The CI gate `scripts/check-trademark.ts` (plan-11 Task 4) asserts
`Obsidian` and `markdownwebclipper.com` and `USPTO`/`TESS` are
present in this file as proof the audit is current.
