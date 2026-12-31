import { firedChanges, runSeries } from '../testing/derive-series';
import type { TelemetryFrame } from '../telemetry/frame-types';
import { detectFuel } from './fuel';
import { detectLocation, readPlace } from './location';
import { detectMissile } from './missile';
import { detectObjective } from './objective';
import { detectQuantum } from './quantum';

const ORISON = { path: ['Stanton', 'Crusader', 'Orison'], ids: ['stanton', 'stanton.crusader', 'stanton.crusader.orison'] };
const CRU_L1 = { path: ['Stanton', 'Crusader', 'Cru-L1'], ids: ['stanton', 'stanton.crusader', 'stanton.crusader.cru-l1'] };
const LORVILLE = { path: ['Stanton', 'Hurston', 'Lorville'], ids: ['stanton', 'stanton.hurston', 'stanton.hurston.lorville'] };
const HURSTON = { id: 'stanton.hurston', name: 'Hurston' };
const vehicle = (state: Record<string, unknown>): TelemetryFrame => ({ vehicle: { state } });

describe('location.changed (BL-005)', () => {
  it('carries from and to with path and ids', () => {
    expect(firedChanges('location-settled')).toEqual([{ from: ORISON, to: CRU_L1 }]);
  });

  it('after an unknown gap, reports from the new baseline', () => {
    expect(firedChanges('location-unknown-gap')).toEqual([{ from: CRU_L1, to: LORVILLE }]);
  });

  it('flapping keeps the first time the candidate was seen only while it is the same candidate', () => {
    const { results } = runSeries('location-flapping');
    expect(results.every((r) => r.changes.length === 0)).toBe(true);
  });

  it('treats a level without an id as unknown and falls back to the id for a missing display name', () => {
    expect(readPlace({ actor: { state: { location: { hierarchy: [{ id: 'a' }, { displayName: 'B' }] } } } })).toBeUndefined();
    expect(readPlace({ actor: { state: { location: { hierarchy: [{ id: 'a' }] } } } })).toEqual({ path: ['a'], ids: ['a'] });
    expect(readPlace({ actor: { state: { location: {} } } })).toBeUndefined();
    expect(readPlace({})).toBeUndefined();
  });

  it('a new candidate restarts the 2 s wait', () => {
    const at = (id: string): TelemetryFrame => ({ actor: { state: { location: { hierarchy: [{ id }] } } } });
    let m = detectLocation(undefined, at('a'), 0, 2000).memory;
    m = detectLocation(m, at('b'), 100, 2000).memory;
    m = detectLocation(m, at('c'), 1900, 2000).memory;
    expect(detectLocation(m, at('c'), 3000, 2000).changes).toEqual([]);
    expect(detectLocation(m, at('c'), 3900, 2000).changes).toHaveLength(1);
  });
});

describe('quantum.started / quantum.ended (BL-006)', () => {
  it('started carries destination, eta and distance; ended carries destination and duration', () => {
    expect(firedChanges('quantum-jump')).toEqual([
      { state: 'TRAVELING', destination: HURSTON, etaSeconds: 17, remainingDistanceM: 41000000 },
      { state: 'COOLDOWN', destination: HURSTON, durationMs: 17000 },
    ]);
  });

  it('ended after a mid-travel baseline has no duration', () => {
    expect(firedChanges('quantum-traveling-at-baseline')).toEqual([{ state: 'COOLDOWN', destination: HURSTON }]);
  });

  it('a vehicle without a quantum drive is unknown; an unset state is UNSPECIFIED', () => {
    expect(detectQuantum({ state: 'TRAVELING' }, vehicle({ name: 'x' }), 0)).toEqual({ memory: undefined, changes: [] });
    expect(detectQuantum(undefined, vehicle({ quantumTravel: {} }), 0).memory).toEqual({ state: 'UNSPECIFIED' });
  });

  it('keeps the destination while traveling and the start time across frames', () => {
    let m = detectQuantum(undefined, vehicle({ quantumTravel: { state: 'QUANTUM_TRAVEL_STATE_IDLE' } }), 0).memory;
    m = detectQuantum(m, vehicle({ quantumTravel: { state: 'QUANTUM_TRAVEL_STATE_TRAVELING' } }), 1000).memory;
    m = detectQuantum(m, vehicle({ quantumTravel: { state: 'QUANTUM_TRAVEL_STATE_TRAVELING', destination: { displayName: 'Hurston' } } }), 2000).memory;
    expect(m).toEqual({ state: 'TRAVELING', travelStartedMs: 1000, destination: { name: 'Hurston' } });
    const end = detectQuantum(m, vehicle({ quantumTravel: { state: 'QUANTUM_TRAVEL_STATE_IDLE' } }), 4000);
    expect(end.changes[0]?.change).toEqual({ state: 'IDLE', destination: { name: 'Hurston' }, durationMs: 3000 });
  });
});

