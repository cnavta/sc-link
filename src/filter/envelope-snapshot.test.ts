import { loadFixture } from '../testing/fixtures';
import { internalEventV2Schema } from '../types/internal-event-v2.schema';
import { SC_EVENT_TYPES, type ScEventType } from '../types/sc-event-types';
import { mapEvent } from './envelope-mapper';
import { selectEvents } from './whitelist';

// Schema snapshot (technical-architecture 7.4): pins the InternalEventV2 sc-link emits for the 4.6 example. A change
// to this snapshot changes what BitBrat receives and must be deliberate (update with `jest -u` and say why).
const SESSION = '0f8b6a52-3c1d-4e0a-9b7f-2d5c8e1a4b60';
const ALL = new Set<ScEventType>(SC_EVENT_TYPES);

function mapAll(name: string) {
  const frame = loadFixture(name);
  let n = 0;
  return selectEvents(frame, ALL).selected.map((s) =>
    mapEvent(
      { ...s, frame, linkSessionId: SESSION, ingressAt: '2026-12-29T20:14:03.112Z' },
      {
        config: { playerId: 'player-1', egressDestination: 'api-gateway', rawDrop: [] },
        newTraceId: () => `00000000-0000-4000-8000-00000000000${(n += 1)}`,
      },
    ),
  );
}

describe('technical-architecture 4.6 example', () => {
  const [event] = mapAll('example-4-6');

  it('matches the committed snapshot', () => {
    expect(event).toMatchSnapshot();
  });

  it('agrees with the example in the architecture document', () => {
    expect(event).toMatchObject({
      v: '2',
      type: 'external.sc.actor.dead.v1',
      ingress: { ingressAt: '2026-12-29T20:14:03.112Z', source: 'sc-link', connector: 'api' },
      identity: { external: { id: 'player-1', platform: 'star-citizen', displayName: 'PlayerHandle' } },
      egress: { destination: 'api-gateway', connector: 'api', type: 'event' },
      payload: {
        kind: 'actor_dead',
        player: { name: 'PlayerHandle' },
        game: { state: 'IN_GAME', mode: 'SC_Default' },
        location: { path: ['Stanton', 'Hurston', 'Lorville'], armistice: false },
        actor: { locomotion: 'ON_FOOT' },
        frame: { sequence: '918273', gameTime: '2026-12-29T20:14:03.050Z' },
      },
      externalEvent: {
        source: 'star-citizen.telemetry',
        kind: 'actor_dead',
        version: 'sc.game.telemetry.v1@sc-5.0.5',
        createdAt: '2026-12-29T20:14:03.050Z',
        rawPayload: { event: { type: 'GAME_EVENT_TYPE_ACTOR_DEAD' } },
      },
      annotations: [],
      routing: { stage: 'initial', slip: [], history: [] },
    });
    expect(internalEventV2Schema.safeParse(event).success).toBe(true);
  });
});

describe('a frame with two events', () => {
  const events = mapAll('event-two');

  it('yields two envelopes in frame order with different ids and the same raw frame', () => {
    expect(events.map((e) => e.type)).toEqual(['external.sc.actor.downed.v1', 'external.sc.actor.dead.v1']);
    expect(events[0]!.correlationId).not.toBe(events[1]!.correlationId);
    expect(events[0]!.externalEvent?.rawPayload?.frame).toStrictEqual(events[1]!.externalEvent?.rawPayload?.frame);
    expect(events[0]!.externalEvent?.rawPayload?.frame).not.toBe(events[1]!.externalEvent?.rawPayload?.frame);
  });
});
