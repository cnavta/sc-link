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
