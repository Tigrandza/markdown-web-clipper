// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { waitForDomStable } from '../../src/lib/dom/waitForDomStable';

describe('waitForDomStable', () => {
  it('resolves after quietMs with no mutations', async () => {
    const start = Date.now();
    await waitForDomStable({ quietMs: 50, timeoutMs: 500 });
    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(50);
    expect(elapsed).toBeLessThan(200);
  });

  it('resolves before hard timeout when DOM is quiet', async () => {
    const start = Date.now();
    await waitForDomStable({ quietMs: 30, timeoutMs: 800 });
    expect(Date.now() - start).toBeLessThan(300);
  });

  it('hard timeout fires when mutations are continuous', async () => {
    const interval = setInterval(() => {
      const div = document.createElement('div');
      div.textContent = String(Math.random());
      document.body.appendChild(div);
    }, 20);
    const start = Date.now();
    await waitForDomStable({ quietMs: 200, timeoutMs: 400 });
    clearInterval(interval);
    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(380);
    expect(elapsed).toBeLessThan(700);
  });

  it('uses default args (quietMs=600, timeoutMs=4000) when none provided', async () => {
    const start = Date.now();
    await waitForDomStable();
    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(550);
    expect(elapsed).toBeLessThan(900);
  });
});
