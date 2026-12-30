import type { KnownContract } from '../telemetry/frame-context';
import type { TelemetryFrame } from '../telemetry/frame-types';
import { loadFixture } from '../testing/fixtures';
import { protoEnumNames } from '../testing/proto-enums';
import { ENUM_PREFIXES, buildContext, stripEnumPrefix, unixMsToIso } from './context';

const contractOf = (frame: TelemetryFrame): KnownContract | undefined => {
  const tracked = frame.actor?.state?.trackedContract;
  return tracked ? { revision: tracked.revision ?? 0, ...(tracked.details ? { details: tracked.details } : {}) } : undefined;
};

/** Seated in a vehicle, inside a jurisdiction, tracking a contract: every 4.5 source is present. */
function fullFrame(): TelemetryFrame {
  const seated = loadFixture('seated-vehicle');
  const onFoot = loadFixture('on-foot-contract');
  return {
    ...seated,
    actor: {
      state: {
        ...seated.actor?.state,
        location: onFoot.actor?.state?.location,
        trackedContract: onFoot.actor?.state?.trackedContract,
      },
    },
  };
}

/** No undefined values anywhere and nothing JSON would change. */
function expectJsonClean(value: unknown): void {
  expect(JSON.parse(JSON.stringify(value))).toStrictEqual(value);
}

describe('buildContext (technical-architecture 4.5)', () => {
  it('produces every key from a full frame', () => {
    const frame = fullFrame();
    const context = buildContext(frame, contractOf(frame), 'actor_enter_seat');
    expect(context).toStrictEqual({
      kind: 'actor_enter_seat',
      player: { name: 'FixturePilot' },
      game: { state: 'IN_GAME', mode: 'SC_Default' },
      location: {
        path: ['Stanton', 'Crusader', 'Orison'],
        ids: ['stanton', 'stanton.crusader', 'stanton.crusader.orison'],
        jurisdiction: 'Crusader Industries',
        armistice: true,
      },
      actor: { locomotion: 'SEATED', seat: 'Pilot Seat', operatorMode: 'FLIGHT' },
      vehicle: { name: 'Fixture Runner', className: 'FIXT_Runner' },
      contract: { title: 'Fixture Delivery', objective: 'Deliver the fixture box' },
      frame: { sequence: '104', gameTime: '2025-12-29T20:00:00.000Z' },
    });
    expectJsonClean(context);
  });

  it('in menu (no actor sub-frame): only kind, game and frame', () => {
    const context = buildContext(loadFixture('in-menu'), undefined, 'actor_spawn');
    expect(context).toStrictEqual({
      kind: 'actor_spawn',
      game: { state: 'FRONT_END' },
      frame: { sequence: '100', gameTime: '2025-12-29T20:00:00.000Z' },
    });
    expectJsonClean(context);
  });

  it('a frame with only a header gives only kind and frame, and an empty frame only kind', () => {
    expect(buildContext({ header: { sequence: '5' } }, undefined, 'actor_dead')).toStrictEqual({
      kind: 'actor_dead',
      frame: { sequence: '5' },
    });
    expect(buildContext({}, undefined, 'actor_dead')).toStrictEqual({ kind: 'actor_dead' });
  });

  it('location unknown: no location key; actor without a player name: no player key', () => {
    const frame = loadFixture('event-actor-dead');
    delete frame.actor!.state!.location;
    delete frame.actor!.state!.playerName;
    const context = buildContext(frame, undefined, 'actor_dead');
    expect(context).not.toHaveProperty('location');
    expect(context).not.toHaveProperty('player');
    expect(context.actor).toStrictEqual({ locomotion: 'ON_FOOT' });
    expectJsonClean(context);
  });

  it('armistice defaults to false when a location is sent without armisticeZone', () => {
    const frame = loadFixture('seated-vehicle');
    const context = buildContext(frame, undefined, 'actor_enter_seat');
    expect(context.location).toStrictEqual({
      path: ['Stanton', 'Crusader'],
      ids: ['stanton', 'stanton.crusader'],
      armistice: false,
    });
  });

  it('an empty location gives only armistice false', () => {
    const frame: TelemetryFrame = { actor: { state: { location: {} } } };
    expect(buildContext(frame, undefined, 'actor_dead').location).toStrictEqual({ armistice: false });
  });

  it('a hierarchy entry without a display name falls back to its id in the path', () => {
    const frame: TelemetryFrame = { actor: { state: { location: { hierarchy: [{ id: 'stanton' }, {}] } } } };
    expect(buildContext(frame, undefined, 'actor_dead').location).toStrictEqual({
      path: ['stanton'],
      ids: ['stanton'],
      armistice: false,
    });
  });

  it('takes the contract from the carried-over details, not only the current frame', () => {
    const frame = loadFixture('on-foot-contract-no-details');
    expect(frame.actor?.state?.trackedContract?.details).toBeUndefined();
    const known = contractOf(loadFixture('on-foot-contract'));
    expect(buildContext(frame, known, 'actor_dead').contract).toStrictEqual({
      title: 'Fixture Delivery',
      objective: 'Deliver the fixture box',
    });
  });

  it('a tracked contract without known details gives no contract key', () => {
    const frame = loadFixture('on-foot-contract-no-details');
    expect(buildContext(frame, { revision: 3 }, 'actor_dead')).not.toHaveProperty('contract');
  });

  it('a contract with a title but no current objective keeps only the title', () => {
    const context = buildContext({}, { revision: 1, details: { title: 'Haul' } }, 'actor_dead');
    expect(context.contract).toStrictEqual({ title: 'Haul' });
  });

  it('a vehicle sub-frame without state gives no vehicle key', () => {
    expect(buildContext({ vehicle: {} }, undefined, 'actor_dead')).not.toHaveProperty('vehicle');
  });

  it('keeps int64 values as strings beyond 2^53', () => {
    const context = buildContext({ header: { sequence: '18446744073709551615' } }, undefined, 'actor_dead');
    expect(context.frame).toStrictEqual({ sequence: '18446744073709551615' });
  });
});

