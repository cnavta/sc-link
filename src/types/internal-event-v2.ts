/**
 * The subset of BitBrat's InternalEventV2 (EnvelopeV2) that sc-link writes.
 *
 * Copied from BitBrat `src/types/events.ts` at commit ee2c386 (https://github.com/cnavta/BitBrat), which
 * publishes no types package. Only the fields sc-link sets are kept (technical-architecture 4.2); field names
 * and types match the source, with `any` narrowed to `unknown`. When BitBrat moves past ee2c386, re-check this
 * file at the start of the next sprint (technical-architecture 7.4).
 *
 * Types only: no runtime code.
 */
import type { ScEventType } from './sc-event-types';

/** BitBrat `ConnectorType`. The api-gateway accepts only api, discord, twitch, twilio and slack on ingress. */
export type ConnectorType = 'twitch' | 'discord' | 'twilio' | 'slack' | 'webhook' | 'api' | 'system';

export type RoutingStage = 'initial' | 'contextualization' | 'analysis' | 'reaction' | 'response' | 'error' | 'meta';

export interface Ingress {
  /** ISO 8601. */
  ingressAt: string;
  source: string;
  connector: ConnectorType;
  channel?: string;
  // `principal` is stamped by the gateway only; sc-link never sets it.
}

export interface Identity {
  external: {
    id: string;
    platform: string;
    displayName?: string;
    roles?: string[];
    metadata?: Record<string, unknown>;
  };
}

export interface Egress {
  destination: string;
  type?: 'chat' | 'dm' | 'event';
  connector: ConnectorType;
  channel?: string;
}

export interface ExternalEventV1 {
  id: string;
  source: string;
  kind: string;
  version: string;
  /** ISO 8601. */
  createdAt: string;
  metadata?: Record<string, unknown>;
  rawPayload?: Record<string, unknown>;
}

/** sc-link always sends an empty routing slip; the gateway resets it anyway. */
export interface Routing {
  stage: RoutingStage;
  slip: unknown[];
  history: unknown[];
}

export interface InternalEventV2 {
  v: '2';
  /** UUID. */
  correlationId: string;
  traceId?: string;
  type: ScEventType;
  ingress: Ingress;
  identity: Identity;
  egress: Egress;
  externalEvent?: ExternalEventV1;
  payload?: Record<string, unknown>;
  annotations?: unknown[];
  routing: Routing;
}