describe('objective.completed (BL-007)', () => {
  it('carries completed, total, the contract title and the objective current before the rise', () => {
    expect(firedChanges('objective-completed')).toEqual([
      { completed: 2, total: 3, contract: 'Fixture Delivery', objective: 'Deliver the fixture box' },
    ]);
  });

  it('matches a contract without an id by title, and fires again after a decrease', () => {
    expect(firedChanges('objective-decrease')).toEqual([
      { completed: 2, total: 3, contract: 'Untitled Haul', objective: 'Haul the crates again' },
    ]);
  });

  it('keeps the memory while the details of a new revision have not arrived', () => {
    const memory = { key: 'c', completed: 1 };
    expect(detectObjective(memory, { revision: 9 })).toEqual({ memory, changes: [] });
    expect(detectObjective(memory, undefined)).toEqual({ memory: undefined, changes: [] });
  });

  it('treats absent counts as 0 (proto3 default)', () => {
    const r = detectObjective({ key: 'c', completed: 0 }, { revision: 1, details: { contractId: 'c', objectivesCompleted: 1 } });
    expect(r.changes[0]?.change).toEqual({ completed: 1, total: 0 });
  });
});

describe('fuel.low (BL-008)', () => {
  const t = { lowRatio: 0.15, rearmRatio: 0.25 };

  it('carries kind, ratio and threshold', () => {
    expect(firedChanges('fuel-hydrogen-low')).toEqual([
      { kind: 'hydrogen', ratio: 0.140625, threshold: 0.15 },
      { kind: 'hydrogen', ratio: 0.1171875, threshold: 0.15 },
    ]);
  });

  it('fires hydrogen first and quantum on the next frame when both cross together', () => {
    expect(firedChanges('fuel-both-low').map((c) => c.kind)).toEqual(['hydrogen', 'quantum']);
  });

  it('never runs a quantum rule without quantum fuel, and treats absent hydrogen as empty', () => {
    const r = detectFuel(undefined, vehicle({ flight: { instruments: {} } }), t);
    expect(r.memory).toEqual({ hydrogen: 'low' });
    expect(detectFuel(undefined, vehicle({ flight: {} }), t).memory).toBeUndefined();
    expect(detectFuel({ hydrogen: 'armed' }, {}, t)).toEqual({ memory: undefined, changes: [] });
  });

  it('a quantum tank appearing later is a baseline for that kind', () => {
    const r = detectFuel({ hydrogen: 'armed' }, vehicle({ flight: { instruments: { hydrogenFuel: 0.5, quantumFuel: 0.1 } } }), t);
    expect(r).toEqual({ memory: { hydrogen: 'armed', quantum: 'low' }, changes: [] });
  });
});

describe('missile.incoming (BL-009)', () => {
  it('carries the annunciator state without its prefix', () => {
    expect(firedChanges('missile-warning')).toEqual([{ state: 'MAJOR_FLASHING' }, { state: 'MAJOR_FLASHING' }]);
    expect(firedChanges('missile-active-at-baseline')).toEqual([{ state: 'MINOR_FLASHING' }]);
  });

  it('a vehicle without annunciators is not active; no vehicle is unknown', () => {
    expect(detectMissile(undefined, vehicle({ name: 'x' }), 0, 10000).memory).toEqual({ active: false });
    expect(detectMissile({ active: true }, {}, 0, 10000)).toEqual({ memory: undefined, changes: [] });
  });

  it('remembers the last firing time across inactive frames', () => {
    const on = vehicle({ annunciators: { misl: 'ANNUNCIATOR_STATE_MAJOR_ON' } });
    const off = vehicle({ annunciators: { misl: 'ANNUNCIATOR_STATE_NOMINAL' } });
    let m = detectMissile(undefined, off, 0, 10000).memory;
    m = detectMissile(m, on, 1000, 10000).memory;
    m = detectMissile(m, off, 2000, 10000).memory;
    expect(m).toEqual({ active: false, lastFiredMs: 1000 });
    expect(detectMissile(m, on, 10999, 10000).changes).toEqual([]);
    expect(detectMissile(m, on, 11000, 10000).changes).toHaveLength(1);
  });
});
