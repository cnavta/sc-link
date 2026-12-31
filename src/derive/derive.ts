import type { KnownContract } from '../telemetry/frame-context';
import type { TelemetryFrame } from '../telemetry/frame-types';
import type { DerivedState } from './derived-state';
import { detectFuel } from './fuel';
import { gameTimeMs } from './frame-read';
import { detectLocation } from './location';
import { detectMissile } from './missile';
import { detectObjective } from './objective';
import { detectQuantum } from './quantum';
import { DERIVE_THRESHOLDS, type DeriveThresholds } from './thresholds';
import type { DerivedChange } from './types';

/**
 * Runs every derived-event detector over one (non-resent) frame, in the execution-plan 4.1 order: location,
 * quantum, objective, fuel, missile (BL-010). Pure apart from updating `state`: no timers, no I/O, no logging.
 * Each detector runs in its own try/catch; a detector that throws loses its memory (it re-baselines on the next
 * frame) and is reported in `errors`, and the others still run, so this function never throws.
 *
 * A frame without a decimal `header.sequence` or a valid `header.gameTimeUnixMs` can't be timed or given a
 * deterministic id: nothing runs and `skipped` is true (the caller counts it, like MalformedFrameError).
 */
export type DerivedRule = 'location' | 'quantum' | 'objective' | 'fuel' | 'missile';

export interface DeriveResult {
  changes: DerivedChange[];
  errors: Array<{ rule: DerivedRule; error: unknown }>;
  skipped: boolean;
}

export interface DeriveInput {
  frame: TelemetryFrame;
  contract?: KnownContract;
}

export function derive(
  state: DerivedState,
  input: DeriveInput,
  thresholds: DeriveThresholds = DERIVE_THRESHOLDS,
): DeriveResult {
  const { frame, contract } = input;
  const nowMs = gameTimeMs(frame);
  const sequence = frame.header?.sequence;
  if (nowMs === undefined || typeof sequence !== 'string' || !/^[0-9]+$/.test(sequence)) {
    return { changes: [], errors: [], skipped: true };
  }

  const changes: DerivedChange[] = [];
  const errors: DeriveResult['errors'] = [];
  const run = (rule: DerivedRule, step: () => void, clear: () => void) => {
    try {
      step();
    } catch (error) {
      clear();
      errors.push({ rule, error });
    }
  };

  run(
    'location',
    () => {
      const r = detectLocation(state.location, frame, nowMs, thresholds.locationStableMs);
      state.location = r.memory;
      changes.push(...r.changes);
    },
    () => (state.location = undefined),
  );
  run(
    'quantum',
    () => {
      const r = detectQuantum(state.quantum, frame, nowMs);
      state.quantum = r.memory;
      changes.push(...r.changes);
    },
    () => (state.quantum = undefined),
  );
  run(
    'objective',
    () => {
      const r = detectObjective(state.objective, contract);
      state.objective = r.memory;
      changes.push(...r.changes);
    },
    () => (state.objective = undefined),
  );
  run(
    'fuel',
    () => {
      const r = detectFuel(state.fuel, frame, { lowRatio: thresholds.fuelLowRatio, rearmRatio: thresholds.fuelRearmRatio });
      state.fuel = r.memory;
      changes.push(...r.changes);
    },
    () => (state.fuel = undefined),
  );
  run(
    'missile',
    () => {
      const r = detectMissile(state.missile, frame, nowMs, thresholds.missileCooldownMs);
      state.missile = r.memory;
      changes.push(...r.changes);
    },
    () => (state.missile = undefined),
  );

  return { changes, errors, skipped: false };
}
