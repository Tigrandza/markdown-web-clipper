// scripts/compare-capture/probe.ts
// Pure helpers shared by capture.ts and render.ts. No I/O here so they stay
// unit-testable.
import type { Clipper } from './cases';

export interface Probe {
  id: string;
  label: string;
  pattern: RegExp;
  /** true: pattern must match to pass. false: a match is a failure. */
  expect: boolean;
  /** Test against the Markdown with fenced code blocks removed (so a README
   *  that documents `<pre>` inside a fence is not counted as leaked HTML). */
  ignoreFences?: boolean;
}

export function stripFences(md: string): string {
  return md.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, '');
}

export function rawFileName(caseId: string, clipper: Clipper): string {
  return `${caseId}--${clipper}.md`;
}

export function probeOutput(md: string, probes: Probe[]): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  const noFences = stripFences(md);
  for (const p of probes) {
    const matched = p.pattern.test(p.ignoreFences ? noFences : md);
    out[p.id] = p.expect ? matched : !matched;
  }
  return out;
}

export function excerpt(
  md: string,
  anchor: string,
  before = 2,
  after = 12,
): { text: string; found: boolean } {
  const lines = md.split('\n');
  const needle = anchor.toLowerCase();
  const idx = lines.findIndex((l) => l.toLowerCase().includes(needle));
  if (idx === -1) {
    return { text: lines.slice(0, before + after + 1).join('\n'), found: false };
  }
  const start = Math.max(0, idx - before);
  return { text: lines.slice(start, idx + after + 1).join('\n'), found: true };
}