describe('enum prefixes (P-3)', () => {
  it.each(Object.entries(ENUM_PREFIXES))('every %s value carries %s in the vendored proto', (name, prefix) => {
    const values = protoEnumNames(name);
    expect(values.length).toBeGreaterThan(1);
    for (const value of values) expect(value.startsWith(prefix)).toBe(true);
  });

  it.each([
    ['GAME_STATE_IN_GAME', 'GAME_STATE_', 'IN_GAME'],
    ['ACTOR_LOCOMOTION_STATE_ON_FOOT', 'ACTOR_LOCOMOTION_STATE_', 'ON_FOOT'],
    ['ACTOR_OPERATOR_MODE_FLIGHT', 'ACTOR_OPERATOR_MODE_', 'FLIGHT'],
    ['SOMETHING_NEW', 'GAME_STATE_', 'SOMETHING_NEW'],
    ['GAME_STATE_', 'GAME_STATE_', 'GAME_STATE_'],
    [9, 'GAME_STATE_', '9'],
  ])('%p without %s is %p', (value, prefix, expected) => {
    expect(stripEnumPrefix(value, prefix)).toBe(expected);
  });

  it.each([[undefined], [''], [null], [{}]])('%p gives undefined', (value) => {
    expect(stripEnumPrefix(value, 'GAME_STATE_')).toBeUndefined();
  });
});

describe('unixMsToIso', () => {
  it.each([
    ['1767038400000', '2025-12-29T20:00:00.000Z'],
    ['0', '1970-01-01T00:00:00.000Z'],
  ])('%s -> %s', (value, iso) => {
    expect(unixMsToIso(value)).toBe(iso);
  });

  it.each([[undefined], [''], ['12a'], [1767038400000], ['99999999999999999999']])('%p -> undefined', (value) => {
    expect(unixMsToIso(value)).toBeUndefined();
  });
});
