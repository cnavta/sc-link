import type { GatewayMode } from '../config/schema';
import type { InternalEventV2 } from '../types/internal-event-v2';

/**
 * Gateway frames sc-link sends on /ws/v1 (technical-architecture 4.3 and 4.4). Pure: the envelope is never
 * mutated, so the same event object can be rebuilt (for example after a reconnect) with the same result.
 */
export interface FrameMetadata {
  /** The envelope's correlationId: the gateway echoes it in chat.error and uses it as the id in frame mode. */
  id: string;
  /** ISO 8601 send time. */
  timestamp: string;
}

/** Mode (a), default: the gateway publishes `payload.event` (needs event:inject). */
export interface InjectFrame {
  type: 'event.inject.v2';
  payload: { event: InternalEventV2 };
  metadata: FrameMetadata;
}

/** Mode (b), fallback: the gateway builds the envelope; identity and externalEvent travel inside payload. */
export interface PlainFrame {
  type: InternalEventV2['type'];
  payload: Record<string, unknown> & { playerId: string; externalEvent?: InternalEventV2['externalEvent'] };
  metadata: FrameMetadata;
}

export type GatewayFrame = InjectFrame | PlainFrame;

export function buildFrame(event: InternalEventV2, mode: GatewayMode, now: Date = new Date()): GatewayFrame {
  const metadata: FrameMetadata = { id: event.correlationId, timestamp: now.toISOString() };
  if (mode === 'inject') {
    return { type: 'event.inject.v2', payload: { event }, metadata };
  }
  return {
    type: event.type,
    payload: {
      ...(event.payload ?? {}),
      playerId: event.identity.external.id,
      ...(event.externalEvent ? { externalEvent: event.externalEvent } : {}),
    },
    metadata,
  };
}
