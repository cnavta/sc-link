import {
  AUTH_FAILED_RETRY_MS,
  FATAL_EXIT_CODE,
  GATEWAY_STATES,
  transition,
  type GatewayInput,
  type GatewayState,
} from './gateway-state';

const INPUTS: GatewayInput[] = [
  { kind: 'unauthorized' },
  { kind: 'open_failed', detail: 'ECONNREFUSED' },
  { kind: 'open_failed' },
  { kind: 'ready_ok' },
  { kind: 'ready_missing_permission' },
  { kind: 'ready_timeout' },
  { kind: 'closed', code: 1006 },
  { kind: 'closed' },
  { kind: 'dead_socket' },
  { kind: 'retry' },
  { kind: 'stop' },
];

const WAITING: GatewayState[] = ['waiting_for_gateway', 'auth_failed'];

describe('gateway state table (technical-architecture 5.3)', () => {
  it('connecting + 401 -> auth_failed, retry every 60 s with no backoff', () => {
    expect(transition('connecting', { kind: 'unauthorized' })).toEqual({
      state: 'auth_failed',
      close: true,
      wait: { kind: 'fixed', ms: AUTH_FAILED_RETRY_MS },
      reason: 'token rejected (HTTP 401)',
    });
    expect(AUTH_FAILED_RETRY_MS).toBe(60_000);
  });

  it.each([
    [{ kind: 'open_failed', detail: 'ECONNREFUSED' }, 'connection failed: ECONNREFUSED'],
    [{ kind: 'open_failed' }, 'connection failed'],
    [{ kind: 'ready_timeout' }, 'no connection.ready within the ready timeout'],
    [{ kind: 'closed', code: 1006 }, 'socket closed (code 1006)'],
  ] as [GatewayInput, string][])('connecting + %o -> waiting_for_gateway with backoff', (input, reason) => {
    expect(transition('connecting', input)).toEqual({ state: 'waiting_for_gateway', close: true, wait: { kind: 'backoff' }, reason });
  });

  it('connecting + ready_ok -> ready and resets backoff', () => {
    expect(transition('connecting', { kind: 'ready_ok' })).toEqual({
      state: 'ready',
      resetBackoff: true,
      reason: 'connection.ready received',
    });
  });

  it('connecting + missing permission -> fatal with exit code 1 and no wait (P-3)', () => {
    const d = transition('connecting', { kind: 'ready_missing_permission' });
    expect(d).toEqual({ state: 'fatal', close: true, exitCode: FATAL_EXIT_CODE, reason: 'token lacks the event:inject permission' });
    expect(d.wait).toBeUndefined();
    expect(FATAL_EXIT_CODE).toBe(1);
  });

  it.each([
    [{ kind: 'closed', code: 1001 }, 'socket closed (code 1001)'],
    [{ kind: 'closed' }, 'socket closed'],
    [{ kind: 'dead_socket' }, 'no pong: dead socket'],
  ] as [GatewayInput, string][])('ready + %o -> waiting_for_gateway with backoff', (input, reason) => {
    expect(transition('ready', input)).toEqual({ state: 'waiting_for_gateway', close: true, wait: { kind: 'backoff' }, reason });
  });

  it.each(WAITING)('%s + retry -> connecting, open a socket', (from) => {
    expect(transition(from, { kind: 'retry' })).toEqual({ state: 'connecting', open: true, reason: 'retrying' });
  });

  it.each(['connecting', 'ready'] as GatewayState[])('%s + stop -> stopped and closes the socket', (from) => {
    expect(transition(from, { kind: 'stop' })).toEqual({ state: 'stopped', close: true, reason: 'stopped' });
  });

  it.each(WAITING)('%s + stop -> stopped with nothing to close', (from) => {
    expect(transition(from, { kind: 'stop' })).toEqual({ state: 'stopped', close: false, reason: 'stopped' });
  });

  it.each(['stopped', 'fatal'] as GatewayState[])('%s is terminal for every input', (from) => {
    for (const input of INPUTS) expect(transition(from, input)).toEqual({ state: from });
  });

  // Every state x input pair: anything not covered above is a no-op that keeps the state.
  const covered = new Set<string>([
    'connecting:unauthorized', 'connecting:open_failed', 'connecting:ready_ok', 'connecting:ready_missing_permission',
    'connecting:ready_timeout', 'connecting:closed', 'connecting:stop', 'ready:closed', 'ready:dead_socket', 'ready:stop',
    'waiting_for_gateway:retry', 'waiting_for_gateway:stop', 'auth_failed:retry', 'auth_failed:stop',
  ]);
  const rest = GATEWAY_STATES.filter((s) => s !== 'stopped' && s !== 'fatal').flatMap((s) =>
    INPUTS.filter((i) => !covered.has(`${s}:${i.kind}`)).map((i) => [s, i] as [GatewayState, GatewayInput]),
  );
  it.each(rest)('%s + %o is a no-op', (from, input) => {
    expect(transition(from, input)).toEqual({ state: from });
  });
});
