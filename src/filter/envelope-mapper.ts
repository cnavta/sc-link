import type { Config } from '../config/schema';
import type { KnownContract } from '../telemetry/frame-context';
import type { GameEvent, TelemetryFrame } from '../telemetry/frame-types';
import { SDK_SCHEMA_VERSION } from '../telemetry/sdk-version';
import type { InternalEventV2 } from '../types/internal-event-v2';
import type { ScEventType } from '../types/sc-event-types';
import { type NormalizedContext, buildContext, unixMsToIso } from './context';
import { correlationId } from './correlation-id';
import type { EventMapping } from './event-types';
import { dropPaths } from './raw-drop';

/**
 * Envelope mapper (technical-architecture 4.2, architecture.yaml `event-mapper`): one whitelisted telemetry
 * event plus its frame -> the InternalEventV2 sc-link relays. Pure apart from `deps.newTraceId`, so tests inject
 * it and get byte-identical output.
 *
 * Never set here: `message` (v1, technical-architecture 9), `candidates`, `qos`, `metadata` (the gateway drops
 * them) and `ingress.principal` (the gateway stamps it).
 */
export const INGRESS_SOURCE = 'sc-link';
export const EXTERNAL_SOURCE = 'star-citizen.telemetry';
export const IDENTITY_PLATFORM = 'star-citizen';

export type MapperConfig = Pick<Config['link'], 'playerId' | 'channel' | 'egressDestination' | 'rawDrop'>;

export interface MapInput {
  event: GameEvent;
  /** Position of the event in the frame's events list. */
  eventIndex: number;
  mapping: EventMapping;
  frame: TelemetryFrame;
  /** The telemetry connection's id (UUID v4 per connect). */
  linkSessionId: string;
  /** Last known contract for this connection (details carried over by FrameContext). */
  contract?: KnownContract;
  /** When sc-link read the frame (ISO 8601). */
  ingressAt: string;
}

export interface MapperDeps {
  config: MapperConfig;
  newTraceId: () => string;
}

/** The frame can't be mapped: no deterministic id or no event time (sprint-4-903354 P-5). */
export class MalformedFrameError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MalformedFrameError';
  }
}

const DECIMAL = /^[0-9]+$/;

export function mapEvent(input: MapInput, deps: MapperDeps): InternalEventV2 {
  const { event, eventIndex, mapping, frame, linkSessionId, contract, ingressAt } = input;
  const { config } = deps;
  const sequence = frame.header?.sequence;
  if (typeof sequence !== 'string' || !DECIMAL.test(sequence)) {
    throw new MalformedFrameError('frame header.sequence is missing or not a decimal string');
  }
  const createdAt = unixMsToIso(frame.header?.gameTimeUnixMs);
  if (createdAt === undefined) {
    throw new MalformedFrameError('frame header.gameTimeUnixMs is missing or not a valid time');
  }

  const id = correlationId(linkSessionId, sequence, eventIndex);
  const context = buildContext(frame, contract, mapping.kind);
  return assembleEnvelope(
    {
      type: mapping.type,
      kind: mapping.kind,
      id,
      createdAt,
      context,
      rawPayload: { event: structuredClone(event), frame: dropPaths(frame, config.rawDrop) },
      ingressAt,
    },
    deps,
  );
}

/** Everything that differs between a native and a derived event; the rest of the envelope is shared. */
export interface EnvelopeParts {
  type: ScEventType;
  kind: string;
  id: string;
  /** ISO 8601 game time of the frame. */
  createdAt: string;
  context: NormalizedContext;
  rawPayload: Record<string, unknown>;
  ingressAt: string;
}

/**
 * The InternalEventV2 around `parts` (technical-architecture 4.2). Shared by `mapEvent` and the derived mapper
 * (sprint-7-648e35 BL-011) so identity, egress, ingress and routing can't drift between the two.
 */
export function assembleEnvelope(parts: EnvelopeParts, deps: MapperDeps): InternalEventV2 {
  const { config } = deps;
  const displayName = parts.context.player?.name;
  return {
    v: '2',
    type: parts.type,
    correlationId: parts.id,
    traceId: deps.newTraceId(),
    ingress: {
      ingressAt: parts.ingressAt,
      source: INGRESS_SOURCE,
      connector: 'api',
      ...(config.channel ? { channel: config.channel } : {}),
    },
    identity: {
      external: {
        // Always the configured id, never the in-game name (REQ-005 in sprint-1-c8ce67).
        id: config.playerId,
        platform: IDENTITY_PLATFORM,
        ...(displayName ? { displayName } : {}),
      },
    },
    egress: { destination: config.egressDestination, connector: 'api', type: 'event' },
    payload: parts.context,
    externalEvent: {
      id: parts.id,
      source: EXTERNAL_SOURCE,
      kind: parts.kind,
      version: SDK_SCHEMA_VERSION,
      createdAt: parts.createdAt,
      metadata: structuredClone(parts.context),
      rawPayload: parts.rawPayload,
    },
    annotations: [],
    routing: { stage: 'initial', slip: [], history: [] },
  };
}
