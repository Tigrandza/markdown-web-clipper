import { describe, it, expect } from 'vitest';
import {
  ClipRequestSchema,
  ProcessHtmlSchema,
  ProcessResultSchema,
  ErrorResponseSchema,
  CopyToClipboardSchema,
  DownloadMarkdownSchema,
  PickVaultFolderSchema,
  SaveToVaultSchema,
  FetchImageBatchSchema,
  ImageFetchProgressSchema,
  ObsidianOpenSchema,
  ClipperMessageSchema,
  // Phase 3 additions:
  ApplyTemplateSchema,
  GetTemplateListSchema,
  RunPickerSchema,
  PickerResultSchema,
  RunSiteRuleSchema,
  // Phase 07.1 plan-02 (guided completion — REQ-AICHAT-02):
  GuidedClipFinalizeSchema,
} from '../../src/lib/messages/types';

describe('ClipRequestSchema', () => {
  it('accepts valid clip request', () => {
    const r = ClipRequestSchema.safeParse({
      type: 'CLIP_REQUEST',
      html: '<p>x</p>',
      url: 'https://e.com',
      mode: 'auto',
    });
    expect(r.success).toBe(true);
  });

  it('rejects missing mode', () => {
    const r = ClipRequestSchema.safeParse({ type: 'CLIP_REQUEST', html: '', url: '' });
    expect(r.success).toBe(false);
  });

  it('rejects invalid mode value', () => {
    const r = ClipRequestSchema.safeParse({
      type: 'CLIP_REQUEST',
      html: '',
      url: '',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      mode: 'invalid' as any,
    });
    expect(r.success).toBe(false);
  });
});

describe('ProcessHtmlSchema', () => {
  it('accepts mode=auto/full-page/selection', () => {
    for (const mode of ['auto', 'full-page', 'selection'] as const) {
      const r = ProcessHtmlSchema.safeParse({
        type: 'PROCESS_HTML',
        html: '',
        url: '',
        mode,
      });
      expect(r.success).toBe(true);
    }
  });
});

describe('ProcessResultSchema', () => {
  it('accepts full result with metadata', () => {
    const r = ProcessResultSchema.safeParse({
      ok: true,
      markdown: '# t',
      title: 't',
      wordCount: 200,
      fallbackTriggered: false,
      metadata: { author: '', published: '', description: '', domain: 'e.com' },
    });
    expect(r.success).toBe(true);
  });
});

describe('ErrorResponseSchema', () => {
  it('accepts error with optional stack', () => {
    expect(
      ErrorResponseSchema.safeParse({ ok: false, error: { message: 'x' } }).success
    ).toBe(true);
    expect(
      ErrorResponseSchema.safeParse({
        ok: false,
        error: { message: 'x', stack: 'trace' },
      }).success
    ).toBe(true);
  });

  it('accepts error without code field (Phase 1 backward compat)', () => {
    const r = ErrorResponseSchema.safeParse({ ok: false, error: { message: 'foo' } });
    expect(r.success).toBe(true);
  });

  it('accepts error.code = NEEDS_REPROMPT', () => {
    const r = ErrorResponseSchema.safeParse({
      ok: false,
      error: { message: 'foo', code: 'NEEDS_REPROMPT' },
    });
    expect(r.success).toBe(true);
  });

  it('accepts error.code = CAP_HIT', () => {
    const r = ErrorResponseSchema.safeParse({
      ok: false,
      error: { message: 'foo', code: 'CAP_HIT' },
    });
    expect(r.success).toBe(true);
  });

  it('accepts error.code = IMAGE_FETCH_FAIL', () => {
    const r = ErrorResponseSchema.safeParse({
      ok: false,
      error: { message: 'foo', code: 'IMAGE_FETCH_FAIL' },
    });
    expect(r.success).toBe(true);
  });

  it('accepts error.code = YAML_INVALID', () => {
    const r = ErrorResponseSchema.safeParse({
      ok: false,
      error: { message: 'foo', code: 'YAML_INVALID' },
    });
    expect(r.success).toBe(true);
  });

  it('rejects error.code = NOT_A_REAL_CODE', () => {
    const r = ErrorResponseSchema.safeParse({
      ok: false,
      error: { message: 'foo', code: 'NOT_A_REAL_CODE' },
    });
    expect(r.success).toBe(false);
  });
});

