import { TokenBucket } from './token-bucket';

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('TokenBucket', () => {
  it('grants the first take at once when idle', () => {
    const c = clock();
    const bucket = new TokenBucket({ ratePerSec: 10, now: c.now });
    expect(bucket.msUntilNext()).toBe(0);
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(false);
    expect(bucket.msUntilNext()).toBe(100);
  });

  it('holds 10/s under a burst of 50: never more than 10 takes in any 1 s window', () => {
    const c = clock();
    const bucket = new TokenBucket({ ratePerSec: 10, now: c.now });
    const sentAt: number[] = [];
    let pending = 50;
    // Poll every millisecond as a send loop would.
    while (pending > 0) {
      if (bucket.tryTake()) {
        sentAt.push(c.now());
        pending -= 1;
      } else {
        c.advance(Math.max(1, bucket.msUntilNext()));
      }
    }
    for (let i = 0; i < sentAt.length; i += 1) {
      const inWindow = sentAt.filter((t) => t >= sentAt[i]! && t < sentAt[i]! + 1000).length;
      expect(inWindow).toBeLessThanOrEqual(10);
    }
    // 50 events at 10/s: the first at once, the last 4.9 s later.
    expect(sentAt[49]! - sentAt[0]!).toBe(4_900);
  });

  it('does not accumulate more than its capacity during a quiet period', () => {
    const c = clock();
    const bucket = new TokenBucket({ ratePerSec: 10, now: c.now });
    bucket.tryTake();
    c.advance(60_000);
    expect(bucket.tryTake()).toBe(true);
    expect(bucket.tryTake()).toBe(false);
  });

  it('allows a configured burst capacity', () => {
    const c = clock();
    const bucket = new TokenBucket({ ratePerSec: 5, capacity: 3, now: c.now });
    expect([1, 2, 3, 4].map(() => bucket.tryTake())).toEqual([true, true, true, false]);
    c.advance(200);
    expect(bucket.tryTake()).toBe(true);
  });

  it('never exceeds a fractional-interval rate (3/s) when polled every millisecond', () => {
    const c = clock();
    const bucket = new TokenBucket({ ratePerSec: 3, now: c.now });
    let taken = 0;
    for (let ms = 0; ms <= 3_000; ms += 1) {
      if (bucket.tryTake()) taken += 1;
      c.advance(1);
    }
    // At most t=0 plus one per 333.3 ms over 3 s. Capacity 1 discards the sub-millisecond overshoot of each
    // poll, so the bucket errs on the slow side (9 here), never the fast side.
    expect(taken).toBeLessThanOrEqual(10);
    expect(taken).toBeGreaterThanOrEqual(9);
  });

  it('ignores a clock that goes backwards', () => {
    const c = clock();
    const bucket = new TokenBucket({ ratePerSec: 10, now: c.now });
    bucket.tryTake();
    c.advance(-5_000);
    expect(bucket.tryTake()).toBe(false);
  });

  it('rejects a non-positive rate or capacity below 1', () => {
    expect(() => new TokenBucket({ ratePerSec: 0 })).toThrow(RangeError);
    expect(() => new TokenBucket({ ratePerSec: 1, capacity: 0 })).toThrow(RangeError);
  });

  it('defaults to Date.now', () => {
    expect(new TokenBucket({ ratePerSec: 10 }).tryTake()).toBe(true);
  });
});
