import { DerivedState } from './derived-state';
import { derive } from './derive';
import { loadSeries, seriesNames } from '../testing/fixtures';

describe('DerivedState (sprint-7-648e35 P-4)', () => {
  it('starts empty and keeps only the session after reset', () => {
    const state = new DerivedState();
    expect(state.size).toBe(0);
    state.reset('s1');
    expect(state.linkSessionId).toBe('s1');
    expect(state.size).toBe(1);
  });

  it('reset clears every rule slot, so the next frame is a baseline again', () => {
    const { frames } = loadSeries('location-settled');
    const state = new DerivedState();
    state.reset('s1');
    for (const frame of frames.slice(0, 2)) derive(state, { frame });
    expect(state.location?.candidate).toBeDefined();
    state.reset('s2');
    expect(state.location).toBeUndefined();
    expect(state.size).toBe(1);
    // B held 2 s after a reconnect is a baseline, not a change (a change during a reconnect is missed by design).
    for (const frame of frames.slice(1)) expect(derive(state, { frame }).changes).toEqual([]);
  });

  it('stays bounded over 10 000 frames of every series', () => {
    const state = new DerivedState();
    state.reset('s');
    let sequence = 1n;
    let time = 0n;
    const all = seriesNames().flatMap((name) => loadSeries(name).frames);
    for (let i = 0; i < 10_000; i += 1) {
      const frame = all[i % all.length]!;
      time += 50n;
      derive(state, { frame: { ...frame, header: { sequence: String(sequence++), gameTimeUnixMs: String(time) } } });
      expect(state.size).toBeLessThanOrEqual(6);
    }
    expect(JSON.stringify(state).length).toBeLessThan(2_000);
  });
});
