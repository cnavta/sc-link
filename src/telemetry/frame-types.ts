/**
 * TypeScript view of a decoded `TelemetryStreamResponse` (proto/sc/game/telemetry/v1/api.proto), as
 * proto-loader returns it with the technical-architecture 4.5 options: lowerCamelCase field names (P-5),
 * enums as their full names, int64/uint64 as decimal strings, unset fields absent (`defaults: false`).
 *
 * Only the fields sc-link reads are typed; every message keeps an index signature so the rest of the frame
 * (kept whole in `rawPayload`, sprint 4) is still reachable.
 */
export interface FrameHeader {
  /** uint64, decimal string. +1 per built frame; a repeat means a resend. */
  sequence?: string;
  /** int64, decimal string, UTC ms. */
  gameTimeUnixMs?: string;
}

export interface GameEvent {
  /** `GAME_EVENT_TYPE_*` enum name (or a number for a value this schema doesn't know). */
  type?: string | number;
}

export interface ContractDetails {
  [field: string]: unknown;
}

export interface ActorContract {
  revision?: number;
  details?: ContractDetails;
}

export interface ActorState {
  locomotion?: string;
  seatName?: string;
  playerName?: string;
  trackedContract?: ActorContract;
  [field: string]: unknown;
}

export interface TelemetryFrame {
  header?: FrameHeader;
  game?: { state?: string; menuOpen?: boolean; gameMode?: string; [field: string]: unknown };
  actor?: { state?: ActorState; [field: string]: unknown };
  vehicle?: { [field: string]: unknown };
  weapons?: { [field: string]: unknown };
  turret?: { [field: string]: unknown };
  events?: { events?: GameEvent[] };
  forceFeedback?: { [field: string]: unknown };
  [field: string]: unknown;
}
