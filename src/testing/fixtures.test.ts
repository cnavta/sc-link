import { loadTelemetryProto } from '../telemetry/proto-loader';
import { fixtureNames, frameSequence, loadFixture, withSequence } from './fixtures';

// Every fixture must survive an encode/decode round trip through the vendored protos unchanged, so a fixture
// can't drift from the schema: an unknown or misspelled field is dropped by the encoder and the
// comparison fails (technical-architecture 7.2).
describe('fixture frames', () => {
  const proto = loadTelemetryProto();
  const names = fixtureNames();

  it('include the situations sprint 3 and 4 need', () => {
    expect(names).toEqual(
      expect.arrayContaining([
        'in-menu',
        'on-foot-contract',
        'on-foot-contract-no-details',
        'contract-new-revision',
        'seated-vehicle',
        'event-actor-spawn',
        'event-actor-dead',
        'event-actor-downed',
        'event-actor-respawn',
        'event-actor-enter-seat',
        'event-actor-leave-seat',
        'event-two',
        'large-sequence',
        // sprint 4 (BL-007): the mapper's situations
        'example-4-6',
        'event-in-menu',
        'event-contract',
        'event-location-unknown',
        'event-no-jurisdiction',
        'event-unknown-type',
      ]),
    );
  });

  it.each(names)('%s round-trips through the vendored protos unchanged', (name) => {
    const frame = loadFixture(name);
    expect(proto.decodeFrame(proto.encodeFrame(frame))).toEqual(frame);
  });

  it('a misspelled field fails the round trip', () => {
    const frame = { ...loadFixture('in-menu'), game: { stat: 'GAME_STATE_IN_GAME' } };
    expect(proto.decodeFrame(proto.encodeFrame(frame as never))).not.toEqual(frame);
  });

  it('cover each of the six GameEventType values', () => {
    const types = names
      .filter((n) => n.startsWith('event-actor-'))
      .flatMap((n) => loadFixture(n).events?.events?.map((e) => e.type) ?? []);
    expect(new Set(types)).toEqual(
      new Set([
        'GAME_EVENT_TYPE_ACTOR_SPAWN',
        'GAME_EVENT_TYPE_ACTOR_DEAD',
        'GAME_EVENT_TYPE_ACTOR_DOWNED',
        'GAME_EVENT_TYPE_ACTOR_RESPAWN',
        'GAME_EVENT_TYPE_ACTOR_ENTER_SEAT',
        'GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT',
      ]),
    );
  });

  it('keep a sequence above 2^53 exact as a string', () => {
    const frame = loadFixture('large-sequence');
    expect(frame.header?.sequence).toBe('9007199254740993');
    expect(proto.decodeFrame(proto.encodeFrame(frame)).header?.sequence).toBe('9007199254740993');
  });

  it('withSequence and frameSequence set increasing sequences without changing the source', () => {
    const base = loadFixture('in-menu');
    expect(withSequence(base, 7n).header?.sequence).toBe('7');
    expect(base.header?.sequence).toBe('100');
    expect(frameSequence('in-menu', 3, 2n ** 60n).map((f) => f.header?.sequence)).toEqual([
      '1152921504606846976',
      '1152921504606846977',
      '1152921504606846978',
    ]);
  });
});
