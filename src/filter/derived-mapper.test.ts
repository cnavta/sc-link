import { runSeries, SERIES_SESSION } from '../testing/derive-series';
import { loadSeries } from '../testing/fixtures';
import { internalEventV2Schema } from '../types/internal-event-v2.schema';
import { DERIVED_EVENT_TYPES } from '../types/sc-event-types';
import { derivedChange } from '../derive/types';
import { derivedCorrelationId } from './correlation-id';
import { mapDerivedEvent } from './derived-mapper';
import { MalformedFrameError } from './envelope-mapper';
import { FrameContext } from '../telemetry/frame-context';
import type { InternalEventV2 } from '../types/internal-event-v2';

const DEPS = {
  config: { playerId: 'player-1', egressDestination: 'api-gateway', rawDrop: [] as string[] },
  newTraceId: () => '00000000-0000-4000-8000-000000000001',
};

/** The first event of each derived type, mapped from its series exactly as npm start would. */
function firstEnvelopes(rawDrop: string[] = []): Map<string, InternalEventV2> {
  const out = new Map<string, InternalEventV2>();
  for (const name of ['location-settled', 'quantum-jump', 'objective-completed', 'fuel-hydrogen-low', 'missile-warning']) {
    const { frames } = loadSeries(name);
    const context = new FrameContext();
    context.reset(SERIES_SESSION);
    const contracts = frames.map((f) => context.observe(f).contract);
    runSeries(name).results.forEach((r, step) => {
      for (const change of r.changes) {
        if (out.has(change.type)) continue;
        out.set(
          change.type,
          mapDerivedEvent(
            { change, frame: frames[step]!, linkSessionId: SERIES_SESSION, ingressAt: '2026-12-30T23:00:00.000Z', ...(contracts[step] ? { contract: contracts[step] } : {}) },
            { ...DEPS, config: { ...DEPS.config, rawDrop } },
          ),
        );
      }
    });
  }
  return out;
}

describe('mapDerivedEvent (execution-plan 4.3)', () => {
  const envelopes = firstEnvelopes();

  it('covers every derived type', () => {
    expect([...envelopes.keys()].sort()).toEqual([...DERIVED_EVENT_TYPES].sort());
  });

  it.each([...DERIVED_EVENT_TYPES])('%s matches its committed snapshot and the schema', (type) => {
    const event = envelopes.get(type)!;
    expect(internalEventV2Schema.safeParse(event).success).toBe(true);
    expect(event).toMatchSnapshot();
  });

  it.each([...DERIVED_EVENT_TYPES])('%s has the derived shape: change block, rawPayload.derived, no rawPayload.event', (type) => {
    const event = envelopes.get(type)!;
    const kind = event.payload?.kind as string;
    expect(event.externalEvent?.kind).toBe(kind);
    expect(event.payload?.change).toEqual(expect.any(Object));
    expect(event.externalEvent?.metadata).toStrictEqual(event.payload);
    expect(event.externalEvent?.metadata).not.toBe(event.payload);
    expect(event.externalEvent?.rawPayload).toEqual({ derived: { rule: kind, change: event.payload?.change }, frame: expect.any(Object) });
    expect(event.externalEvent?.rawPayload).not.toHaveProperty('event');
    const sequence = (event.payload?.frame as { sequence: string }).sequence;
    expect(event.correlationId).toBe(derivedCorrelationId(SERIES_SESSION, sequence, kind));
    expect(event.externalEvent?.id).toBe(event.correlationId);
    expect(event).toMatchObject({
      ingress: { source: 'sc-link', connector: 'api' },
      identity: { external: { id: 'player-1', platform: 'star-citizen', displayName: 'FixturePilot' } },
      egress: { destination: 'api-gateway', connector: 'api', type: 'event' },
      routing: { stage: 'initial', slip: [], history: [] },
      annotations: [],
    });
  });

  it('createdAt is the game time of the frame that confirmed the change', () => {
    // location-settled fires at step 4, 2 500 ms after the base time 1767038400000.
    expect(envelopes.get('external.sc.location.changed.v1')!.externalEvent?.createdAt).toBe(new Date(1767038402500).toISOString());
  });

  it('applies SC_LINK_RAW_DROP to rawPayload.frame only', () => {
    const dropped = firstEnvelopes(['actor.state.location']).get('external.sc.location.changed.v1')!;
    expect((dropped.externalEvent?.rawPayload?.frame as { actor: { state: Record<string, unknown> } }).actor.state).not.toHaveProperty('location');
    expect(dropped.payload?.location).toBeDefined();
  });

  it('throws MalformedFrameError without a sequence or a game time', () => {
    const change = derivedChange('external.sc.fuel.low.v1', { kind: 'hydrogen', ratio: 0.1, threshold: 0.15 });
    const base = { linkSessionId: SERIES_SESSION, ingressAt: '2026-12-30T23:00:00.000Z', change };
    expect(() => mapDerivedEvent({ ...base, frame: { header: { gameTimeUnixMs: '0' } } }, DEPS)).toThrow(MalformedFrameError);
    expect(() => mapDerivedEvent({ ...base, frame: { header: { sequence: '1' } } }, DEPS)).toThrow(MalformedFrameError);
  });
});
