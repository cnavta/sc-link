import { createLogger } from '../logging/logger';
import { emptyCounters } from '../logging/status-line';
import type { TelemetryFrame } from '../telemetry/frame-types';
import type { FrameEvent } from '../telemetry/telemetry-client';
import { CaptureStream } from '../testing/capture-stream';
import { loadFixture, loadSeries } from '../testing/fixtures';
import { DerivedState } from '../derive/derived-state';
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

describe('processFrame derived events (sprint-7-648e35 BL-012)', () => {
  function derivedSetup(whitelist: ReadonlySet<ScEventType> = new Set(SC_EVENT_TYPES)) {
    const base = setup(whitelist);
    const derived = new DerivedState();
    const run = (frame: TelemetryFrame, session = SESSION) =>
      processFrame({ frame, linkSessionId: session, sequence: frame.header?.sequence }, {
        whitelist,
        config: { playerId: 'player-1', egressDestination: 'api-gateway', rawDrop: [] },
        logger: createLogger({ level: 'debug', secrets: [PASSPHRASE, TOKEN], destination: base.stream }),
        counters: base.counters,
        newTraceId: () => '00000000-0000-4000-8000-000000000009',
        now: () => new Date('2026-12-30T01:00:00.000Z'),
        derived,
      });
    return { ...base, run, derived };
  }

  it('maps a whitelisted derived change into a schema-valid envelope and counts it', () => {
    const { run, counters } = derivedSetup();
    const out = loadSeries('location-settled').frames.flatMap((f) => run(f));
    expect(out.map((e) => e.type)).toEqual(['external.sc.location.changed.v1']);
    expect(internalEventV2Schema.safeParse(out[0]).success).toBe(true);
    expect(out[0]!.ingress.ingressAt).toBe('2026-12-30T01:00:00.000Z');
    expect(counters).toMatchObject({ derived: 1, droppedByWhitelist: 0, mapErrors: 0 });
  });

  it('drops a derived type that is not whitelisted and counts it in droppedByWhitelist', () => {
    const { run, counters } = derivedSetup(new Set<ScEventType>(['external.sc.actor.dead.v1']));
    expect(loadSeries('fuel-hydrogen-low').frames.flatMap((f) => run(f))).toEqual([]);
    expect(counters).toMatchObject({ derived: 2, droppedByWhitelist: 2 });
  });

  it('puts native events first, then derived events of the same frame', () => {
    const { run } = derivedSetup();
    const [baseline, , , , confirm] = loadSeries('location-settled').frames;
    run(baseline!);
    run({ ...loadSeries('location-settled').frames[1]! });
    const withEvents = { ...confirm!, events: { events: [{ type: 'GAME_EVENT_TYPE_ACTOR_DEAD' }] } };
    expect(run(withEvents).map((e) => e.type)).toEqual(['external.sc.actor.dead.v1', 'external.sc.location.changed.v1']);
  });

  it('resets the derived memory when the linkSessionId changes', () => {
    const { run, derived } = derivedSetup();
    const frames = loadSeries('location-settled').frames;
    run(frames[0]!);
    run(frames[1]!);
    expect(derived.location?.candidate).toBeDefined();
    // Same frames on a new connection: B becomes the baseline and nothing fires.
    expect(frames.slice(1).flatMap((f) => run(f, '7d2e1f00-0000-4000-8000-000000000001'))).toEqual([]);
    expect(derived.linkSessionId).toBe('7d2e1f00-0000-4000-8000-000000000001');
  });

  it('counts a malformed frame without events once, at debug, and runs no detector', () => {
    const { run, counters, errors, stream } = derivedSetup();
    expect(run({ header: { sequence: '5' } })).toEqual([]);
    expect(counters.mapErrors).toBe(1);
    expect(errors()).toEqual([]);
    expect(stream.records().some((r) => String(r.msg).includes('skipped by derived rules'))).toBe(true);
  });

  it('a malformed frame with events is counted by the native path only', () => {
    const { run, counters } = derivedSetup();
    run({ header: { sequence: '5' }, events: { events: [{ type: 'GAME_EVENT_TYPE_ACTOR_DEAD' }] } });
    expect(counters.mapErrors).toBe(1);
  });

  it('logs a failing detector once at error with its rule and keeps the other rules', () => {
    const { run, counters, errors } = derivedSetup();
    run({ header: { sequence: '1', gameTimeUnixMs: '0' }, actor: { state: { location: { hierarchy: [{ id: 'a' }] } } } });
    const exploding = {
      header: { sequence: '2', gameTimeUnixMs: '1' },
      actor: { state: { location: { hierarchy: [{ id: 'a' }] } } },
      get vehicle(): never {
        throw new Error(`boom ${TOKEN}`);
      },
    } as unknown as TelemetryFrame;
    expect(run(exploding)).toEqual([]);
    expect(counters.mapErrors).toBe(3);
    expect(errors().map((e) => (e.telemetry as { rule: string }).rule)).toEqual(['quantum', 'fuel', 'missile']);
    expect(errors().map((e) => e.msg)).toEqual(['derived rule failed', 'derived rule failed', 'derived rule failed']);
  });

  it('a derived mapping failure drops only that event, with one error', () => {
    const { run, counters, errors } = derivedSetup();
    const spy = jest.spyOn(mapper, 'assembleEnvelope').mockImplementation(() => {
      throw new Error('mapper bug');
    });
    try {
      expect(loadSeries('missile-warning').frames.flatMap((f) => run(f))).toEqual([]);
    } finally {
      spy.mockRestore();
    }
    expect(counters).toMatchObject({ derived: 2, mapErrors: 2 });
    expect(errors().map((e) => e.msg)).toEqual(['derived event dropped: mapping failed', 'derived event dropped: mapping failed']);
  });

  it('never writes either secret from the derive path', () => {
    const { run, stream } = derivedSetup();
    run({ header: { sequence: '1', gameTimeUnixMs: '0' }, vehicle: { state: { annunciators: {} } } });
    run({
      header: { sequence: '2', gameTimeUnixMs: '1' },
      get vehicle(): never {
        throw new Error(`boom ${PASSPHRASE} ${TOKEN}`);
      },
    } as unknown as TelemetryFrame);
    expect(stream.lines.length).toBeGreaterThan(0);
    for (const line of stream.lines) {
      expect(line).not.toContain(PASSPHRASE);
      expect(line).not.toContain(TOKEN);
    }
  });
});
