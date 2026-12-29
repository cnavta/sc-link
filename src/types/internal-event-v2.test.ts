import type { InternalEventV2 } from './internal-event-v2';

// Type test: the technical-architecture 4.6 example (mode a) must satisfy the local InternalEventV2 subset.
// ts-jest type-checks this file, so a breaking change to the type fails the suite.
const example = {
  v: '2',
  type: 'external.sc.actor.dead.v1',
  correlationId: '5b0c7d1e-0000-5000-8000-000000000000',
  traceId: '9a1f3c2e-0000-4000-8000-000000000000',
  ingress: { ingressAt: '2026-12-29T20:14:03.112Z', source: 'sc-link', connector: 'api' },
  identity: { external: { id: 'player-1', platform: 'star-citizen', displayName: 'PlayerHandle' } },
  egress: { destination: 'api-gateway', connector: 'api', type: 'event' },
  payload: {
    kind: 'actor_dead',
    player: { name: 'PlayerHandle' },
    game: { state: 'IN_GAME', mode: 'SC_Default' },
    location: { path: ['Stanton', 'Hurston', 'Lorville'], ids: ['1'], armistice: false },
    actor: { locomotion: 'ON_FOOT' },
    frame: { sequence: '918273', gameTime: '2026-12-29T20:14:03.050Z' },
  },
  externalEvent: {
    id: '5b0c7d1e-0000-5000-8000-000000000000',
    source: 'star-citizen.telemetry',
    kind: 'actor_dead',
    version: 'sc.game.telemetry.v1@sc-5.0.5',
    createdAt: '2026-12-29T20:14:03.050Z',
    metadata: { kind: 'actor_dead' },
    rawPayload: { event: { type: 'GAME_EVENT_TYPE_ACTOR_DEAD' }, frame: { header: {}, game: {}, actor: {} } },
  },
  annotations: [],
  routing: { stage: 'initial', slip: [], history: [] },
} satisfies InternalEventV2;

describe('InternalEventV2 subset', () => {
  it('accepts the technical-architecture 4.6 example', () => {
    expect(example.type).toBe('external.sc.actor.dead.v1');
  });

  it('rejects a type outside the v1 list at compile time', () => {
    // @ts-expect-error not one of the six v1 types
    const bad: InternalEventV2['type'] = 'external.sc.actor.exploded.v1';
    expect(bad).toBeDefined();
  });
});
