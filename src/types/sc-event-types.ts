/**
 * The BitBrat event types sc-link can relay (technical-architecture 4.1 and 4.7, architecture.yaml
 * `event-filter.v1_whitelist` and `event-filter.derived_whitelist`). Names only: the SDK GameEventType -> type map
 * lives with the filter (src/filter/event-types.ts); the derived rules live in src/derive/.
 */

/** The six native SDK GameEventType events (sprint-1-c8ce67 A3). */
export const NATIVE_EVENT_TYPES = [
  'external.sc.actor.spawned.v1',
  'external.sc.actor.dead.v1',
  'external.sc.actor.downed.v1',
  'external.sc.actor.respawned.v1',
  'external.sc.seat.entered.v1',
  'external.sc.seat.left.v1',
] as const;

/** Events sc-link derives from state changes in the frame (sprint-7-648e35 P-1), in detector order. */
export const DERIVED_EVENT_TYPES = [
  'external.sc.location.changed.v1',
  'external.sc.quantum.started.v1',
  'external.sc.quantum.ended.v1',
  'external.sc.objective.completed.v1',
  'external.sc.fuel.low.v1',
  'external.sc.missile.incoming.v1',
] as const;

/** Every type the whitelist may name: native first, then derived. */
export const SC_EVENT_TYPES = [...NATIVE_EVENT_TYPES, ...DERIVED_EVENT_TYPES] as const;

export type NativeEventType = (typeof NATIVE_EVENT_TYPES)[number];
export type DerivedEventType = (typeof DERIVED_EVENT_TYPES)[number];
export type ScEventType = (typeof SC_EVENT_TYPES)[number];

export function isScEventType(value: unknown): value is ScEventType {
  return typeof value === 'string' && (SC_EVENT_TYPES as readonly string[]).includes(value);
}

export function isDerivedEventType(value: unknown): value is DerivedEventType {
  return typeof value === 'string' && (DERIVED_EVENT_TYPES as readonly string[]).includes(value);
}
