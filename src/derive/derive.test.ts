import { seriesNames, loadSeries } from '../testing/fixtures';
import { runSeries } from '../testing/derive-series';
import { DERIVED_EVENT_TYPES } from '../types/sc-event-types';
import { DerivedState } from './derived-state';
import { derive } from './derive';
import { DERIVE_THRESHOLDS } from './thresholds';
import { DERIVED_KINDS } from './types';
import type { TelemetryFrame } from '../telemetry/frame-types';

describe('derive() over every frame series (execution-plan 8.1)', () => {
  it.each(seriesNames())('%s fires exactly its expected kinds at its expected steps', (name) => {
    expect(runSeries(name).fired).toEqual(loadSeries(name).expect);
  });

  it('never fires on the first frame of any series (baseline, P-4)', () => {
    for (const name of seriesNames()) expect(runSeries(name).fired.filter((f) => f.step === 0)).toEqual([]);
  });

  it('reports no detector errors and skips no frame on the fixtures', () => {
    for (const name of seriesNames()) {
      for (const r of runSeries(name).results) {
        expect(r.errors).toEqual([]);
        expect(r.skipped).toBe(false);
      }
    }
  });
});

describe('derive() rules', () => {
  it('kinds are <subject>_<verb> of each derived type', () => {
    expect(Object.keys(DERIVED_KINDS)).toEqual([...DERIVED_EVENT_TYPES]);
    for (const [type, kind] of Object.entries(DERIVED_KINDS)) {
      const [, , subject, verb] = type.split('.');
      expect(kind).toBe(`${subject}_${verb}`);
    }
  });

  it('pins the P-5 thresholds', () => {
    expect(DERIVE_THRESHOLDS).toEqual({ locationStableMs: 2000, fuelLowRatio: 0.15, fuelRearmRatio: 0.25, missileCooldownMs: 10000 });
    expect(Object.isFrozen(DERIVE_THRESHOLDS)).toBe(true);
  });

  it('returns changes in table order when several rules fire in one frame', () => {
    const state = new DerivedState();
    state.reset('s');
    const frame = (seq: number, ms: number, misl: string, fuel: number, qt: string, loc: string): TelemetryFrame => ({
      header: { sequence: String(seq), gameTimeUnixMs: String(ms) },
      actor: { state: { location: { hierarchy: [{ id: loc }] } } },
      vehicle: {
        state: {
          quantumTravel: { state: qt },
          flight: { instruments: { hydrogenFuel: fuel } },
          annunciators: { misl },
        },
      },
    });
    derive(state, { frame: frame(1, 0, 'ANNUNCIATOR_STATE_NOMINAL', 0.5, 'QUANTUM_TRAVEL_STATE_IDLE', 'a') });
    derive(state, { frame: frame(2, 100, 'ANNUNCIATOR_STATE_NOMINAL', 0.5, 'QUANTUM_TRAVEL_STATE_IDLE', 'b') });
    const r = derive(state, { frame: frame(3, 5000, 'ANNUNCIATOR_STATE_MAJOR_ON', 0.1, 'QUANTUM_TRAVEL_STATE_TRAVELING', 'b') });
    expect(r.changes.map((c) => c.type)).toEqual([
      'external.sc.location.changed.v1',
      'external.sc.quantum.started.v1',
      'external.sc.fuel.low.v1',
      'external.sc.missile.incoming.v1',
    ]);
  });

  it('isolates a throwing detector: it is reported, loses its memory, and the others still run', () => {
    const state = new DerivedState();
    state.reset('s');
    const base: TelemetryFrame = {
      header: { sequence: '1', gameTimeUnixMs: '0' },
      actor: { state: { location: { hierarchy: [{ id: 'a' }] } } },
      vehicle: { state: { annunciators: { misl: 'ANNUNCIATOR_STATE_NOMINAL' } } },
    };
    derive(state, { frame: base });
    expect(state.missile).toEqual({ active: false });
    const exploding = {
      header: { sequence: '2', gameTimeUnixMs: '3000' },
      actor: { state: { location: { hierarchy: [{ id: 'b' }] } } },
      get vehicle(): never {
        throw new Error('boom');
      },
    } as unknown as TelemetryFrame;
    const r = derive(state, { frame: exploding });
    expect(r.errors.map((e) => e.rule)).toEqual(['quantum', 'fuel', 'missile']);
    expect(state.missile).toBeUndefined();
    expect(state.location?.candidate?.ids).toEqual(['b']);
  });

  it.each([
    ['no sequence', { header: { gameTimeUnixMs: '0' } }],
    ['a non-decimal sequence', { header: { sequence: '-1', gameTimeUnixMs: '0' } }],
    ['no game time', { header: { sequence: '1' } }],
    ['a non-integer game time', { header: { sequence: '1', gameTimeUnixMs: '1.5' } }],
  ])('skips a frame with %s and leaves the memory untouched', (_case, frame) => {
    const state = new DerivedState();
    state.reset('s');
    const r = derive(state, { frame: { ...frame, actor: { state: { location: { hierarchy: [{ id: 'a' }] } } } } as TelemetryFrame });
    expect(r).toEqual({ changes: [], errors: [], skipped: true });
    expect(state.size).toBe(1);
  });

  it('accepts injected thresholds', () => {
    const state = new DerivedState();
    state.reset('s');
    const at = (seq: number, ms: number, id: string): TelemetryFrame => ({
      header: { sequence: String(seq), gameTimeUnixMs: String(ms) },
      actor: { state: { location: { hierarchy: [{ id }] } } },
    });
    const fast = { ...DERIVE_THRESHOLDS, locationStableMs: 0 };
    derive(state, { frame: at(1, 0, 'a') }, fast);
    expect(derive(state, { frame: at(2, 10, 'b') }, fast).changes).toEqual([]);
    expect(derive(state, { frame: at(3, 10, 'b') }, fast).changes).toHaveLength(1);
  });
});
