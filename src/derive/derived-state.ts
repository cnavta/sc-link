import type { Place } from './types';

/**
 * Per-connection memory of the derived-event detectors (sprint-7-648e35 P-4). One slot per rule; a slot is
 * `undefined` while its sub-frame is unknown (P-7), and the first frame that fills it is a baseline that never
 * fires. Everything is cleared by `reset()` on each new telemetry connection (new `linkSessionId`), so a change
 * that happens during a reconnect is missed by design. The memory is bounded: a fixed number of slots, each of
 * a fixed shape, however many frames pass.
 */
export interface LocationMemory {
  /** The last location reported (or the baseline). */
  emitted: Place;
  /** A different location seen since, waiting to hold for `locationStableMs`. */
  candidate?: Place;
  candidateSinceMs?: number;
}

export interface QuantumMemory {
  /** Quantum drive state without its prefix (`IDLE`, `TRAVELING`, ...). */
  state: string;
  /** Last known destination while aligning or traveling. */
  destination?: { id?: string; name?: string };
  /** Game time `TRAVELING` was entered; absent when the connection started mid-travel. */
  travelStartedMs?: number;
}

export interface ObjectiveMemory {
  /** `contractId`, or `title` when the contract has no id. */
  key: string;
  completed: number;
  /** Current objective text in the last details seen. */
  objective?: string;
}

export type FuelKind = 'hydrogen' | 'quantum';
export type FuelMemory = Partial<Record<FuelKind, 'armed' | 'low'>>;

export interface MissileMemory {
  active: boolean;
  lastFiredMs?: number;
}

export class DerivedState {
  private session: string | undefined;
  location: LocationMemory | undefined;
  quantum: QuantumMemory | undefined;
  objective: ObjectiveMemory | undefined;
  fuel: FuelMemory | undefined;
  missile: MissileMemory | undefined;

  /** Start a new connection's memory. */
  reset(linkSessionId: string): void {
    this.session = linkSessionId;
    this.location = undefined;
    this.quantum = undefined;
    this.objective = undefined;
    this.fuel = undefined;
    this.missile = undefined;
  }

  get linkSessionId(): string | undefined {
    return this.session;
  }

  /** Number of slots holding a value; at most 6 however many frames pass (memory check, BL-004, BL-014). */
  get size(): number {
    return [this.session, this.location, this.quantum, this.objective, this.fuel, this.missile].filter(
      (v) => v !== undefined,
    ).length;
  }
}
