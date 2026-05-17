// Shared round-trip fixtures for the Phase 2 YAML serializer + parser.
//
// Source: 02-RESEARCH.md §YAML Serializer Edge Cases (lines 1040-1059) plus
// the additional behavioral cases enumerated in 02-02-PLAN.md Task 1
// <behavior>. Both __tests__/yaml/serialize.test.ts (forward emit assertions)
// and __tests__/yaml/parse.test.ts (round-trip via parseAndValidate) consume
// these fixtures via `it.each`.
//
// Each entry is `[label, doc]`. `doc` is what we feed serializeYaml; the
// round-trip target is `parseAndValidate(serializeYaml(doc)).doc === doc`.

import type { YamlDoc } from '../../src/lib/yaml/serialize';

export const cases: Array<readonly [string, YamlDoc]> = [
  ['bare scalar', { title: 'Hello World' }],
  ['empty string (D-16)', { author: '' }],
  ['quoted: contains colon', { title: 'Foo: Bar' }],
  ['quoted: leading digit', { title: '2026 Year in Review' }],
  ['quoted: YAML keyword "yes"', { title: 'yes' }],
  ['quoted: YAML keyword uppercase "YES"', { title: 'YES' }],
  ['inline array (D-20)', { tags: ['clippings', 'todo'] }],
  ['empty array', { tags: [] }],
  ['array with quoted item', { tags: ['urgent matter', 'todo'] }],
  [
    'multi-line description (D-22 literal block)',
    { description: 'Line one\nLine two' },
  ],
  ['ISO date string (hyphens trigger quoting)', { created: '2026-05-04' }],
  ['null literal', { author: null }],
  ['empty string distinct from null', { a: null, b: '' }],
  [
    'URL with special chars',
    { source: 'https://example.com/path?q=1&r=2' },
  ],
  [
    'markdown chars in description',
    { description: 'Some [text] with #hashtag' },
  ],
  ['boolean true', { published: true }],
  ['number', { wordCount: 1234 }],
  // BL-05 / 02-REVIEW.md — outer-double-quote bypass. Pre-fix the regex
  // didn't include `"`, so `'"foo"'` round-tripped to `'foo'` (the parser
  // stripped what it thought were YAML quote wrappers). Post-fix the
  // serializer wraps any string containing `"` in double-quotes with `\"`
  // escapes, so the literal quotes survive.
  ['BL-05: contains literal double quotes (wrapped)', { title: '"foo"' }],
  ['BL-05: leading double quote only', { title: '"foo' }],
  ['BL-05: trailing double quote only', { title: 'foo"' }],
  ['BL-05: embedded double quote mid-string', { title: 'foo"bar' }],
];

/**
 * The full 7-key Article default doc shape (D-16). Used by the integration
 * round-trip in defaults.test.ts and by serialize.test.ts Test 14.
 */
export const articleDefaultsFixture: YamlDoc = {
  title: 'My Article',
  source: 'https://example.com',
  author: 'Alice',
  published: '2026-05-01',
  created: '2026-05-04',
  description: 'A short summary',
  tags: ['clippings'],
};
