/**
 * One bounded in-memory FIFO between the mapper and the gateway socket (technical-architecture 5.3). It fills
 * while the gateway is down or pacing holds events back; when full, the oldest event is dropped and returned
 * so the caller can count it. A ring buffer, so push and shift are O(1). Nothing is written to disk.
 */
export class BoundedFifo<T> {
  private readonly items: (T | undefined)[];
  private head = 0;
  private count = 0;

  constructor(readonly capacity: number) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) {
      throw new RangeError('BoundedFifo capacity must be a positive integer');
    }
    this.items = new Array<T | undefined>(capacity);
  }

  get size(): number {
    return this.count;
  }

  /** Appends `item`. When the FIFO was full, the oldest item is removed and returned. */
  push(item: T): { dropped?: T } {
    let dropped: T | undefined;
    if (this.count === this.capacity) {
      dropped = this.shift();
    }
    this.items[(this.head + this.count) % this.capacity] = item;
    this.count += 1;
    return dropped === undefined ? {} : { dropped };
  }

  /** The oldest item, without removing it. */
  peek(): T | undefined {
    return this.count === 0 ? undefined : this.items[this.head];
  }

  /** Removes and returns the oldest item. */
  shift(): T | undefined {
    if (this.count === 0) return undefined;
    const item = this.items[this.head];
    this.items[this.head] = undefined;
    this.head = (this.head + 1) % this.capacity;
    this.count -= 1;
    return item;
  }

  /** Items oldest first (tests and shutdown flush). */
  toArray(): T[] {
    return Array.from({ length: this.count }, (_, i) => this.items[(this.head + i) % this.capacity] as T);
  }
}
