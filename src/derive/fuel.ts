import type { TelemetryFrame } from '../telemetry/frame-types';
import type { FuelKind, FuelMemory } from './derived-state';
import { asRecord, finite, vehicleState } from './frame-read';
import type { DetectResult } from './location';
import { derivedChange } from './types';

/**
 * `fuel.low` (execution-plan 4.1): a fuel ratio drops below `lowRatio`; that kind re-arms only at or above
 * `rearmRatio` (hysteresis), so a ratio hovering at the threshold fires once. Hydrogen is a plain proto3 float
 * (absent = 0.0); quantum fuel is optional (absent = the vehicle has no quantum tank, so no quantum rule). No
 * flight instruments is unknown (P-7). At most one fuel event per frame (P-3), hydrogen first: a quantum crossing
 * in the same frame stays armed and fires on the next frame that is still below the threshold.
 */
export interface FuelThresholds {
  lowRatio: number;
  rearmRatio: number;
}

const KINDS: readonly FuelKind[] = ['hydrogen', 'quantum'];

export function detectFuel(
  memory: FuelMemory | undefined,
  frame: TelemetryFrame,
  thresholds: FuelThresholds,
): DetectResult<FuelMemory> {
  const flight = asRecord(vehicleState(frame)?.flight);
  const instruments = asRecord(flight?.instruments);
  if (!instruments) return { memory: undefined, changes: [] };

  const ratios: Partial<Record<FuelKind, number>> = {
    hydrogen: finite(instruments.hydrogenFuel) ?? 0,
    ...(finite(instruments.quantumFuel) !== undefined ? { quantum: finite(instruments.quantumFuel) } : {}),
  };

  const next: FuelMemory = {};
  const changes = [];
  for (const kind of KINDS) {
    const ratio = ratios[kind];
    if (ratio === undefined) continue;
    const previous = memory?.[kind];
    if (previous === undefined) {
      next[kind] = ratio < thresholds.lowRatio ? 'low' : 'armed'; // baseline: never fires
    } else if (previous === 'armed' && ratio < thresholds.lowRatio && changes.length === 0) {
      next[kind] = 'low';
      changes.push(derivedChange('external.sc.fuel.low.v1', { kind, ratio, threshold: thresholds.lowRatio }));
    } else if (previous === 'low' && ratio >= thresholds.rearmRatio) {
      next[kind] = 'armed';
    } else {
      next[kind] = previous;
    }
  }
  return { memory: next, changes };
}
