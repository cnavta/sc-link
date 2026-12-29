/**
 * The BitBrat event types sc-link v1 can relay (technical-architecture 4.1, architecture.yaml
 * `event-filter.v1_whitelist`). Names only: the SDK GameEventType -> type map lives with the filter
 * (sprint 4, src/filter/event-types.ts) and is built from this list.
 */
export const SC_EVENT_TYPES = [
  'external.sc.actor.spawned.v1',
  'external.sc.actor.dead.v1',
  'external.sc.actor.downed.v1',
  'external.sc.actor.respawned.v1',
  'external.sc.seat.entered.v1',
  'external.sc.seat.left.v1',
] as const;

export type ScEventType = (typeof SC_EVENT_TYPES)[number];

export function isScEventType(value: unknown): value is ScEventType {
  return typeof value === 'string' && (SC_EVENT_TYPES as readonly string[]).includes(value);
}
