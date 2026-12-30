import { protoEnumNames } from '../testing/proto-enums';
import { NATIVE_EVENT_TYPES } from '../types/sc-event-types';
import { EVENT_TYPE_MAP, MAPPED_TYPES, mapEventType } from './event-types';

describe('event type map (technical-architecture 4.1)', () => {
  it.each([
    ['GAME_EVENT_TYPE_ACTOR_SPAWN', 'external.sc.actor.spawned.v1', 'actor_spawn'],
    ['GAME_EVENT_TYPE_ACTOR_DEAD', 'external.sc.actor.dead.v1', 'actor_dead'],
    ['GAME_EVENT_TYPE_ACTOR_DOWNED', 'external.sc.actor.downed.v1', 'actor_downed'],
    ['GAME_EVENT_TYPE_ACTOR_RESPAWN', 'external.sc.actor.respawned.v1', 'actor_respawn'],
    ['GAME_EVENT_TYPE_ACTOR_ENTER_SEAT', 'external.sc.seat.entered.v1', 'actor_enter_seat'],
    ['GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT', 'external.sc.seat.left.v1', 'actor_leave_seat'],
  ])('%s -> %s (%s)', (sdkType, type, kind) => {
    expect(mapEventType(sdkType)).toEqual({ sdkType, type, kind });
  });

  it('produces exactly the v1 types (NATIVE_EVENT_TYPES, architecture.yaml v1_whitelist)', () => {
    expect([...MAPPED_TYPES].sort()).toEqual([...NATIVE_EVENT_TYPES].sort());
    expect(EVENT_TYPE_MAP.size).toBe(NATIVE_EVENT_TYPES.length);
  });

  it('maps every GameEventType value in the vendored proto except UNSPECIFIED', () => {
    const names = protoEnumNames('sc.game.telemetry.v1.GameEvent.GameEventType');
    expect(names).toContain('GAME_EVENT_TYPE_UNSPECIFIED');
    const relayable = names.filter((n) => n !== 'GAME_EVENT_TYPE_UNSPECIFIED');
    expect([...EVENT_TYPE_MAP.keys()].sort()).toEqual(relayable.sort());
  });

  it.each([['GAME_EVENT_TYPE_UNSPECIFIED'], ['GAME_EVENT_TYPE_ACTOR_EXPLODED'], [7], [0], [undefined], [null]])(
    'maps %p to nothing',
    (value) => {
      expect(mapEventType(value)).toBeUndefined();
    },
  );

  it('rows are frozen', () => {
    const row = mapEventType('GAME_EVENT_TYPE_ACTOR_DEAD');
    expect(Object.isFrozen(row)).toBe(true);
  });
});
