import { createLogger } from '../logging/logger';
import { emptyCounters } from '../logging/status-line';
import type { TelemetryFrame } from '../telemetry/frame-types';
import type { FrameEvent } from '../telemetry/telemetry-client';
import { CaptureStream } from '../testing/capture-stream';
import { loadFixture } from '../testing/fixtures';
import { internalEventV2Schema } from '../types/internal-event-v2.schema';
import { SC_EVENT_TYPES, type ScEventType } from '../types/sc-event-types';
import { correlationId } from './correlation-id';
import * as mapper from './envelope-mapper';
import { type FrameProcessorDeps, processFrame } from './frame-processor';

const SESSION = '0f8b6a52-3c1d-4e0a-9b7f-2d5c8e1a4b60';
const PASSPHRASE = 'telemetry-passphrase-SECRET-1';
const TOKEN = 'gateway-token-SECRET-2';

function setup(whitelist: ReadonlySet<ScEventType> = new Set(SC_EVENT_TYPES)) {
  const stream = new CaptureStream();
  const counters = emptyCounters();
  let trace = 0;
  const deps: FrameProcessorDeps = {
    whitelist,
    config: { playerId: 'player-1', egressDestination: 'api-gateway', rawDrop: [] },
    logger: createLogger({ level: 'debug', secrets: [PASSPHRASE, TOKEN], destination: stream }),
    counters,
    newTraceId: () => `00000000-0000-4000-8000-${String((trace += 1)).padStart(12, '0')}`,
    now: () => new Date('2026-12-30T01:00:00.000Z'),
  };
  const run = (frame: TelemetryFrame, extra: Partial<FrameEvent> = {}) =>
    processFrame({ frame, linkSessionId: SESSION, sequence: frame.header?.sequence, ...extra } as FrameEvent, deps);
  const errors = () => stream.records().filter((r) => r.level === 50);
  return { stream, counters, run, errors };
}

describe('processFrame (technical-architecture 5.2)', () => {
  it('maps each whitelisted event to a schema-valid envelope stamped with the read time', () => {
    const { run, counters, errors } = setup();
    const events = run(loadFixture('event-two'));
    expect(events.map((e) => e.type)).toEqual(['external.sc.actor.downed.v1', 'external.sc.actor.dead.v1']);
    for (const e of events) {
      expect(internalEventV2Schema.safeParse(e).success).toBe(true);
      expect(e.ingress.ingressAt).toBe('2026-12-30T01:00:00.000Z');
    }
    expect(events[0]!.traceId).not.toBe(events[1]!.traceId);
    expect(counters).toMatchObject({ droppedByWhitelist: 0, mapErrors: 0 });
    expect(errors()).toEqual([]);
  });

  it('returns nothing and logs nothing for a frame without events', () => {
    const { run, stream } = setup();
    expect(run(loadFixture('in-menu'))).toEqual([]);
    expect(stream.lines).toEqual([]);
  });

  it('counts whitelist drops', () => {
    const { run, counters } = setup(new Set<ScEventType>(['external.sc.actor.dead.v1']));
    expect(run(loadFixture('event-two')).map((e) => e.type)).toEqual(['external.sc.actor.dead.v1']);
    expect(counters.droppedByWhitelist).toBe(1);
  });

  it('logs unmapped event types at debug only', () => {
    const { run, stream } = setup();
    expect(run(loadFixture('event-unknown-type'))).toHaveLength(1);
    const unmapped = stream.records().filter((r) => r.msg === 'unmapped telemetry event type');
    expect(unmapped).toHaveLength(1);
    expect(unmapped[0]!.level).toBe(20);
  });

  it('passes the carried-over contract to the mapper', () => {
    const { run } = setup();
    const [event] = run(loadFixture('event-actor-dead'), { contract: { revision: 2, details: { title: 'Haul' } } });
    expect(event!.payload?.contract).toStrictEqual({ title: 'Haul' });
  });

  it('a malformed frame logs one error per event, yields nothing and never throws', () => {
    const { run, counters, errors } = setup();
    const frame = loadFixture('event-two');
    delete frame.header!.sequence;
    expect(() => run(frame)).not.toThrow();
    expect(run(frame)).toEqual([]);
    expect(counters.mapErrors).toBe(4);
    expect(errors()).toHaveLength(4);
    expect(errors()[0]).toMatchObject({
      msg: 'telemetry event dropped: mapping failed',
      telemetry: { eventIndex: 0, type: 'external.sc.actor.downed.v1', error: expect.stringContaining('MalformedFrameError') },
    });
  });

  it('a failure in one event leaves the other events of the frame mapped', () => {
    const { run, counters, errors } = setup();
    const frame = loadFixture('event-two');
    // A stand-in for a mapper bug: the first call throws, the second maps normally.
    const spy = jest.spyOn(mapper, 'mapEvent').mockImplementationOnce(() => {
      throw new TypeError('mapper bug');
    });
    const events = run(frame);
    spy.mockRestore();
    expect(events.map((e) => e.correlationId)).toEqual([correlationId(SESSION, '210', 1)]);
    expect(counters.mapErrors).toBe(1);
    expect(errors()).toHaveLength(1);
    expect(errors()[0]!.telemetry).toMatchObject({ sequence: '210', eventIndex: 0, error: 'TypeError: mapper bug' });
  });

  it('a frame whose events list is not a list is dropped with one error', () => {
    const { run, counters, errors } = setup();
    const frame = { header: { sequence: '9', gameTimeUnixMs: '1' }, events: { events: 'nope' } } as unknown as TelemetryFrame;
    expect(run(frame)).toEqual([]);
    expect(counters.mapErrors).toBe(1);
    expect(errors()).toHaveLength(1);
  });

  it('never writes either secret, even when an error message contains one', () => {
    const { run, stream, errors } = setup();
    const frame = loadFixture('event-actor-dead');
    Object.defineProperty(frame.actor!, 'state', {
      enumerable: true,
      get() {
        throw new Error(`boom ${PASSPHRASE} ${TOKEN}`);
      },
    });
    expect(run(frame)).toEqual([]);
    expect(errors()).toHaveLength(1);
    expect(stream.text).not.toContain(PASSPHRASE);
    expect(stream.text).not.toContain(TOKEN);
  });
});
