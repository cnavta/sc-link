import type { TelemetryFrame } from '../telemetry/frame-types';
import type { LocationMemory } from './derived-state';
import { asRecord, text } from './frame-read';
import { type DerivedChange, type Place, derivedChange } from './types';

/**
 * `location.changed` (execution-plan 4.1): the hierarchy id list differs from the last reported one and has held
 * for `stableMs` of game time. Ids, not display names, are compared (they are stable and non-localized). A
 * missing actor sub-frame, location or empty hierarchy is unknown (P-7): the memory is cleared and the next known
 * location is a new baseline. A flap back to the reported location drops the candidate.
 */
export interface DetectResult<M> {
  memory: M | undefined;
  changes: DerivedChange[];
}

export function readPlace(frame: TelemetryFrame): Place | undefined {
  const hierarchy = asRecord(frame.actor?.state?.location)?.hierarchy;
  if (!Array.isArray(hierarchy) || hierarchy.length === 0) return undefined;
  const ids: string[] = [];
  const path: string[] = [];
  for (const entry of hierarchy) {
    const record = asRecord(entry);
    const id = text(record?.id);
    if (!id) return undefined; // a nameless level can't be compared reliably
    ids.push(id);
    path.push(text(record?.displayName) ?? id);
  }
  return { path, ids };
}

function samePlace(a: Place, b: Place): boolean {
  return a.ids.length === b.ids.length && a.ids.every((id, i) => id === b.ids[i]);
}

export function detectLocation(
  memory: LocationMemory | undefined,
  frame: TelemetryFrame,
  nowMs: number,
  stableMs: number,
): DetectResult<LocationMemory> {
  const place = readPlace(frame);
  if (!place) return { memory: undefined, changes: [] };
  if (!memory) return { memory: { emitted: place }, changes: [] };

  if (samePlace(place, memory.emitted)) return { memory: { emitted: memory.emitted }, changes: [] };

  if (!memory.candidate || !samePlace(place, memory.candidate) || memory.candidateSinceMs === undefined) {
    return { memory: { emitted: memory.emitted, candidate: place, candidateSinceMs: nowMs }, changes: [] };
  }
  if (nowMs - memory.candidateSinceMs >= stableMs) {
    return {
      memory: { emitted: place },
      changes: [derivedChange('external.sc.location.changed.v1', { from: memory.emitted, to: place })],
    };
  }
  // Same candidate, not yet stable: keep the first time it was seen, refresh display names.
  return { memory: { ...memory, candidate: place }, changes: [] };
}
