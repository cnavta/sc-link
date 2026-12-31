import type { KnownContract } from '../telemetry/frame-context';
import type { TelemetryFrame } from '../telemetry/frame-types';

/**
 * Normalized context (technical-architecture 4.5): the small, stable view of the frame an event arrived in that
 * goes into `payload` and `externalEvent.metadata`. A key is present only when its source is; nothing is ever
 * `undefined` (so the object survives JSON unchanged). Booleans the context reports get their proto3 default
 * (`location.armistice` is false when not sent, because `defaults: false` omits false). Enums lose their type
 * prefix (P-3). int64 values stay decimal strings; times become ISO 8601.
 */
export interface NormalizedContext {
  kind: string;
  player?: { name: string };
  game?: { state?: string; mode?: string };
  location?: { path?: string[]; ids?: string[]; jurisdiction?: string; armistice: boolean };
  actor?: { locomotion?: string; seat?: string; operatorMode?: string };
  vehicle?: { name?: string; className?: string };
  contract?: { title?: string; objective?: string };
  frame?: { sequence?: string; gameTime?: string };
  [key: string]: unknown;
}

/**
 * Each enum the context reports, with the prefix every value carries in the vendored proto (a test pins these
 * to the schema). Stripping a known, per-enum prefix is exact; a value without it (a number for a value the
 * schema doesn't name, or a future value with another spelling) passes through unchanged.
 */
export const ENUM_PREFIXES = {
  'sc.game.telemetry.v1.GameState': 'GAME_STATE_',
  'sc.game.telemetry.v1.ActorLocomotionState': 'ACTOR_LOCOMOTION_STATE_',
  'sc.game.telemetry.v1.ActorOperatorMode': 'ACTOR_OPERATOR_MODE_',
  // Read by the derived-event detectors (sprint-7-648e35, src/derive/).
  'sc.game.telemetry.v1.QuantumTravelState': 'QUANTUM_TRAVEL_STATE_',
  'sc.game.telemetry.v1.VehicleAnnunciator.AnnunciatorState': 'ANNUNCIATOR_STATE_',
} as const;

export function stripEnumPrefix(value: unknown, prefix: string): string | undefined {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string' || value.length === 0) return undefined;
  return value.startsWith(prefix) && value.length > prefix.length ? value.slice(prefix.length) : value;
}

/** `header.gameTimeUnixMs` (int64 decimal string, UTC ms) as ISO 8601, or undefined when it isn't one. */
export function unixMsToIso(value: unknown): string | undefined {
  if (typeof value !== 'string' || !/^-?[0-9]+$/.test(value)) return undefined;
  const date = new Date(Number(value));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

export function buildContext(frame: TelemetryFrame, contract: KnownContract | undefined, kind: string): NormalizedContext {
  const context: NormalizedContext = { kind };
  const state = frame.actor?.state;

  const playerName = text(state?.playerName);
  if (playerName) context.player = { name: playerName };

  if (frame.game) {
    const game = compact({
      state: stripEnumPrefix(frame.game.state, ENUM_PREFIXES['sc.game.telemetry.v1.GameState']),
      mode: text(frame.game.gameMode),
    });
    if (game) context.game = game;
  }

  const location = asRecord(state?.location);
  if (location) {
    const hierarchy = Array.isArray(location.hierarchy) ? location.hierarchy.map(asRecord) : [];
    const path = hierarchy.map((h) => text(h?.displayName) ?? text(h?.id)).filter(isString);
    const ids = hierarchy.map((h) => text(h?.id)).filter(isString);
    const jurisdiction = text(asRecord(location.jurisdiction)?.displayName);
    context.location = {
      ...(path.length > 0 ? { path } : {}),
      ...(ids.length > 0 ? { ids } : {}),
      ...(jurisdiction ? { jurisdiction } : {}),
      armistice: location.armisticeZone === true,
    };
  }

  if (state) {
    const actor = compact({
      locomotion: stripEnumPrefix(state.locomotion, ENUM_PREFIXES['sc.game.telemetry.v1.ActorLocomotionState']),
      seat: text(state.seatName),
      operatorMode: stripEnumPrefix(state.operatorMode, ENUM_PREFIXES['sc.game.telemetry.v1.ActorOperatorMode']),
    });
    if (actor) context.actor = actor;
  }

  const vehicleState = asRecord(frame.vehicle?.state);
  if (vehicleState) {
    const vehicle = compact({ name: text(vehicleState.name), className: text(vehicleState.className) });
    if (vehicle) context.vehicle = vehicle;
  }

  const details = contract?.details;
  if (details) {
    const found = compact({
      title: text(details.title),
      objective: text(asRecord(details.currentObjective)?.text),
    });
    if (found) context.contract = found;
  }

  const header = compact({
    sequence: text(frame.header?.sequence),
    gameTime: unixMsToIso(frame.header?.gameTimeUnixMs),
  });
  if (header) context.frame = header;

  return context;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function isString(value: string | undefined): value is string {
  return value !== undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The object without its undefined entries, or undefined when nothing is left. */
function compact<T extends Record<string, string | undefined>>(value: T): { [K in keyof T]?: string } | undefined {
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  return entries.length > 0 ? (Object.fromEntries(entries) as { [K in keyof T]?: string }) : undefined;
}
