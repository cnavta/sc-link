/**
 * Token-bucket pacing between the FIFO and the socket (technical-architecture 5.3): the gateway has no rate
 * limit, so sc-link holds itself to SC_LINK_MAX_EVENTS_PER_SEC. Capacity defaults to 1 (sprint-5-f6d469 P-4):
 * events leave at most every 1000 / rate ms, so no second ever carries more than the rate, while a single
 * event after a quiet period still goes at once.
 */
export interface TokenBucketOptions {
  ratePerSec: number;
  capacity?: number;
  /** Milliseconds clock; injectable for tests. */
  now?: () => number;
}

export class TokenBucket {
  private readonly intervalMs: number;
  private readonly capacity: number;
  private readonly now: () => number;
  private tokens: number;
  private last: number;

  constructor(options: TokenBucketOptions) {
    if (!(options.ratePerSec > 0)) throw new RangeError('TokenBucket ratePerSec must be positive');
    this.capacity = options.capacity ?? 1;
    if (!(this.capacity >= 1)) throw new RangeError('TokenBucket capacity must be at least 1');
    this.intervalMs = 1000 / options.ratePerSec;
    this.now = options.now ?? Date.now;
    this.tokens = this.capacity;
    this.last = this.now();
  }

  private refill(): void {
    const t = this.now();
    const elapsed = Math.max(0, t - this.last);
    this.last = t;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed / this.intervalMs);
  }

  /** Takes one token if available. */
  tryTake(): boolean {
    this.refill();
    // A small epsilon absorbs floating-point drift from fractional refills (e.g. 1000 / 3 ms intervals).
    if (this.tokens >= 1 - 1e-9) {
      this.tokens = Math.max(0, this.tokens - 1);
      return true;
    }
    return false;
  }

  /** Milliseconds until the next token is available (0 when one is available now). */
  msUntilNext(): number {
    this.refill();
    if (this.tokens >= 1 - 1e-9) return 0;
    return Math.ceil((1 - this.tokens) * this.intervalMs);
  }
}
