import { status as GrpcStatus } from '@grpc/grpc-js';

/**
 * Telemetry connection state machine (technical-architecture 5.1, sprint-3-88b7f0 P-1 and P-3) as a pure
 * transition table. The client executes the returned decision (open a call, wait, re-arm the stall timer);
 * this module has no I/O and no timers.
 */
export const TELEMETRY_STATES = [
  'connecting',
  'waiting_for_game',
  'auth_failed',
  'throttled',
  'streaming',
  'stalled',
  'stopped',
] as const;
export type TelemetryState = (typeof TELEMETRY_STATES)[number];

/** Fixed waits (technical-architecture 5.1). */
export const AUTH_FAILED_RETRY_MS = 30_000;
export const THROTTLED_RETRY_MS = 2_000;

export type TelemetryInput =
  /** A frame arrived on the open call. */
  | { kind: 'frame' }
  /** The open call ended with this gRPC status (0 = OK, a clean end of stream). */
  | { kind: 'status'; code: number }
  /** No frame for SC_TELEMETRY_STALL_MS: in `streaming` a stall, in `connecting` the first-frame timeout (P-3). */
  | { kind: 'silence' }
  /** The wait after a failure is over. */
  | { kind: 'retry' }
  | { kind: 'stop' };

export type Wait = { kind: 'backoff' } | { kind: 'fixed'; ms: number } | { kind: 'none' };

export interface Decision {
  state: TelemetryState;
  /** Open a new call now. */
  open?: boolean;
  /** Close the open call (cancel the stream and its channel). */
  close?: boolean;
  /** Wait this long, then feed `retry`. */
  wait?: Wait;
  /** Reset the backoff sequence. */
  resetBackoff?: boolean;
  /** First frame of a connection: start a new linkSessionId (technical-architecture 5.1). */
  newSession?: boolean;
  /** A frame arrived: restart the silence timer. */
  rearmSilence?: boolean;
  /** For logs: why the state changed. */
  reason?: string;
  /** gRPC status that caused the change, if any. */
  code?: number;
}

/** States in which a call is open. */
export function hasOpenCall(state: TelemetryState): boolean {
  return state === 'connecting' || state === 'streaming';
}

export function statusName(code: number): string {
  const name = (GrpcStatus as unknown as Record<number, string>)[code];
  return typeof name === 'string' ? name : `UNKNOWN_${code}`;
}

function onStatus(code: number): Decision {
  switch (code) {
    case GrpcStatus.UNAUTHENTICATED:
      return { state: 'auth_failed', close: true, wait: { kind: 'fixed', ms: AUTH_FAILED_RETRY_MS }, code, reason: 'passphrase rejected' };
    case GrpcStatus.RESOURCE_EXHAUSTED:
      return { state: 'throttled', close: true, wait: { kind: 'fixed', ms: THROTTLED_RETRY_MS }, code, reason: 'too many failed passphrase attempts' };
    case GrpcStatus.UNAVAILABLE:
      return { state: 'waiting_for_game', close: true, wait: { kind: 'backoff' }, code, reason: 'telemetry service unavailable' };
    case GrpcStatus.OK:
      return { state: 'waiting_for_game', close: true, wait: { kind: 'backoff' }, code, reason: 'stream ended' };
    default:
      // Any other status is treated like UNAVAILABLE and reported with its code (technical-architecture 5.1).
      return { state: 'waiting_for_game', close: true, wait: { kind: 'backoff' }, code, reason: `unexpected status ${statusName(code)}` };
  }
}

export function transition(state: TelemetryState, input: TelemetryInput): Decision {
  if (state === 'stopped') return { state };
  if (input.kind === 'stop') return { state: 'stopped', close: hasOpenCall(state), reason: 'stopped' };

  switch (input.kind) {
    case 'frame':
      if (state === 'connecting') {
        return { state: 'streaming', resetBackoff: true, newSession: true, rearmSilence: true, reason: 'first frame received' };
      }
      if (state === 'streaming') return { state, rearmSilence: true };
      return { state }; // a late frame from a closed call: ignore
    case 'status':
      return hasOpenCall(state) ? onStatus(input.code) : { state };
    case 'silence':
      if (state === 'streaming') {
        // A stall: reconnect at once; backoff resumes if the next attempt also fails.
        return { state: 'stalled', close: true, wait: { kind: 'none' }, reason: 'no frame within the stall timeout' };
      }
      if (state === 'connecting') {
        return { state: 'stalled', close: true, wait: { kind: 'backoff' }, reason: 'no first frame within the stall timeout' };
      }
      return { state };
    case 'retry':
      return hasOpenCall(state) ? { state } : { state: 'connecting', open: true, reason: 'retrying' };
  }
}
