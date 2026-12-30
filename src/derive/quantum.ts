import { ENUM_PREFIXES, stripEnumPrefix } from '../filter/context';
import type { TelemetryFrame } from '../telemetry/frame-types';
import type { QuantumMemory } from './derived-state';
import { asRecord, finite, locationName, vehicleState } from './frame-read';
import type { DetectResult } from './location';
import { derivedChange } from './types';

const PREFIX = ENUM_PREFIXES['sc.game.telemetry.v1.QuantumTravelState'];
const TRAVELING = 'TRAVELING';

/**
 * `quantum.started` / `quantum.ended` (execution-plan 4.1): edges into and out of `QUANTUM_TRAVEL_STATE_TRAVELING`.
 * No vehicle sub-frame, or a vehicle without a quantum drive, is unknown (P-7): leaving the seat mid-travel fires
 * no `ended`, and the drive's next appearance is a baseline (so starting mid-travel fires no `started`, but the
 * end of that travel still fires `ended`, without a duration).
 */
export function detectQuantum(
  memory: QuantumMemory | undefined,
  frame: TelemetryFrame,
  nowMs: number,
): DetectResult<QuantumMemory> {
  const travel = asRecord(vehicleState(frame)?.quantumTravel);
  if (!travel) return { memory: undefined, changes: [] };
  // proto3 enum with defaults: false: an unset state is UNSPECIFIED.
  const state = stripEnumPrefix(travel.state, PREFIX) ?? 'UNSPECIFIED';
  const destination = locationName(travel.destination);

  if (!memory) {
    return {
      memory: { state, ...(state === TRAVELING && destination ? { destination } : {}) },
      changes: [],
    };
  }

  if (state === TRAVELING && memory.state !== TRAVELING) {
    const etaSeconds = finite(travel.etaSeconds);
    const remainingDistanceM = finite(travel.remainingDistanceM);
    return {
      memory: { state, travelStartedMs: nowMs, ...(destination ? { destination } : {}) },
      changes: [
        derivedChange('external.sc.quantum.started.v1', {
          state,
          ...(destination ? { destination } : {}),
          ...(etaSeconds !== undefined ? { etaSeconds } : {}),
          ...(remainingDistanceM !== undefined ? { remainingDistanceM } : {}),
        }),
      ],
    };
  }

  if (state !== TRAVELING && memory.state === TRAVELING) {
    return {
      memory: { state },
      changes: [
        derivedChange('external.sc.quantum.ended.v1', {
          state,
          ...(memory.destination ? { destination: memory.destination } : {}),
          ...(memory.travelStartedMs !== undefined ? { durationMs: nowMs - memory.travelStartedMs } : {}),
        }),
      ],
    };
  }

  if (state === TRAVELING) {
    return { memory: { ...memory, ...(destination ? { destination } : {}) }, changes: [] };
  }
  return { memory: { state }, changes: [] };
}
