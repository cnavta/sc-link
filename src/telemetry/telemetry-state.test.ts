import { status } from '@grpc/grpc-js';
import { AUTH_FAILED_RETRY_MS, THROTTLED_RETRY_MS, TELEMETRY_STATES, transition, type TelemetryState } from './telemetry-state';

const OPEN: TelemetryState[] = ['connecting', 'streaming'];
const WAITING: TelemetryState[] = ['waiting_for_game', 'auth_failed', 'throttled', 'stalled'];

describe('telemetry state table (technical-architecture 5.1)', () => {
  it('connecting + first frame -> streaming, new session, backoff reset, silence timer armed', () => {
    expect(transition('connecting', { kind: 'frame' })).toMatchObject({
      state: 'streaming',
      newSession: true,
      resetBackoff: true,
      rearmSilence: true,
    });
  });

  it('streaming + frame stays streaming and re-arms the silence timer, with no new session', () => {
    const d = transition('streaming', { kind: 'frame' });
    expect(d).toEqual({ state: 'streaming', rearmSilence: true });
  });

  it.each(OPEN)('%s + UNAVAILABLE -> waiting_for_game with backoff', (from) => {
    expect(transition(from, { kind: 'status', code: status.UNAVAILABLE })).toMatchObject({
      state: 'waiting_for_game',
      close: true,
      wait: { kind: 'backoff' },
      code: status.UNAVAILABLE,
    });
  });

  it.each(OPEN)('%s + UNAUTHENTICATED (on connect or mid-stream) -> auth_failed, 30 s fixed', (from) => {
    expect(transition(from, { kind: 'status', code: status.UNAUTHENTICATED })).toMatchObject({
      state: 'auth_failed',
      close: true,
      wait: { kind: 'fixed', ms: 30000 },
    });
  });

  it.each(OPEN)('%s + RESOURCE_EXHAUSTED -> throttled, at least 2 s', (from) => {
    const d = transition(from, { kind: 'status', code: status.RESOURCE_EXHAUSTED });
    expect(d.state).toBe('throttled');
    expect(d.wait).toEqual({ kind: 'fixed', ms: THROTTLED_RETRY_MS });
    expect(THROTTLED_RETRY_MS).toBeGreaterThanOrEqual(2000);
  });

  it('auth_failed never retries in under 30 s', () => {
    expect(AUTH_FAILED_RETRY_MS).toBeGreaterThanOrEqual(30000);
  });

  it.each([
    ['OK (clean end of stream)', status.OK],
    ['INTERNAL', status.INTERNAL],
    ['UNKNOWN', status.UNKNOWN],
    ['DEADLINE_EXCEEDED', status.DEADLINE_EXCEEDED],
    ['an unknown numeric code', 99],
  ])('%s behaves like UNAVAILABLE and reports the code', (_label, code) => {
    const d = transition('streaming', { kind: 'status', code });
    expect(d).toMatchObject({ state: 'waiting_for_game', close: true, wait: { kind: 'backoff' }, code });
  });

  it('names an unknown code in the reason', () => {
    expect(transition('streaming', { kind: 'status', code: 99 }).reason).toContain('UNKNOWN_99');
    expect(transition('streaming', { kind: 'status', code: status.INTERNAL }).reason).toContain('INTERNAL');
  });

  it('streaming + silence -> stalled, reconnect at once', () => {
    expect(transition('streaming', { kind: 'silence' })).toMatchObject({ state: 'stalled', close: true, wait: { kind: 'none' } });
  });

  it('connecting + silence (first-frame timeout, P-3) -> stalled with backoff', () => {
    expect(transition('connecting', { kind: 'silence' })).toMatchObject({ state: 'stalled', close: true, wait: { kind: 'backoff' } });
  });

  it.each(WAITING)('%s + retry -> connecting and opens a call', (from) => {
    expect(transition(from, { kind: 'retry' })).toMatchObject({ state: 'connecting', open: true });
  });

  it.each(WAITING)('%s ignores late frames, statuses and silence from a closed call', (from) => {
    expect(transition(from, { kind: 'frame' })).toEqual({ state: from });
    expect(transition(from, { kind: 'status', code: status.UNAVAILABLE })).toEqual({ state: from });
    expect(transition(from, { kind: 'silence' })).toEqual({ state: from });
  });

  it.each(OPEN)('%s ignores retry (a call is already open)', (from) => {
    expect(transition(from, { kind: 'retry' })).toEqual({ state: from });
  });

  it.each(TELEMETRY_STATES.filter((s) => s !== 'stopped'))('%s + stop -> stopped, closing a call only if one is open', (from) => {
    expect(transition(from, { kind: 'stop' })).toMatchObject({ state: 'stopped', close: OPEN.includes(from) });
  });

  it('stopped is terminal', () => {
    for (const input of [{ kind: 'frame' }, { kind: 'retry' }, { kind: 'silence' }, { kind: 'stop' }, { kind: 'status', code: 14 }] as const) {
      expect(transition('stopped', input)).toEqual({ state: 'stopped' });
    }
  });

  it('only connecting -> streaming resets backoff', () => {
    for (const from of TELEMETRY_STATES) {
      for (const input of [{ kind: 'frame' }, { kind: 'retry' }, { kind: 'silence' }, { kind: 'status', code: 14 }] as const) {
        const d = transition(from, input);
        expect(Boolean(d.resetBackoff)).toBe(from === 'connecting' && input.kind === 'frame');
      }
    }
  });
});