describe('CopyToClipboardSchema', () => {
  it('requires text:string', () => {
    expect(
      CopyToClipboardSchema.safeParse({ type: 'COPY_TO_CLIPBOARD', text: 'hi' }).success
    ).toBe(true);
    expect(
      CopyToClipboardSchema.safeParse({ type: 'COPY_TO_CLIPBOARD' }).success
    ).toBe(false);
  });
});

describe('DownloadMarkdownSchema', () => {
  it('requires markdown + filename', () => {
    expect(
      DownloadMarkdownSchema.safeParse({
        type: 'DOWNLOAD_MARKDOWN',
        markdown: '# t',
        filename: 't',
      }).success
    ).toBe(true);
    expect(
      DownloadMarkdownSchema.safeParse({
        type: 'DOWNLOAD_MARKDOWN',
        markdown: '# t',
      }).success
    ).toBe(false);
  });
});

// --- Phase 2 schemas -------------------------------------------------------

describe('PickVaultFolderSchema', () => {
  it('accepts bare PICK_VAULT_FOLDER message', () => {
    const r = PickVaultFolderSchema.safeParse({ type: 'PICK_VAULT_FOLDER' });
    expect(r.success).toBe(true);
  });

  it('accepts extra fields (Zod strips by default)', () => {
    const r = PickVaultFolderSchema.safeParse({
      type: 'PICK_VAULT_FOLDER',
      extra: 'junk',
    });
    expect(r.success).toBe(true);
  });

  it('rejects wrong literal type', () => {
    const r = PickVaultFolderSchema.safeParse({ type: 'PICK_VAULT' });
    expect(r.success).toBe(false);
  });
});

describe('SaveToVaultSchema', () => {
  it('accepts a fully-formed save request', () => {
    const r = SaveToVaultSchema.safeParse({
      type: 'SAVE_TO_VAULT',
      markdown: '# foo',
      title: 'My Article',
      vaultId: 'uuid-1',
      imageMode: 'reference',
      images: [],
    });
    expect(r.success).toBe(true);
  });

  it('rejects missing vaultId', () => {
    const r = SaveToVaultSchema.safeParse({
      type: 'SAVE_TO_VAULT',
      markdown: '# foo',
      title: 'My Article',
      imageMode: 'reference',
      images: [],
    });
    expect(r.success).toBe(false);
  });

  it('rejects invalid imageMode', () => {
    const r = SaveToVaultSchema.safeParse({
      type: 'SAVE_TO_VAULT',
      markdown: '# foo',
      title: 'My Article',
      vaultId: 'uuid-1',
      imageMode: 'invalid',
      images: [],
    });
    expect(r.success).toBe(false);
  });

  it('accepts imageMode in the three allowed values', () => {
    for (const imageMode of ['skip', 'reference', 'base64'] as const) {
      const r = SaveToVaultSchema.safeParse({
        type: 'SAVE_TO_VAULT',
        markdown: '# foo',
        title: 'My Article',
        vaultId: 'uuid-1',
        imageMode,
        images: [],
      });
      expect(r.success).toBe(true);
    }
  });

  it('accepts images array with {url, filename, base64?} shape', () => {
    const r = SaveToVaultSchema.safeParse({
      type: 'SAVE_TO_VAULT',
      markdown: '# foo',
      title: 'My Article',
      vaultId: 'uuid-1',
      imageMode: 'base64',
      images: [
        { url: 'https://a/b.png', filename: 'b.png' },
        { url: 'https://c/d.png', filename: 'd.png', base64: 'iVBORw0KGgo=' },
      ],
    });
    expect(r.success).toBe(true);
  });

  // W-08 / 02-REVIEW.md — duplicate URLs in the images array would cause
  // the offscreen handler's url→filename Map to silently keep the LAST
  // entry, and the orphan-cleanup pass would then delete files that
  // belonged to the earlier-keyed entry. The schema refine now rejects
  // this at the boundary.
  it('W-08: rejects duplicate image URLs in the images array', () => {
    const r = SaveToVaultSchema.safeParse({
      type: 'SAVE_TO_VAULT',
      markdown: '# foo',
      title: 'My Article',
      vaultId: 'uuid-1',
      imageMode: 'base64',
      images: [
        { url: 'https://a/b.png', filename: 'b.png' },
        { url: 'https://a/b.png', filename: 'b-2.png' }, // duplicate URL
      ],
    });
    expect(r.success).toBe(false);
  });

  it('W-08: accepts unique URLs even when filenames collide', () => {
    const r = SaveToVaultSchema.safeParse({
      type: 'SAVE_TO_VAULT',
      markdown: '# foo',
      title: 'My Article',
      vaultId: 'uuid-1',
      imageMode: 'base64',
      images: [
        { url: 'https://a/b.png', filename: 'photo.png' },
        { url: 'https://c/d.png', filename: 'photo-2.png' },
      ],
    });
    expect(r.success).toBe(true);
  });
});

