import type { InternalEventV2 } from './internal-event-v2';
import { type EmittedInternalEventV2, internalEventV2Schema } from './internal-event-v2.schema';

// Type test: what the schema accepts is an InternalEventV2 (ts-jest type-checks this file).
const _assignable = (e: EmittedInternalEventV2): InternalEventV2 => e;
void _assignable;

/** The technical-architecture 4.6 example (mode a), with placeholder ids filled in. */
function example(): Record<string, unknown> {
  return {
    v: '2',
    type: 'external.sc.actor.dead.v1',
    correlationId: '5b0c7d1e-0000-5000-8000-000000000000',
    traceId: '9a1f3c2e-0000-4000-8000-000000000000',
    ingress: { ingressAt: '2026-12-29T20:14:03.112Z', source: 'sc-link', connector: 'api' },
    identity: { external: { id: 'player-1', platform: 'star-citizen', displayName: 'PlayerHandle' } },
    egress: { destination: 'api-gateway', connector: 'api', type: 'event' },
    payload: { kind: 'actor_dead', frame: { sequence: '918273', gameTime: '2026-12-29T20:14:03.050Z' } },
    externalEvent: {
      id: '5b0c7d1e-0000-5000-8000-000000000000',
      source: 'star-citizen.telemetry',
      kind: 'actor_dead',
      version: 'sc.game.telemetry.v1@sc-5.0.5',
      createdAt: '2026-12-29T20:14:03.050Z',
      metadata: { kind: 'actor_dead' },
      rawPayload: { event: { type: 'GAME_EVENT_TYPE_ACTOR_DEAD' }, frame: { header: {} } },
    },
    annotations: [],
    routing: { stage: 'initial', slip: [], history: [] },
  };
}

describe('InternalEventV2 schema', () => {
  it('accepts the technical-architecture 4.6 example', () => {
    expect(internalEventV2Schema.safeParse(example()).success).toBe(true);
  });

  it.each([['v'], ['type'], ['correlationId'], ['ingress'], ['identity'], ['egress'], ['routing']])(
    'rejects a missing %s',
    (field) => {
      const event = example();
      delete event[field];
      expect(internalEventV2Schema.safeParse(event).success).toBe(false);
    },
  );

  it.each([
    ['a type outside the v1 list', { type: 'external.sc.actor.exploded.v1' }],
    ['v other than "2"', { v: '1' }],
    ['a correlationId that is not a UUID', { correlationId: 'abc' }],
    ['an extra top-level field (message)', { message: { text: 'hi' } }],
    ['qos', { qos: {} }],
    ['candidates', { candidates: [] }],
  ])('rejects %s', (_name, change) => {
    expect(internalEventV2Schema.safeParse({ ...example(), ...change }).success).toBe(false);
  });

  it('rejects ingress.principal (the gateway stamps it)', () => {
    const event = example();
    event.ingress = { ...(event.ingress as object), principal: { injected: true } };
    expect(internalEventV2Schema.safeParse(event).success).toBe(false);
  });

  it('rejects a createdAt that is not ISO 8601', () => {
    const event = example();
    event.externalEvent = { ...(event.externalEvent as object), createdAt: '1767038400000' };
    expect(internalEventV2Schema.safeParse(event).success).toBe(false);
  });

  it('rejects a connector the BitBrat types do not know', () => {
    const event = example();
    event.egress = { destination: 'api-gateway', connector: 'carrier-pigeon' };
    expect(internalEventV2Schema.safeParse(event).success).toBe(false);
  });
});
