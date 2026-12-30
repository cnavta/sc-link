import { validate, version } from 'uuid';
import type { KnownContract } from '../telemetry/frame-context';
import type { TelemetryFrame } from '../telemetry/frame-types';
import { SDK_SCHEMA_VERSION } from '../telemetry/sdk-version';
import { loadFixture } from '../testing/fixtures';
import { internalEventV2Schema } from '../types/internal-event-v2.schema';
import { SC_EVENT_TYPES, type ScEventType } from '../types/sc-event-types';
import { correlationId } from './correlation-id';
import { MalformedFrameError, type MapperConfig, type MapperDeps, mapEvent } from './envelope-mapper';
import { selectEvents } from './whitelist';

const SESSION = '0f8b6a52-3c1d-4e0a-9b7f-2d5c8e1a4b60';
const TRACE = '9a1f3c2e-1b2d-4c3e-8f40-5a6b7c8d9e0f';
const INGRESS_AT = '2026-12-29T20:14:03.112Z';
const ALL = new Set<ScEventType>(SC_EVENT_TYPES);

const baseConfig: MapperConfig = { playerId: 'player-1', egressDestination: 'api-gateway', rawDrop: [] };
const deps = (config: Partial<MapperConfig> = {}): MapperDeps => ({
  config: { ...baseConfig, ...config },
  newTraceId: () => TRACE,
});

/** Map every whitelisted event of a frame, the way the frame processor does. */
function mapFrame(frame: TelemetryFrame, config: Partial<MapperConfig> = {}, contract?: KnownContract) {
  return selectEvents(frame, ALL).selected.map((s) =>
    mapEvent(
      { ...s, frame, linkSessionId: SESSION, ingressAt: INGRESS_AT, ...(contract ? { contract } : {}) },
      deps(config),
    ),
  );
}

const mapOne = (name: string, config: Partial<MapperConfig> = {}) => {
  const events = mapFrame(loadFixture(name), config);
  expect(events).toHaveLength(1);
  return events[0]!;
};

const EVENT_FIXTURES = [
  ['event-actor-spawn', 'external.sc.actor.spawned.v1', 'actor_spawn'],
  ['event-actor-dead', 'external.sc.actor.dead.v1', 'actor_dead'],
  ['event-actor-downed', 'external.sc.actor.downed.v1', 'actor_downed'],
  ['event-actor-respawn', 'external.sc.actor.respawned.v1', 'actor_respawn'],
  ['event-actor-enter-seat', 'external.sc.seat.entered.v1', 'actor_enter_seat'],
  ['event-actor-leave-seat', 'external.sc.seat.left.v1', 'actor_leave_seat'],
] as const;

