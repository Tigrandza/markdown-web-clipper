// __tests__/_probe/defuddle-node-shape.test.ts
// Wave 0 probe — locks RESEARCH.md A2 (defuddle/node API shape).
// One of these two MUST pass; the failing one's behavior is documented for plan 05.
//
// RECORDED A2 RESULT (do not modify without re-running probe):
//   async-function shape works: true
//   class-constructor shape works: false
//   class-constructor error: TypeError: exported is not a constructor
// → Plan 05 fixture tests MUST use the async-function shape:
//     const result = await Defuddle(document, url, opts);
//   defuddle@0.18.1 + linkedom@0.18.12 — verified 2026-05-03
import { describe, it, expect } from 'vitest';
import { parseHTML } from 'linkedom';
import * as DefuddleNode from 'defuddle/node';

const HTML = `<!doctype html><html><head><title>Probe</title></head>
<body><article><h1>Heading</h1><p>${'word '.repeat(50)}</p></article></body></html>`;

describe('defuddle/node API shape probe', () => {
  it('PROBE: discover whether defuddle/node export is async function or class', async () => {
    const { document } = parseHTML(HTML);
    const exported: any = (DefuddleNode as any).Defuddle ?? (DefuddleNode as any).default;

    // Shape 1: try as async function — `await Defuddle(document, url, opts)`
    let asyncFnResult: any = null;
    let asyncFnError: unknown = null;
    try {
      asyncFnResult = await exported(document, 'https://example.com/probe', {});
    } catch (e) {
      asyncFnError = e;
    }

    // Shape 2: try as class — `new Defuddle(document, { url }).parse()`
    let classResult: any = null;
    let classError: unknown = null;
    try {
      const instance = new exported(document, { url: 'https://example.com/probe' });
      classResult = instance.parse();
    } catch (e) {
      classError = e;
    }

    const asyncWorks = asyncFnResult && typeof asyncFnResult.content === 'string';
    const classWorks = classResult && typeof classResult.content === 'string';

    // eslint-disable-next-line no-console
    console.log('[A2 PROBE] async-function shape works:', asyncWorks);
    // eslint-disable-next-line no-console
    console.log('[A2 PROBE] class-constructor shape works:', classWorks);
    if (asyncFnError) console.log('[A2 PROBE] async error:', String(asyncFnError));
    if (classError) console.log('[A2 PROBE] class error:', String(classError));

    expect(asyncWorks || classWorks).toBe(true);
  });
});
