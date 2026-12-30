/**
 * Derived-event thresholds (sprint-7-648e35 P-5). Code constants on purpose: no env var this sprint; revisit
 * after the manual game check. All times are game time (`header.gameTimeUnixMs`), never wall-clock timers.
 */
export interface DeriveThresholds {
  readonly locationStableMs: number;
  readonly fuelLowRatio: number;
  readonly fuelRearmRatio: number;
  readonly missileCooldownMs: number;
}

export const DERIVE_THRESHOLDS: DeriveThresholds = Object.freeze({
  /** A new location must hold this long before `location.changed` fires (debounce). */
  locationStableMs: 2_000,
  /** `fuel.low` fires when a fuel ratio drops below this. */
  fuelLowRatio: 0.15,
  /** ...and is re-armed only once the ratio is back at or above this (hysteresis). */
  fuelRearmRatio: 0.25,
  /** `missile.incoming` fires at most once per this long. */
  missileCooldownMs: 10_000,
});
