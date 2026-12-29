import { Backoff, backoffDelay } from './backoff';

describe('backoff', () => {
  it('doubles from 1 s and caps at 30 s with no jitter at random = 0.5', () => {
    const b = new Backoff({ random: () => 0.5 });
    expect(Array.from({ length: 8 }, () => b.next())).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });

  it('reset() starts again at 1 s', () => {
    const b = new Backoff({ random: () => 0.5 });
    b.next();
    b.next();
    b.reset();
    expect(b.next()).toBe(1000);
  });

  it.each([0, 0.25, 0.75, 0.999999])('keeps every delay within ±20%% of its base and never above 30 s (random=%s)', (r) => {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const base = Math.min(30000, 1000 * 2 ** attempt);
      const d = backoffDelay(attempt, { random: () => r });
      expect(d).toBeGreaterThanOrEqual(Math.floor(base * 0.8));
      expect(d).toBeLessThanOrEqual(Math.ceil(base * 1.2));
      expect(d).toBeLessThanOrEqual(30000);
    }
  });

  it('applies the jitter extremes at random = 0 and random -> 1', () => {
    expect(backoffDelay(0, { random: () => 0 })).toBe(800);
    expect(backoffDelay(0, { random: () => 0.999999 })).toBe(1200);
    expect(backoffDelay(5, { random: () => 0 })).toBe(24000);
    expect(backoffDelay(5, { random: () => 0.999999 })).toBe(30000);
  });

  it('stays finite after very many attempts', () => {
    const b = new Backoff({ random: () => 0.5 });
    for (let i = 0; i < 5000; i += 1) b.next();
    expect(b.next()).toBe(30000);
    expect(b.attempts).toBeLessThan(10);
  });

  it('accepts custom options (used by component tests to shorten waits)', () => {
    const b = new Backoff({ initialMs: 10, maxMs: 40, random: () => 0.5 });
    expect([b.next(), b.next(), b.next(), b.next()]).toEqual([10, 20, 40, 40]);
  });
});
