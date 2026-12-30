import type { TelemetryFrame } from '../telemetry/frame-types';

/** Small, defensive readers for the decoded frame (lowerCamelCase, `defaults: false`, sprint-3 P-5). */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function vehicleState(frame: TelemetryFrame): Record<string, unknown> | undefined {
  return asRecord(asRecord(frame.vehicle)?.state);
}

/** `header.gameTimeUnixMs` as a number of ms, or undefined when it is missing or not an integer string. */
export function gameTimeMs(frame: TelemetryFrame): number | undefined {
  const value = frame.header?.gameTimeUnixMs;
  if (typeof value !== 'string' || !/^-?[0-9]+$/.test(value)) return undefined;
  const ms = Number(value);
  return Number.isSafeInteger(ms) ? ms : undefined;
}

/** A `LocationName` as `{ id, name }`, or undefined when it has neither. */
export function locationName(value: unknown): { id?: string; name?: string } | undefined {
  const record = asRecord(value);
  const id = text(record?.id);
  const name = text(record?.displayName);
  if (!id && !name) return undefined;
  return { ...(id ? { id } : {}), ...(name ? { name } : {}) };
}
