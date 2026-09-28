// scripts/compare-capture/cgtool.test.ts
// Compiles the helper and checks the `trusted` subcommand answers with a boolean.
// Does NOT post any input event — this test must be safe on CI and on a laptop
// with someone typing. Skips off macOS: the helper links CoreGraphics and AppKit,
// which exist only there, and Linux CI does ship a `swiftc` (so a compiler check
// alone is not enough — it fails with "no such module 'CoreGraphics'").
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const BUILD = resolve(here, 'build-cgtool.sh');
const BIN = resolve(here, 'bin', 'cgtool');
const canBuild = process.platform === 'darwin' && spawnSync('which', ['swiftc']).status === 0;

describe.skipIf(!canBuild)('cgtool', () => {
  it('builds and answers `trusted` with a boolean', () => {
    const b = spawnSync('bash', [BUILD], { encoding: 'utf8' });
    expect(b.status, b.stderr).toBe(0);
    expect(existsSync(BIN)).toBe(true);
    const r = spawnSync(BIN, ['trusted'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(['true', 'false']).toContain(r.stdout.trim());
  });
  it('round-trips non-ASCII text through copy/paste as UTF-8, restoring the clipboard after', () => {
    const before = spawnSync(BIN, ['paste'], { encoding: 'utf8' });
    const sample = 'é — ✓ thin\u2009space nbsp\u00a0 “quotes” ∑';
    expect(spawnSync(BIN, ['copy'], { input: sample }).status).toBe(0);
    const r = spawnSync(BIN, ['paste'], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(sample);
    if (before.status === 0) spawnSync(BIN, ['copy'], { input: before.stdout });
  });
  it('exits 2 on unknown subcommand', () => {
    const r = spawnSync(BIN, ['bogus'], { encoding: 'utf8' });
    expect(r.status).toBe(2);
  });
});
