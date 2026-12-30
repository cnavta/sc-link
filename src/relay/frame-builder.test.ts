import { exampleEnvelope } from '../testing/example-envelope';
import { buildFrame, type PlainFrame } from './frame-builder';

const NOW = new Date('2026-12-29T20:14:03.200Z');

describe('buildFrame: inject mode (technical-architecture 4.3)', () => {
  const event = exampleEnvelope();
  const frame = buildFrame(event, 'inject', NOW);

  it('matches the committed snapshot', () => {
    expect(frame).toMatchSnapshot();
  });

  it('has exactly type, payload.event and metadata {id, timestamp}', () => {
    expect(frame).toStrictEqual({
      type: 'event.inject.v2',
      payload: { event },
      metadata: { id: event.correlationId, timestamp: '2026-12-29T20:14:03.200Z' },
    });
  });
});

describe('buildFrame: frame mode (technical-architecture 4.4)', () => {
  const event = exampleEnvelope();
  const frame = buildFrame(event, 'frame', NOW) as PlainFrame;

  it('matches the committed snapshot', () => {
    expect(frame).toMatchSnapshot();
  });

  it('uses the event type, the payload plus playerId and externalEvent, and the correlationId as metadata.id', () => {
    expect(Object.keys(frame).sort()).toEqual(['metadata', 'payload', 'type']);
    expect(frame.type).toBe('external.sc.actor.dead.v1');
    expect(frame.payload).toStrictEqual({ ...event.payload, playerId: 'player-1', externalEvent: event.externalEvent });
    expect(frame.metadata).toStrictEqual({ id: event.correlationId, timestamp: '2026-12-29T20:14:03.200Z' });
  });

  it('takes playerId from identity.external.id, never the in-game name', () => {
    expect(frame.payload.playerId).toBe(event.identity.external.id);
    expect(frame.payload.playerId).not.toBe(event.identity.external.displayName);
  });

  it('omits externalEvent when the envelope has none', () => {
    const { externalEvent: _drop, ...bare } = event;
    void _drop;
    expect(buildFrame(bare, 'frame', NOW).payload).not.toHaveProperty('externalEvent');
  });
});

describe('buildFrame: purity', () => {
  it.each(['inject', 'frame'] as const)('%s mode does not mutate the envelope', (mode) => {
    const event = exampleEnvelope();
    const before = structuredClone(event);
    buildFrame(event, mode, NOW);
    expect(event).toStrictEqual(before);
  });

  it('defaults the timestamp to the current time', () => {
    const before = Date.now();
    const ts = Date.parse(buildFrame(exampleEnvelope(), 'inject').metadata.timestamp);
    expect(ts).toBeGreaterThanOrEqual(before);
  });
});
