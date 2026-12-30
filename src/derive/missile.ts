import { ENUM_PREFIXES, stripEnumPrefix } from '../filter/context';
import type { TelemetryFrame } from '../telemetry/frame-types';
import type { MissileMemory } from './derived-state';
import { asRecord, vehicleState } from './frame-read';
import type { DetectResult } from './location';
import { derivedChange } from './types';

const PREFIX = ENUM_PREFIXES['sc.game.telemetry.v1.VehicleAnnunciator.AnnunciatorState'];
const ACTIVE = new Set(['MINOR_FLASHING', 'MINOR_ON', 'MAJOR_FLASHING', 'MAJOR_ON']);

/**
 * `missile.incoming` (execution-plan 4.1): the `misl` annunciator goes from not active (NOMINAL, OFF,
 * UNSPECIFIED, absent) to any MINOR_* or MAJOR_* state, at most once per `cooldownMs` of game time. No vehicle
 * sub-frame is unknown (P-7); the vehicle's next appearance is a baseline, so a warning already on then fires
 * nothing. A vehicle without annunciators counts as not active.
 */
export function detectMissile(
  memory: MissileMemory | undefined,
  frame: TelemetryFrame,
  nowMs: number,
  cooldownMs: number,
): DetectResult<MissileMemory> {
  const vehicle = vehicleState(frame);
  if (!vehicle) return { memory: undefined, changes: [] };
  const state = stripEnumPrefix(asRecord(vehicle.annunciators)?.misl, PREFIX);
  const active = state !== undefined && ACTIVE.has(state);

  if (!memory) return { memory: { active }, changes: [] };
  const lastFired = memory.lastFiredMs !== undefined ? { lastFiredMs: memory.lastFiredMs } : {};
  const cooled = memory.lastFiredMs === undefined || nowMs - memory.lastFiredMs >= cooldownMs;
  if (active && !memory.active && cooled) {
    return {
      memory: { active, lastFiredMs: nowMs },
      changes: [derivedChange('external.sc.missile.incoming.v1', { state })],
    };
  }
  return { memory: { active, ...lastFired }, changes: [] };
}
