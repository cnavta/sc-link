import { z } from 'zod';
import { SC_EVENT_TYPES } from './sc-event-types';

/**
 * Zod schema of the InternalEventV2 sc-link emits (technical-architecture 4.2; the TS subset is
 * internal-event-v2.ts, copied from BitBrat ee2c386). Used by tests to check every envelope the mapper builds.
 *
 * Strict where sc-link's contract is strict: the top level and `ingress` reject unknown keys, so a field 4.2 says
 * sc-link never sets (`message`, `candidates`, `qos`, `metadata`, `ingress.principal`) fails validation.
 * `payload`, `metadata` and `rawPayload` stay open records: their shape is the normalized context and the frame.
 */
const isoDateTime = z.iso.datetime();
const uuid = z.uuid();
const connector = z.enum(['twitch', 'discord', 'twilio', 'slack', 'webhook', 'api', 'system']);

export const ingressSchema = z.strictObject({
  ingressAt: isoDateTime,
  source: z.string().min(1),
  connector,
  channel: z.string().min(1).optional(),
});

export const identitySchema = z.strictObject({
  external: z.strictObject({
    id: z.string().min(1),
    platform: z.string().min(1),
    displayName: z.string().min(1).optional(),
    roles: z.array(z.string()).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
});

export const egressSchema = z.strictObject({
  destination: z.string().min(1),
  type: z.enum(['chat', 'dm', 'event']).optional(),
  connector,
  channel: z.string().min(1).optional(),
});

export const externalEventSchema = z.strictObject({
  id: uuid,
  source: z.string().min(1),
  kind: z.string().min(1),
  version: z.string().min(1),
  createdAt: isoDateTime,
  metadata: z.record(z.string(), z.unknown()).optional(),
  rawPayload: z.record(z.string(), z.unknown()).optional(),
});

export const routingSchema = z.strictObject({
  stage: z.enum(['initial', 'contextualization', 'analysis', 'reaction', 'response', 'error', 'meta']),
  slip: z.array(z.unknown()),
  history: z.array(z.unknown()),
});

export const internalEventV2Schema = z.strictObject({
  v: z.literal('2'),
  correlationId: uuid,
  traceId: uuid.optional(),
  type: z.enum(SC_EVENT_TYPES),
  ingress: ingressSchema,
  identity: identitySchema,
  egress: egressSchema,
  externalEvent: externalEventSchema.optional(),
  payload: z.record(z.string(), z.unknown()).optional(),
  annotations: z.array(z.unknown()).optional(),
  routing: routingSchema,
});

export type EmittedInternalEventV2 = z.infer<typeof internalEventV2Schema>;