describe('FetchImageBatchSchema', () => {
  it('accepts a valid batch fetch request', () => {
    const r = FetchImageBatchSchema.safeParse({
      type: 'FETCH_IMAGE_BATCH',
      urls: ['https://a/b.png', 'https://c/d.jpg'],
      maxConcurrency: 4,
      cap: 100,
    });
    expect(r.success).toBe(true);
  });

  it('rejects maxConcurrency=0 (must be positive int)', () => {
    const r = FetchImageBatchSchema.safeParse({
      type: 'FETCH_IMAGE_BATCH',
      urls: [],
      maxConcurrency: 0,
      cap: 100,
    });
    expect(r.success).toBe(false);
  });

  it('rejects cap=-1 (must be positive int)', () => {
    const r = FetchImageBatchSchema.safeParse({
      type: 'FETCH_IMAGE_BATCH',
      urls: [],
      maxConcurrency: 4,
      cap: -1,
    });
    expect(r.success).toBe(false);
  });
});

describe('ImageFetchProgressSchema', () => {
  it('accepts a valid progress message', () => {
    const r = ImageFetchProgressSchema.safeParse({
      type: 'IMAGE_FETCH_PROGRESS',
      current: 5,
      total: 12,
    });
    expect(r.success).toBe(true);
  });

  it('does not enforce ordering — current > total still passes (UI handles)', () => {
    const r = ImageFetchProgressSchema.safeParse({
      type: 'IMAGE_FETCH_PROGRESS',
      current: 13,
      total: 12,
    });
    expect(r.success).toBe(true);
  });

  it('rejects current as string', () => {
    const r = ImageFetchProgressSchema.safeParse({
      type: 'IMAGE_FETCH_PROGRESS',
      current: '5',
      total: 12,
    });
    expect(r.success).toBe(false);
  });
});

describe('ObsidianOpenSchema', () => {
  it('accepts an obsidian:// URI', () => {
    const r = ObsidianOpenSchema.safeParse({
      type: 'OBSIDIAN_OPEN',
      uri: 'obsidian://new?file=foo&content=bar',
    });
    expect(r.success).toBe(true);
  });

  it('rejects URI without obsidian:// prefix', () => {
    const r = ObsidianOpenSchema.safeParse({
      type: 'OBSIDIAN_OPEN',
      uri: 'https://obsidian.md/foo',
    });
    expect(r.success).toBe(false);
  });
});

