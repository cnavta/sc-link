/**
 * Gateway connection state machine (technical-architecture 5.3, sprint-5-f6d469 P-3, P-5, P-6) as a pure
 * transition table, like src/telemetry/telemetry-state.ts. The relay executes the returned decision (open a
 * socket, close it, wait, stop for good); this module has no I/O and no timers.
 *
 *   connecting           socket opening, or open and waiting for connection.ready
 *   ready                connection.ready received (with event:inject in inject mode); frames may be sent
 *   waiting_for_gateway  refused, closed, ready timeout or dead socket: shared backoff 1 s -> 30 s
 *   auth_failed          upgrade answered 401: fixed 60 s, same token
 *   fatal                inject mode without event:inject: retrying can't fix it, exit code 1 (P-3)
 *   stopped              stop() was called
 */
export const GATEWAY_STATES = ['connecting', 'ready', 'waiting_for_gateway', 'auth_failed', 'fatal', 'stopped'] as const;
export type GatewayState = (typeof GATEWAY_STATES)[number];

/** Fixed waits and timeouts (technical-architecture 5.3 and the sprint-5 decisions). */
export const AUTH_FAILED_RETRY_MS = 60_000;
export const READY_TIMEOUT_MS = 10_000; // P-5
export const HEARTBEAT_INTERVAL_MS = 30_000;
export const PING_INTERVAL_MS = 15_000; // P-6
export const FATAL_EXIT_CODE = 1;

export type GatewayInput =
  /** The upgrade was answered with HTTP 401. */
  | { kind: 'unauthorized' }
  /** The socket failed before it opened (refused, DNS, TLS, any other HTTP status). */
  | { kind: 'open_failed'; detail?: string }
  /** connection.ready arrived and the mode's permission requirement is met. */
  | { kind: 'ready_ok' }
  /** connection.ready arrived without event:inject in inject mode. */
  | { kind: 'ready_missing_permission' }
  /** No connection.ready within READY_TIMEOUT_MS of the socket opening (P-5). */
  | { kind: 'ready_timeout' }
  /** The socket closed after it opened. */
  | { kind: 'closed'; code?: number }
  /** No pong before the next ping (P-6). */
  | { kind: 'dead_socket' }
  /** The wait after a failure is over. */
  | { kind: 'retry' }
  | { kind: 'stop' };

export type Wait = { kind: 'backoff' } | { kind: 'fixed'; ms: number } | { kind: 'none' };

export interface Decision {
  state: GatewayState;
  /** Open a new socket now. */
  open?: boolean;
  /** Close (terminate) the current socket. */
  close?: boolean;
  /** Wait this long, then feed `retry`. */
  wait?: Wait;
  /** Reset the backoff sequence (a connection succeeded). */
  resetBackoff?: boolean;
  /** Stop for good and report this process exit code. */
  exitCode?: number;
  /** For logs: why the state changed. */
  reason?: string;
}

/** States in which a socket exists. */
export function hasSocket(state: GatewayState): boolean {
  return state === 'connecting' || state === 'ready';
}

const backoff = (reason: string): Decision => ({
  state: 'waiting_for_gateway',
  close: true,
  wait: { kind: 'backoff' },
  reason,
});

export function transition(state: GatewayState, input: GatewayInput): Decision {
  if (state === 'stopped' || state === 'fatal') return { state };
  if (input.kind === 'stop') return { state: 'stopped', close: hasSocket(state), reason: 'stopped' };

  switch (input.kind) {
    case 'retry':
      return hasSocket(state) ? { state } : { state: 'connecting', open: true, reason: 'retrying' };
    case 'unauthorized':
      return state === 'connecting'
        ? { state: 'auth_failed', close: true, wait: { kind: 'fixed', ms: AUTH_FAILED_RETRY_MS }, reason: 'token rejected (HTTP 401)' }
        : { state };
    case 'open_failed':
      return state === 'connecting' ? backoff(input.detail ? `connection failed: ${input.detail}` : 'connection failed') : { state };
    case 'ready_ok':
      return state === 'connecting' ? { state: 'ready', resetBackoff: true, reason: 'connection.ready received' } : { state };
    case 'ready_missing_permission':
      return state === 'connecting'
        ? { state: 'fatal', close: true, exitCode: FATAL_EXIT_CODE, reason: 'token lacks the event:inject permission' }
        : { state };
    case 'ready_timeout':
      return state === 'connecting' ? backoff('no connection.ready within the ready timeout') : { state };
    case 'closed':
      return hasSocket(state) ? backoff(input.code !== undefined ? `socket closed (code ${input.code})` : 'socket closed') : { state };
    case 'dead_socket':
      return state === 'ready' ? backoff('no pong: dead socket') : { state };
  }
}
