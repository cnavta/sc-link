import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { TelemetryFrame } from '../telemetry/frame-types';

/**
 * Fixture frames (technical-architecture 7.2): hand-written proto-JSON in lowerCamelCase (P-5), never game
 * captures. The JSON lives in src/testing/fixtures/frames/ and is read from there from both src/ and dist/.
 */
export const FIXTURE_DIR = path.resolve(__dirname, '..', '..', 'src', 'testing', 'fixtures', 'frames');

export function fixtureNames(): string[] {
  return readdirSync(FIXTURE_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .sort();
}

/** A fresh copy of the named fixture, so tests can change it freely. */
export function loadFixture(name: string): TelemetryFrame {
  return JSON.parse(readFileSync(path.join(FIXTURE_DIR, `${name}.json`), 'utf8')) as TelemetryFrame;
}

/** The fixture with its header.sequence replaced (uint64 as a decimal string). */
export function withSequence(frame: TelemetryFrame, sequence: bigint | number | string): TelemetryFrame {
  return { ...frame, header: { ...frame.header, sequence: String(sequence) } };
}

/** `count` copies of the named fixture with sequences start, start+1, ... */
export function frameSequence(name: string, count: number, start: bigint | number = 1): TelemetryFrame[] {
  const base = loadFixture(name);
  const first = BigInt(start);
  return Array.from({ length: count }, (_, i) => withSequence(base, first + BigInt(i)));
}

/**
 * Frame series (sprint-7-648e35 BL-003): `src/testing/fixtures/series/<name>.json` holds a `base` frame and a
 * list of `steps`. Each step starts from the previous step's frame, applies `unset` (dot paths) then `set` (dot
 * path -> value), and gets `header.sequence` = base sequence + step index and `header.gameTimeUnixMs` = base
 * time + `at`. `expect` lists the derived kinds each step must fire (empty = nothing fires anywhere).
 */
export const SERIES_DIR = path.resolve(__dirname, '..', '..', 'src', 'testing', 'fixtures', 'series');

export interface SeriesStep {
  at: number;
  set?: Record<string, unknown>;
  unset?: string[];
}

export interface FrameSeries {
  name: string;
  description: string;
  frames: TelemetryFrame[];
  expect: Array<{ step: number; kind: string }>;
}

export function seriesNames(): string[] {
  return readdirSync(SERIES_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -'.json'.length))
    .sort();
}

export function loadSeries(name: string): FrameSeries {
  const raw = JSON.parse(readFileSync(path.join(SERIES_DIR, `${name}.json`), 'utf8')) as {
    description: string;
    base: TelemetryFrame;
    steps: SeriesStep[];
    expect: Array<{ step: number; kind: string }>;
  };
  const baseSequence = BigInt(raw.base.header?.sequence ?? '1');
  const baseTime = BigInt(raw.base.header?.gameTimeUnixMs ?? '0');
  let current: TelemetryFrame = structuredClone(raw.base);
  const frames = raw.steps.map((step, i) => {
    const next = structuredClone(current);
    for (const p of step.unset ?? []) unsetPath(next, p);
    for (const [p, value] of Object.entries(step.set ?? {})) setPath(next, p, structuredClone(value));
    next.header = { sequence: String(baseSequence + BigInt(i)), gameTimeUnixMs: String(baseTime + BigInt(step.at)) };
    current = next;
    return structuredClone(next);
  });
  return { name, description: raw.description, frames, expect: raw.expect };
}

function setPath(target: Record<string, unknown>, dotPath: string, value: unknown): void {
  const keys = dotPath.split('.');
  let node = target;
  for (const key of keys.slice(0, -1)) {
    if (typeof node[key] !== 'object' || node[key] === null) node[key] = {};
    node = node[key] as Record<string, unknown>;
  }
  node[keys[keys.length - 1]!] = value;
}

function unsetPath(target: Record<string, unknown>, dotPath: string): void {
  const keys = dotPath.split('.');
  let node: unknown = target;
  for (const key of keys.slice(0, -1)) {
    if (typeof node !== 'object' || node === null) return;
    node = (node as Record<string, unknown>)[key];
  }
  if (typeof node === 'object' && node !== null) delete (node as Record<string, unknown>)[keys[keys.length - 1]!];
}
