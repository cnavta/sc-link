import type { TelemetryFrame } from '../telemetry/frame-types';
import { loadFixture } from '../testing/fixtures';
import { SC_EVENT_TYPES, type ScEventType } from '../types/sc-event-types';
import { EVENT_TYPE_MAP } from './event-types';
import { selectEvents } from './whitelist';

const frameWith = (...types: (string | number | undefined)[]): TelemetryFrame => ({
  header: { sequence: '1', gameTimeUnixMs: '1767038400000' },
  events: { events: types.map((type) => (type === undefined ? {} : { type })) },
});

const ALL = new Set<ScEventType>(SC_EVENT_TYPES);

describe('whitelist filter', () => {
  // Invariant table test (technical-architecture 7.3): six types x whitelisted/not.
  const rows = [...EVENT_TYPE_MAP.values()].flatMap((m) => [
    [m.sdkType, m.type, true] as const,
    [m.sdkType, m.type, false] as const,
  ]);
  it.each(rows)('%s (%s) whitelisted=%s', (sdkType, type, whitelisted) => {
    const whitelist = new Set<ScEventType>(whitelisted ? [type] : SC_EVENT_TYPES.filter((t) => t !== type));
    const result = selectEvents(frameWith(sdkType), whitelist);
    if (whitelisted) {
      expect(result.selected.map((s) => s.mapping.type)).toEqual([type]);
      expect(result.droppedByWhitelist).toBe(0);
    } else {
      expect(result.selected).toEqual([]);
      expect(result.droppedByWhitelist).toBe(1);
    }
  });

  it.each([['GAME_EVENT_TYPE_UNSPECIFIED'], ['GAME_EVENT_TYPE_ACTOR_EXPLODED'], [42], [undefined]])(
    '%p is never selected, even with every type whitelisted',
    (type) => {
      const result = selectEvents(frameWith(type), ALL);
      expect(result).toEqual({ selected: [], droppedByWhitelist: 0, unmapped: 1 });
    },
  );

  it('selects nothing from a frame without events', () => {
    expect(selectEvents(loadFixture('in-menu'), ALL)).toEqual({ selected: [], droppedByWhitelist: 0, unmapped: 0 });
    expect(selectEvents({ events: {} }, ALL).selected).toEqual([]);
    expect(selectEvents({ events: { events: [] } }, ALL).selected).toEqual([]);
  });

  it('keeps each event at its position in the frame when earlier ones are dropped', () => {
    const frame = frameWith('GAME_EVENT_TYPE_UNSPECIFIED', 'GAME_EVENT_TYPE_ACTOR_DOWNED', 'GAME_EVENT_TYPE_ACTOR_DEAD');
    const result = selectEvents(frame, new Set<ScEventType>(['external.sc.actor.dead.v1']));
    expect(result.selected.map((s) => [s.eventIndex, s.mapping.kind])).toEqual([[2, 'actor_dead']]);
    expect(result).toMatchObject({ droppedByWhitelist: 1, unmapped: 1 });
  });

  it('selects both events of a two-event fixture in order', () => {
    const result = selectEvents(loadFixture('event-two'), ALL);
    expect(result.selected.map((s) => [s.eventIndex, s.mapping.type])).toEqual([
      [0, 'external.sc.actor.downed.v1'],
      [1, 'external.sc.actor.dead.v1'],
    ]);
  });

  it('an empty whitelist relays nothing', () => {
    const result = selectEvents(loadFixture('event-two'), new Set());
    expect(result).toEqual({ selected: [], droppedByWhitelist: 2, unmapped: 0 });
  });

  it('the shared empty result cannot be changed by a caller', () => {
    const result = selectEvents(loadFixture('in-menu'), ALL);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.selected)).toBe(true);
  });
});
