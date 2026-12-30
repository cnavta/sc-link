import { DerivedState } from '../derive/derived-state';
import { processFrame } from '../filter/frame-processor';
import { EVENT_TYPE_MAP } from '../filter/event-types';
import { createLogger } from '../logging/logger';
import { emptyCounters } from '../logging/status-line';
import { FrameContext } from '../telemetry/frame-context';
import type { TelemetryFrame } from '../telemetry/frame-types';
import { CaptureStream } from '../testing/capture-stream';
import { loadSeries } from '../testing/fixtures';
import { DERIVED_EVENT_TYPES, SC_EVENT_TYPES, type ScEventType } from '../types/sc-event-types';

// Invariant "never relay a non-whitelisted type" (technical-architecture 7.3, sprint-7-648e35 BL-014), at the
// frame-processor level that feeds the relay: all twelve types x whitelisted/not, native and derived.
const SESSION = '0f8b6a52-3c1d-4e0a-9b7f-2d5c8e1a4b60';

/** Series that make each derived type fire (dev-mock-derived fires every one of them). */
const DERIVED_SOURCE = 'dev-mock-derived';

function relayed(frames: TelemetryFrame[], whitelist: ReadonlySet<ScEventType>): string[] {
  const context = new FrameContext();
  context.reset(SESSION);
  const derived = new DerivedState();
  const deps = {
    whitelist,
    config: { playerId: 'player-1', egressDestination: 'api-gateway', rawDrop: [] },
    logger: createLogger({ level: 'debug', secrets: [], destination: new CaptureStream() }),
    counters: emptyCounters(),
    newTraceId: () => '00000000-0000-4000-8000-000000000001',
    now: () => new Date('2026-12-30T01:00:00.000Z'),
    derived,
  };
  return frames.flatMap((frame) => {
    const verdict = context.observe(frame);
    return processFrame(
      { frame, linkSessionId: SESSION, ...(frame.header?.sequence ? { sequence: frame.header.sequence } : {}), ...(verdict.contract ? { contract: verdict.contract } : {}) },
      deps,
    ).map((e) => e.type);
  });
}

const nativeFrames = (sdkType: string | number): TelemetryFrame[] => [
  { header: { sequence: '1', gameTimeUnixMs: '1767038400000' }, events: { events: [{ type: sdkType }] } },
];

const sourceFor = (type: ScEventType): TelemetryFrame[] => {
  const native = [...EVENT_TYPE_MAP.values()].find((m) => m.type === type);
  return native ? nativeFrames(native.sdkType) : loadSeries(DERIVED_SOURCE).frames;
};

describe('never relay a non-whitelisted type: twelve types x whitelisted/not', () => {
  it('the table covers every type', () => {
    expect(SC_EVENT_TYPES).toHaveLength(12);
    expect(DERIVED_EVENT_TYPES.every((t) => relayed(sourceFor(t), new Set(SC_EVENT_TYPES)).includes(t))).toBe(true);
  });

  const rows = SC_EVENT_TYPES.flatMap((type) => [[type, true] as const, [type, false] as const]);
  it.each(rows)('%s whitelisted=%s', (type, whitelisted) => {
    const whitelist = new Set<ScEventType>(whitelisted ? [type] : SC_EVENT_TYPES.filter((t) => t !== type));
    const out = relayed(sourceFor(type), whitelist);
    for (const t of out) expect(whitelist.has(t as ScEventType)).toBe(true);
    expect(out.filter((t) => t === type)).toHaveLength(whitelisted ? 1 : 0);
  });

  it.each([['GAME_EVENT_TYPE_UNSPECIFIED'], [42]])('%p is never relayed, even with every type whitelisted', (sdkType) => {
    expect(relayed(nativeFrames(sdkType), new Set(SC_EVENT_TYPES))).toEqual([]);
  });

  it('an empty whitelist relays nothing, native or derived', () => {
    expect(relayed([...loadSeries(DERIVED_SOURCE).frames, ...nativeFrames('GAME_EVENT_TYPE_ACTOR_DEAD')], new Set())).toEqual([]);
  });
});
