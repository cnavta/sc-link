import { BoundedFifo } from './fifo';

describe('BoundedFifo', () => {
  it('keeps insertion order', () => {
    const q = new BoundedFifo<number>(5);
    [1, 2, 3].forEach((n) => q.push(n));
    expect(q.shift()).toBe(1);
    q.push(4);
    expect(q.toArray()).toEqual([2, 3, 4]);
    expect(q.size).toBe(3);
  });

  it('drops and returns the oldest item when full', () => {
    const q = new BoundedFifo<number>(3);
    expect([1, 2, 3].map((n) => q.push(n))).toEqual([{}, {}, {}]);
    expect(q.push(4)).toEqual({ dropped: 1 });
    expect(q.push(5)).toEqual({ dropped: 2 });
    expect(q.toArray()).toEqual([3, 4, 5]);
    expect(q.size).toBe(3);
  });

  it('works with capacity 1', () => {
    const q = new BoundedFifo<string>(1);
    q.push('a');
    expect(q.push('b')).toEqual({ dropped: 'a' });
    expect(q.peek()).toBe('b');
    expect(q.shift()).toBe('b');
    expect(q.shift()).toBeUndefined();
  });

  it('never exceeds capacity 500 and keeps order across many wrap-arounds', () => {
    const q = new BoundedFifo<number>(500);
    let dropped = 0;
    for (let n = 0; n < 2_000; n += 1) {
      if (q.push(n).dropped !== undefined) dropped += 1;
      if (n % 7 === 0) q.shift();
      expect(q.size).toBeLessThanOrEqual(500);
    }
    const rest = q.toArray();
    expect(rest).toEqual([...rest].sort((a, b) => a - b));
    expect(rest[rest.length - 1]).toBe(1_999);
    expect(dropped).toBeGreaterThan(0);
  });

  it('peek returns the head without removing it', () => {
    const q = new BoundedFifo<number>(2);
    expect(q.peek()).toBeUndefined();
    q.push(7);
    expect(q.peek()).toBe(7);
    expect(q.size).toBe(1);
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects capacity %p', (capacity) => {
    expect(() => new BoundedFifo(capacity)).toThrow(RangeError);
  });
});
