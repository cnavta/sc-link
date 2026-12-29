/**
 * Exponential backoff with jitter (technical-architecture 5.1 and 5.3): 1 s, 2 s, 4 s ... capped at 30 s, each
 * delay multiplied by a uniform factor in [1 - jitter, 1 + jitter] and then capped again, so jitter never
 * pushes a wait past the cap. Shared by the telemetry client and (sprint 5) the gateway relay, so it has no
 * telemetry-specific imports.
 */
export interface BackoffOptions {
  initialMs?: number;
  maxMs?: number;
  factor?: number;
  /** Fraction, 0.2 = ±20%. */
  jitter?: number;
  /** Uniform [0, 1); injectable for tests. */
  random?: () => number;
}

export const DEFAULT_BACKOFF = { initialMs: 1000, maxMs: 30_000, factor: 2, jitter: 0.2 } as const;

/** Delay for the given 0-based attempt. */
export function backoffDelay(attempt: number, options: BackoffOptions = {}): number {
  const initialMs = options.initialMs ?? DEFAULT_BACKOFF.initialMs;
  const maxMs = options.maxMs ?? DEFAULT_BACKOFF.maxMs;
  const factor = options.factor ?? DEFAULT_BACKOFF.factor;
  const jitter = options.jitter ?? DEFAULT_BACKOFF.jitter;
  const random = options.random ?? Math.random;
  const base = Math.min(maxMs, initialMs * Math.pow(factor, Math.max(0, attempt)));
  const scale = 1 - jitter + 2 * jitter * random();
  return Math.round(Math.min(maxMs, base * scale));
}

/** Stateful sequence: `next()` returns the next delay, `reset()` starts again at the initial delay. */
export class Backoff {
  private attempt = 0;

  constructor(private readonly options: BackoffOptions = {}) {}

  next(): number {
    const delay = backoffDelay(this.attempt, this.options);
    // Stop growing the exponent once the cap is reached (avoids Infinity on very long outages).
    if (backoffDelay(this.attempt, { ...this.options, jitter: 0 }) < (this.options.maxMs ?? DEFAULT_BACKOFF.maxMs)) {
      this.attempt += 1;
    }
    return delay;
  }

  reset(): void {
    this.attempt = 0;
  }

  get attempts(): number {
    return this.attempt;
  }
}
