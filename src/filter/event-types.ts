import type { NativeEventType } from '../types/sc-event-types';

/**
 * SDK `GameEventType` -> BitBrat type and kind (technical-architecture 4.1, A2).
 *
 * `type` is the BitBrat-facing name; `kind` is the SDK name without the `GAME_EVENT_TYPE_` prefix, lower case,
 * kept for traceability in `payload.kind` and `externalEvent.kind`. `GAME_EVENT_TYPE_UNSPECIFIED`, a name this
 * table doesn't know and a numeric value (proto-loader yields numbers for values the schema doesn't name) map to
 * nothing and are never relayed (architecture.yaml invariant).
 */
export interface EventMapping {
  sdkType: string;
  type: NativeEventType;
  kind: string;
}

export const GAME_EVENT_TYPE_PREFIX = 'GAME_EVENT_TYPE_';

const ROWS: ReadonlyArray<readonly [sdkType: string, type: NativeEventType]> = [
  ['GAME_EVENT_TYPE_ACTOR_SPAWN', 'external.sc.actor.spawned.v1'],
  ['GAME_EVENT_TYPE_ACTOR_DEAD', 'external.sc.actor.dead.v1'],
  ['GAME_EVENT_TYPE_ACTOR_DOWNED', 'external.sc.actor.downed.v1'],
  ['GAME_EVENT_TYPE_ACTOR_RESPAWN', 'external.sc.actor.respawned.v1'],
  ['GAME_EVENT_TYPE_ACTOR_ENTER_SEAT', 'external.sc.seat.entered.v1'],
  ['GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT', 'external.sc.seat.left.v1'],
];

export const EVENT_TYPE_MAP: ReadonlyMap<string, EventMapping> = new Map(
  ROWS.map(([sdkType, type]) => [
    sdkType,
    Object.freeze({ sdkType, type, kind: sdkType.slice(GAME_EVENT_TYPE_PREFIX.length).toLowerCase() }),
  ]),
);

/** The mapping for a decoded `GameEvent.type`, or undefined when it must not be relayed. */
export function mapEventType(sdkType: unknown): EventMapping | undefined {
  return typeof sdkType === 'string' ? EVENT_TYPE_MAP.get(sdkType) : undefined;
}

/** Every BitBrat type the table can produce; a test pins it to NATIVE_EVENT_TYPES. */
export const MAPPED_TYPES: readonly NativeEventType[] = [...EVENT_TYPE_MAP.values()].map((m) => m.type);

