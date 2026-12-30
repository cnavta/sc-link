import { loadFixture } from '../testing/fixtures';
import { dropPaths } from './raw-drop';

describe('dropPaths (raw section drop list)', () => {
  const frame = () => loadFixture('on-foot-contract');

  it('keeps the full frame when the list is empty', () => {
    expect(dropPaths(frame(), [])).toEqual(frame());
  });

  it('removes a nested path', () => {
    const out = dropPaths(frame(), ['actor.state.uecBalance']);
    expect(out.actor?.state).not.toHaveProperty('uecBalance');
    expect(out.actor?.state?.playerName).toBe('FixturePilot');
  });

  it('removes every listed path, including a whole sub-frame', () => {
    const out = dropPaths(frame(), ['actor.state.trackedContract.details', 'game']);
    expect(out).not.toHaveProperty('game');
    expect(out.actor?.state?.trackedContract).toEqual({ revision: 3 });
  });

  it.each([['vehicle.state.name'], ['actor.state.nope'], ['nope'], ['actor.state.location.hierarchy.0.id'], ['']])(
    'ignores %p, which does not exist or crosses an array',
    (path) => {
      expect(dropPaths(frame(), [path])).toEqual(frame());
    },
  );

  it('never changes the input frame', () => {
    const input = frame();
    const before = structuredClone(input);
    const out = dropPaths(input, ['actor.state.uecBalance', 'game']);
    expect(input).toEqual(before);
    expect(out).not.toBe(input);
    expect(out.header).not.toBe(input.header);
  });

  it('does not walk into inherited properties', () => {
    expect(dropPaths(frame(), ['constructor.name', 'toString'])).toEqual(frame());
  });
});