describe('mapEvent (technical-architecture 4.2)', () => {
  it.each(EVENT_FIXTURES)('%s -> %s, kind %s, valid against the envelope schema', (name, type, kind) => {
    const event = mapOne(name);
    expect(event.type).toBe(type);
    expect(event.payload?.kind).toBe(kind);
    expect(event.externalEvent?.kind).toBe(kind);
    expect(internalEventV2Schema.parse(event)).toEqual(event);
  });

  it.each([['event-in-menu'], ['event-contract'], ['event-location-unknown'], ['event-no-jurisdiction'], ['example-4-6']])(
    '%s maps to a schema-valid envelope',
    (name) => {
      expect(internalEventV2Schema.safeParse(mapOne(name)).success).toBe(true);
    },
  );

  it('sets the constant fields', () => {
    const event = mapOne('event-actor-dead');
    expect(event).toMatchObject({
      v: '2',
      traceId: TRACE,
      ingress: { ingressAt: INGRESS_AT, source: 'sc-link', connector: 'api' },
      egress: { destination: 'api-gateway', connector: 'api', type: 'event' },
      annotations: [],
      routing: { stage: 'initial', slip: [], history: [] },
    });
    expect(event.externalEvent).toMatchObject({
      source: 'star-citizen.telemetry',
      version: SDK_SCHEMA_VERSION,
      createdAt: '2025-12-29T20:00:00.000Z',
    });
  });

  it('never sets message, candidates, qos, metadata or ingress.principal', () => {
    const event = mapOne('event-actor-dead') as unknown as Record<string, unknown>;
    for (const key of ['message', 'candidates', 'qos', 'metadata']) expect(event).not.toHaveProperty(key);
    expect(event.ingress).not.toHaveProperty('principal');
  });

  describe('identity', () => {
    it('id is always SC_LINK_PLAYER_ID, never the in-game name, even when the name is present', () => {
      const event = mapOne('event-actor-dead', { playerId: 'chosen-id' });
      expect(event.identity.external).toStrictEqual({
        id: 'chosen-id',
        platform: 'star-citizen',
        displayName: 'FixturePilot',
      });
    });

    it('displayName is absent when there is no actor', () => {
      const event = mapOne('event-in-menu');
      expect(event.identity.external).toStrictEqual({ id: 'player-1', platform: 'star-citizen' });
    });

    it('displayName is absent when the actor has no player name', () => {
      const frame = loadFixture('event-actor-dead');
      delete frame.actor!.state!.playerName;
      const [event] = mapFrame(frame);
      expect(event!.identity.external).not.toHaveProperty('displayName');
      expect(event!.identity.external.id).toBe('player-1');
    });
  });

  describe('ids', () => {
    it('correlationId = externalEvent.id = UUID v5 of (session, sequence, index)', () => {
      const event = mapOne('event-actor-dead');
      expect(event.correlationId).toBe(correlationId(SESSION, '201', 0));
      expect(event.externalEvent?.id).toBe(event.correlationId);
      expect(validate(event.correlationId) && version(event.correlationId)).toBe(5);
    });

    it('a resent frame maps to the same correlationId', () => {
      expect(mapOne('event-actor-dead').correlationId).toBe(mapOne('event-actor-dead').correlationId);
    });

    it('the traceId comes from newTraceId for every event', () => {
      let n = 0;
      const frame = loadFixture('event-two');
      const ids = selectEvents(frame, ALL).selected.map(
        (s) =>
          mapEvent(
            { ...s, frame, linkSessionId: SESSION, ingressAt: INGRESS_AT },
            { config: baseConfig, newTraceId: () => `trace-${(n += 1)}` },
          ).traceId,
      );
      expect(ids).toEqual(['trace-1', 'trace-2']);
    });
  });

  describe('routing hints', () => {
    it('sets ingress.channel only when SC_LINK_CHANNEL is configured', () => {
      expect(mapOne('event-actor-dead').ingress).not.toHaveProperty('channel');
      expect(mapOne('event-actor-dead', { channel: 'org-stream' }).ingress.channel).toBe('org-stream');
    });

    it('egress.destination follows SC_LINK_EGRESS_DESTINATION', () => {
      expect(mapOne('event-actor-dead', { egressDestination: 'discord-bridge' }).egress.destination).toBe(
        'discord-bridge',
      );
    });
  });

  describe('context and raw section', () => {
    it('payload and externalEvent.metadata carry the same normalized context, as separate objects', () => {
      const event = mapOne('event-contract');
      expect(event.payload).toStrictEqual(event.externalEvent?.metadata);
      expect(event.payload).not.toBe(event.externalEvent?.metadata);
    });

    it('uses the carried-over contract details', () => {
      const frame = loadFixture('event-actor-dead');
      const [event] = mapFrame(frame, {}, { revision: 1, details: { title: 'Haul', currentObjective: { text: 'Go' } } });
      expect(event!.payload?.contract).toStrictEqual({ title: 'Haul', objective: 'Go' });
    });

    it('rawPayload holds the event and the full frame', () => {
      const frame = loadFixture('event-actor-dead');
      const [event] = mapFrame(frame);
      expect(event!.externalEvent?.rawPayload).toStrictEqual({
        event: { type: 'GAME_EVENT_TYPE_ACTOR_DEAD' },
        frame: loadFixture('event-actor-dead'),
      });
    });

    it('rawPayload.frame drops the SC_LINK_RAW_DROP paths and leaves the source frame alone', () => {
      const frame = loadFixture('event-contract');
      const [event] = mapFrame(frame, { rawDrop: ['actor.state.trackedContract', 'game.gameMode', 'not.there'] });
      const raw = event!.externalEvent?.rawPayload?.frame as TelemetryFrame;
      expect(raw.actor?.state).not.toHaveProperty('trackedContract');
      expect(raw.game).toStrictEqual({ state: 'GAME_STATE_IN_GAME' });
      expect(frame).toStrictEqual(loadFixture('event-contract'));
      // The context is built from the full frame, before the drop.
      expect(event!.payload?.contract).toBeUndefined(); // no KnownContract passed
      expect(event!.payload?.game).toStrictEqual({ state: 'IN_GAME', mode: 'SC_Default' });
    });

    it('an unknown event type in the same frame is not relayed, the known one keeps its index', () => {
      const events = mapFrame(loadFixture('event-unknown-type'));
      expect(events).toHaveLength(1);
      expect(events[0]!.correlationId).toBe(correlationId(SESSION, '224', 1));
      expect(events[0]!.externalEvent?.rawPayload?.event).toStrictEqual({ type: 'GAME_EVENT_TYPE_ACTOR_DEAD' });
    });
  });

  describe('malformed frames (P-5)', () => {
    const mapped = { sdkType: 'GAME_EVENT_TYPE_ACTOR_DEAD', type: 'external.sc.actor.dead.v1', kind: 'actor_dead' } as const;
    const attempt = (frame: TelemetryFrame) => () =>
      mapEvent(
        { event: { type: mapped.sdkType }, eventIndex: 0, mapping: mapped, frame, linkSessionId: SESSION, ingressAt: INGRESS_AT },
        deps(),
      );

    it.each([
      ['no header', {}],
      ['no sequence', { header: { gameTimeUnixMs: '1767038400000' } }],
      ['a non-decimal sequence', { header: { sequence: '-1', gameTimeUnixMs: '1767038400000' } }],
      ['no game time', { header: { sequence: '1' } }],
      ['a non-decimal game time', { header: { sequence: '1', gameTimeUnixMs: 'soon' } }],
    ])('%s throws MalformedFrameError', (_name, frame) => {
      expect(attempt(frame as TelemetryFrame)).toThrow(MalformedFrameError);
    });
  });
});
