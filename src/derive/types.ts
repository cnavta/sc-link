import type { DerivedEventType } from '../types/sc-event-types';

/** BitBrat type -> kind for derived events (execution-plan 4.1): `<subject>_<verb>`, used in payload and ids. */
export const DERIVED_KINDS: Readonly<Record<DerivedEventType, string>> = Object.freeze({
  'external.sc.location.changed.v1': 'location_changed',
  'external.sc.quantum.started.v1': 'quantum_started',
  'external.sc.quantum.ended.v1': 'quantum_ended',
  'external.sc.objective.completed.v1': 'objective_completed',
  'external.sc.fuel.low.v1': 'fuel_low',
  'external.sc.missile.incoming.v1': 'missile_incoming',
});

/** One state change a detector found in a frame. `change` is plain JSON (it goes into the envelope as is). */
export interface DerivedChange {
  type: DerivedEventType;
  kind: string;
  change: Record<string, unknown>;
}

export function derivedChange(type: DerivedEventType, change: Record<string, unknown>): DerivedChange {
  return { type, kind: DERIVED_KINDS[type], change };
}

/** A named place: stable ids for rules, display names for people (technical-architecture 4.5). */
export interface Place {
  path: string[];
  ids: string[];
}