describe('ClipperMessageSchema discriminated union', () => {
  it('round-trips PICK_VAULT_FOLDER', () => {
    const r = ClipperMessageSchema.safeParse({ type: 'PICK_VAULT_FOLDER' });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.type).toBe('PICK_VAULT_FOLDER');
  });

  it('round-trips SAVE_TO_VAULT', () => {
    const r = ClipperMessageSchema.safeParse({
      type: 'SAVE_TO_VAULT',
      markdown: '# t',
      title: 't',
      vaultId: 'v1',
      imageMode: 'skip',
      images: [],
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.type).toBe('SAVE_TO_VAULT');
  });

  it('round-trips FETCH_IMAGE_BATCH', () => {
    const r = ClipperMessageSchema.safeParse({
      type: 'FETCH_IMAGE_BATCH',
      urls: [],
      maxConcurrency: 4,
      cap: 100,
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.type).toBe('FETCH_IMAGE_BATCH');
  });

  it('round-trips IMAGE_FETCH_PROGRESS', () => {
    const r = ClipperMessageSchema.safeParse({
      type: 'IMAGE_FETCH_PROGRESS',
      current: 1,
      total: 2,
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.type).toBe('IMAGE_FETCH_PROGRESS');
  });

  it('round-trips OBSIDIAN_OPEN', () => {
    const r = ClipperMessageSchema.safeParse({
      type: 'OBSIDIAN_OPEN',
      uri: 'obsidian://new?file=x',
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.type).toBe('OBSIDIAN_OPEN');
  });

  it('rejects unknown type', () => {
    const r = ClipperMessageSchema.safeParse({ type: 'UNKNOWN' });
    expect(r.success).toBe(false);
  });
});

// --- Phase 3 schemas (templates + site rules + picker) ---------------------

describe('ApplyTemplateSchema', () => {
  it('accepts URL with empty schemaOrgTypes (default)', () => {
    const r = ApplyTemplateSchema.safeParse({
      type: 'APPLY_TEMPLATE',
      url: 'https://example.com',
      schemaOrgTypes: [],
    });
    expect(r.success).toBe(true);
  });

  it('applies default empty array when schemaOrgTypes omitted', () => {
    const r = ApplyTemplateSchema.safeParse({
      type: 'APPLY_TEMPLATE',
      url: 'https://example.com',
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.schemaOrgTypes).toEqual([]);
  });

  it('accepts schemaOrgTypes array with type names', () => {
    const r = ApplyTemplateSchema.safeParse({
      type: 'APPLY_TEMPLATE',
      url: 'https://example.com',
      schemaOrgTypes: ['Article', 'NewsArticle'],
    });
    expect(r.success).toBe(true);
  });

  it('rejects missing url', () => {
    const r = ApplyTemplateSchema.safeParse({
      type: 'APPLY_TEMPLATE',
      schemaOrgTypes: [],
    });
    expect(r.success).toBe(false);
  });
});

describe('GetTemplateListSchema', () => {
  it('accepts bare GET_TEMPLATE_LIST message', () => {
    const r = GetTemplateListSchema.safeParse({ type: 'GET_TEMPLATE_LIST' });
    expect(r.success).toBe(true);
  });

  it('rejects wrong literal type', () => {
    const r = GetTemplateListSchema.safeParse({ type: 'GET_TEMPLATES' });
    expect(r.success).toBe(false);
  });
});

describe('RunPickerSchema', () => {
  it("accepts mode: 'content'", () => {
    const r = RunPickerSchema.safeParse({
      type: 'RUN_PICKER',
      tabId: 123,
      mode: 'content',
    });
    expect(r.success).toBe(true);
  });

  it("accepts mode: 'remove'", () => {
    const r = RunPickerSchema.safeParse({
      type: 'RUN_PICKER',
      tabId: 1,
      mode: 'remove',
    });
    expect(r.success).toBe(true);
  });

  it("rejects mode: 'other'", () => {
    const r = RunPickerSchema.safeParse({
      type: 'RUN_PICKER',
      tabId: 1,
      mode: 'other',
    });
    expect(r.success).toBe(false);
  });

  it('rejects negative tabId', () => {
    const r = RunPickerSchema.safeParse({
      type: 'RUN_PICKER',
      tabId: -1,
      mode: 'content',
    });
    expect(r.success).toBe(false);
  });

  it('rejects non-integer tabId', () => {
    const r = RunPickerSchema.safeParse({
      type: 'RUN_PICKER',
      tabId: 1.5,
      mode: 'content',
    });
    expect(r.success).toBe(false);
  });
});

describe('PickerResultSchema', () => {
  it('accepts a non-empty selector', () => {
    const r = PickerResultSchema.safeParse({
      type: 'PICKER_RESULT',
      selector: '.foo',
      mode: 'content',
    });
    expect(r.success).toBe(true);
  });

  it('accepts empty-string selector (cancel signal — D-15 Esc cancel)', () => {
    const r = PickerResultSchema.safeParse({
      type: 'PICKER_RESULT',
      selector: '',
      mode: 'content',
    });
    expect(r.success).toBe(true);
  });

  it("rejects mode: 'other'", () => {
    const r = PickerResultSchema.safeParse({
      type: 'PICKER_RESULT',
      selector: '.foo',
      mode: 'other',
    });
    expect(r.success).toBe(false);
  });
});

describe('RunSiteRuleSchema', () => {
  it('accepts a URL', () => {
    const r = RunSiteRuleSchema.safeParse({
      type: 'RUN_SITE_RULE',
      url: 'https://example.com/article',
    });
    expect(r.success).toBe(true);
  });

  it('rejects missing url', () => {
    const r = RunSiteRuleSchema.safeParse({ type: 'RUN_SITE_RULE' });
    expect(r.success).toBe(false);
  });
});

describe('ClipperMessageSchema — Phase 3 union members', () => {
  it('round-trips APPLY_TEMPLATE', () => {
    const r = ClipperMessageSchema.safeParse({
      type: 'APPLY_TEMPLATE',
      url: 'https://e.com',
      schemaOrgTypes: [],
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.type).toBe('APPLY_TEMPLATE');
  });

  it('round-trips GET_TEMPLATE_LIST', () => {
    const r = ClipperMessageSchema.safeParse({ type: 'GET_TEMPLATE_LIST' });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.type).toBe('GET_TEMPLATE_LIST');
  });

  it('round-trips RUN_PICKER', () => {
    const r = ClipperMessageSchema.safeParse({
      type: 'RUN_PICKER',
      tabId: 7,
      mode: 'content',
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.type).toBe('RUN_PICKER');
  });

  it('round-trips PICKER_RESULT', () => {
    const r = ClipperMessageSchema.safeParse({
      type: 'PICKER_RESULT',
      selector: '#main',
      mode: 'remove',
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.type).toBe('PICKER_RESULT');
  });

  it('round-trips RUN_SITE_RULE', () => {
    const r = ClipperMessageSchema.safeParse({
      type: 'RUN_SITE_RULE',
      url: 'https://e.com',
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.type).toBe('RUN_SITE_RULE');
  });
});

describe('ProcessHtmlSchema — Phase 3 templateId + siteRule fields', () => {
  it('accepts message WITHOUT templateId / siteRule (Phase 1/2 back-compat)', () => {
    const r = ProcessHtmlSchema.safeParse({
      type: 'PROCESS_HTML',
      html: '',
      url: 'https://e.com',
      mode: 'auto',
    });
    expect(r.success).toBe(true);
  });

  it('accepts templateId string', () => {
    const r = ProcessHtmlSchema.safeParse({
      type: 'PROCESS_HTML',
      html: '',
      url: 'https://e.com',
      mode: 'auto',
      templateId: 'builtin:article',
    });
    expect(r.success).toBe(true);
  });

  it('accepts a fully-formed siteRule', () => {
    const r = ProcessHtmlSchema.safeParse({
      type: 'PROCESS_HTML',
      html: '',
      url: 'https://arxiv.org/abs/1234.56789',
      mode: 'auto',
      siteRule: {
        id: 'builtin:arxiv',
        urlPattern: 'https://arxiv.org/abs/*',
        priority: 'built-in',
        extractor: 'defuddle',
        contentSelector: '#abs',
        lastEditedAt: 0,
      },
    });
    expect(r.success).toBe(true);
  });

  it('rejects siteRule with prohibited extractor literal', () => {
    const r = ProcessHtmlSchema.safeParse({
      type: 'PROCESS_HTML',
      html: '',
      url: 'https://e.com',
      mode: 'auto',
      siteRule: {
        id: 'x',
        urlPattern: 'https://*',
        priority: 'user',
        extractor: 'site-specific', // RESEARCH Mod 3 — not allowed in v1
        lastEditedAt: 0,
      },
    });
    expect(r.success).toBe(false);
  });
});

describe('ProcessResultSchema — Phase 3 yamlDoc / noteName / templateId fields', () => {
  it('accepts result WITHOUT Phase 3 fields (Phase 1/2 back-compat)', () => {
    const r = ProcessResultSchema.safeParse({
      ok: true,
      markdown: '# t',
      title: 't',
      wordCount: 200,
      fallbackTriggered: false,
      metadata: { author: '', published: '', description: '', domain: 'e.com' },
    });
    expect(r.success).toBe(true);
  });

  it('accepts result WITH Phase 3 fields', () => {
    const r = ProcessResultSchema.safeParse({
      ok: true,
      markdown: 'body only',
      title: 't',
      wordCount: 200,
      fallbackTriggered: false,
      metadata: { author: '', published: '', description: '', domain: 'e.com' },
      yamlDoc: { title: 't', tags: ['clippings'] },
      noteName: 'My Article',
      templateId: 'builtin:article',
    });
    expect(r.success).toBe(true);
  });
});

describe('ErrorResponseSchema — Phase 3 error codes', () => {
  it('accepts error.code = TEMPLATE_INVALID', () => {
    const r = ErrorResponseSchema.safeParse({
      ok: false,
      error: { message: 'foo', code: 'TEMPLATE_INVALID' },
    });
    expect(r.success).toBe(true);
  });

  it('accepts error.code = PICKER_CANCELLED', () => {
    const r = ErrorResponseSchema.safeParse({
      ok: false,
      error: { message: 'foo', code: 'PICKER_CANCELLED' },
    });
    expect(r.success).toBe(true);
  });

  it('accepts error.code = SITE_RULE_INVALID', () => {
    const r = ErrorResponseSchema.safeParse({
      ok: false,
      error: { message: 'foo', code: 'SITE_RULE_INVALID' },
    });
    expect(r.success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Phase 07.1 plan-02 (REQ-AICHAT-02 / D-07.1-5)
// ---------------------------------------------------------------------------

describe('GuidedClipFinalizeSchema — the guided clip crossing into the SW', () => {
  it.each(['auto', 'full-page'])('accepts mode = %s', (mode) => {
    const r = GuidedClipFinalizeSchema.safeParse({
      type: 'GUIDED_CLIP_FINALIZE',
      mode,
    });
    expect(r.success).toBe(true);
  });

  it('rejects selection mode — a selection clip is never guided', () => {
    const r = GuidedClipFinalizeSchema.safeParse({
      type: 'GUIDED_CLIP_FINALIZE',
      mode: 'selection',
    });
    expect(r.success).toBe(false);
  });

  it('carries NO html — the SW re-captures rather than trusting page-supplied markup (T-07.1-04)', () => {
    const r = GuidedClipFinalizeSchema.safeParse({
      type: 'GUIDED_CLIP_FINALIZE',
      mode: 'auto',
      html: '<p>everything the page would like us to save</p>',
    });
    // .strict(): an unexpected field is a parse FAILURE, not a field the SW
    // quietly ignores while a reader assumes it was used.
    expect(r.success).toBe(false);
  });

  it('is reachable through the ClipperMessageSchema union the SW safeParses', () => {
    const r = ClipperMessageSchema.safeParse({
      type: 'GUIDED_CLIP_FINALIZE',
      mode: 'auto',
    });
    expect(r.success).toBe(true);
    expect(r.success && r.data.type).toBe('GUIDED_CLIP_FINALIZE');
  });
});

describe('ErrorResponseSchema — GUIDED_PENDING (07.1 plan-02)', () => {
  it('accepts the held-clip code the popup branches on', () => {
    const r = ErrorResponseSchema.safeParse({
      ok: false,
      error: { message: 'scroll to the top', code: 'GUIDED_PENDING' },
    });
    expect(r.success).toBe(true);
  });
});
