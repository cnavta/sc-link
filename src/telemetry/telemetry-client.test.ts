import { status } from '@grpc/grpc-js';
import { loadFixture, withSequence } from '../testing/fixtures';
import type { TelemetryFrame } from './frame-types';
import { TelemetryClient, type StateChange, type StreamCallbacks } from './telemetry-client';

/** A fake transport: each open() records a call the test drives by hand. */
class FakeTransport {
  readonly calls: Array<{ cb: StreamCallbacks; closed: boolean }> = [];
  factory = (cb: StreamCallbacks) => {
    const call = { cb, closed: false };
    this.calls.push(call);
    return {
      close: () => {
        call.closed = true;
        // A real cancel reports CANCELLED; the client must ignore it.
        cb.onStatus(status.CANCELLED);
      },
    };
  };
  get last() {
    return this.calls[this.calls.length - 1]!;
  }
  get open() {
    return this.calls.filter((c) => !c.closed).length;
  }
}

const STALL = 5000;
let seq = 0;
const frame = (name = 'in-menu'): TelemetryFrame => withSequence(loadFixture(name), ++seq);

function setup(random = 0.5) {
  const t = new FakeTransport();
  let n = 0;
  const client = new TelemetryClient({
    streamFactory: t.factory,
    stallMs: STALL,
    backoff: { random: () => random },
    newSessionId: () => `session-${++n}`,
  });
  const states: StateChange[] = [];
  const frames: string[] = [];
  const resends: number[] = [];
  client.on('state', (s) => states.push(s));
  client.on('frame', (f) => frames.push(`${f.linkSessionId}:${f.sequence}`));
  client.on('resend', (r) => resends.push(r.droppedEvents));
  return { t, client, states, frames, resends, to: () => states.map((s) => s.to) };
}

describe('TelemetryClient (fake transport, fake timers)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    seq = 0;
  });
  afterEach(() => jest.useRealTimers());

  it('start -> connecting; first frame -> streaming with a new linkSessionId', () => {
    const { t, client, states, frames } = setup();
    client.start();
    expect(states[0]).toMatchObject({ from: null, to: 'connecting' });
    t.last.cb.onFrame(frame());
    t.last.cb.onFrame(frame());
    expect(client.state).toBe('streaming');
    expect(client.linkSessionId).toBe('session-1');
    expect(frames).toEqual(['session-1:1', 'session-1:2']);
    expect(states.map((s) => s.to)).toEqual(['connecting', 'streaming']);
  });

  it('UNAVAILABLE -> waiting_for_game, backoff 1, 2, 4 ... 30 s, one state event per change', () => {
    const { t, client, states } = setup();
    client.start();
    const waits: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      t.last.cb.onStatus(status.UNAVAILABLE);
      waits.push(client.state === 'waiting_for_game' ? (states[states.length - 1]!.waitMs ?? -1) : -1);
      jest.advanceTimersByTime(waits[i]! - 1);
      expect(t.calls).toHaveLength(i + 1); // not yet
      jest.advanceTimersByTime(1);
      expect(t.calls).toHaveLength(i + 2);
    }
    expect(waits).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    expect(t.open).toBe(1);
  });

  it('a successful stream resets the backoff', () => {
    const { t, client, states } = setup();
    client.start();
    t.last.cb.onStatus(status.UNAVAILABLE);
    jest.advanceTimersByTime(1000);
    t.last.cb.onStatus(status.UNAVAILABLE);
    jest.advanceTimersByTime(2000);
    t.last.cb.onFrame(frame());
    t.last.cb.onStatus(status.UNAVAILABLE);
    expect(states[states.length - 1]).toMatchObject({ to: 'waiting_for_game', waitMs: 1000 });
  });

  it.each([0, 0.5, 0.999999])('auth_failed retries after exactly 30 s, never sooner (random=%s)', (r) => {
    const { t, client } = setup(r);
    client.start();
    t.last.cb.onStatus(status.UNAUTHENTICATED);
    expect(client.state).toBe('auth_failed');
    jest.advanceTimersByTime(29_999);
    expect(t.calls).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(t.calls).toHaveLength(2);
    expect(client.state).toBe('connecting');
  });

  it('mid-stream UNAUTHENTICATED (passphrase regenerated) -> auth_failed', () => {
    const { t, client, to } = setup();
    client.start();
    t.last.cb.onFrame(frame());
    t.last.cb.onStatus(status.UNAUTHENTICATED);
    expect(to()).toEqual(['connecting', 'streaming', 'auth_failed']);
    expect(t.last.closed).toBe(true);
  });

  it('throttled waits at least 2 s', () => {
    const { t, client } = setup();
    client.start();
    t.last.cb.onStatus(status.RESOURCE_EXHAUSTED);
    expect(client.state).toBe('throttled');
    jest.advanceTimersByTime(1999);
    expect(t.calls).toHaveLength(1);
    jest.advanceTimersByTime(1);
    expect(t.calls).toHaveLength(2);
  });

  it.each([status.INTERNAL, status.UNKNOWN, 99, status.OK])('status %s behaves like UNAVAILABLE and reports its code', (code) => {
    const { t, client, states } = setup();
    client.start();
    t.last.cb.onFrame(frame());
    t.last.cb.onStatus(code);
    expect(states[states.length - 1]).toMatchObject({ to: 'waiting_for_game', code, waitMs: 1000 });
    expect(states[states.length - 1]!.codeName).toBeDefined();
  });

  it('stalls after SC_TELEMETRY_STALL_MS without a frame, then reconnects at once', () => {
    const { t, client, to } = setup();
    client.start();
    t.last.cb.onFrame(frame());
    jest.advanceTimersByTime(STALL - 1);
    t.last.cb.onFrame(frame()); // re-arms
    jest.advanceTimersByTime(STALL - 1);
    expect(client.state).toBe('streaming');
    jest.advanceTimersByTime(1);
    expect(to()).toEqual(['connecting', 'streaming', 'stalled']);
    expect(t.calls[0]!.closed).toBe(true);
    jest.advanceTimersByTime(1); // setTimeout(0) runs on the next 1 ms tick
    expect(client.state).toBe('connecting');
    expect(t.calls).toHaveLength(2);
  });

  it('first-frame timeout (P-3): a call that sends nothing -> stalled, retried with backoff', () => {
    const { client, states } = setup();
    client.start();
    jest.advanceTimersByTime(STALL);
    expect(states[states.length - 1]).toMatchObject({ from: 'connecting', to: 'stalled', waitMs: 1000 });
    jest.advanceTimersByTime(1000);
    jest.advanceTimersByTime(STALL);
    expect(states[states.length - 1]).toMatchObject({ to: 'stalled', waitMs: 2000 });
  });

  it('a reconnect makes a new linkSessionId and resets the frame context', () => {
    const { t, client, frames } = setup();
    client.start();
    t.last.cb.onFrame(withSequence(loadFixture('in-menu'), 50));
    t.last.cb.onStatus(status.UNAVAILABLE);
    jest.advanceTimersByTime(1000);
    t.last.cb.onFrame(withSequence(loadFixture('in-menu'), 1)); // game restarted: sequence from 1 is not a resend
    expect(frames).toEqual(['session-1:50', 'session-2:1']);
  });

  it('drops resent frames and reports their event count', () => {
    const { t, client, frames, resends } = setup();
    client.start();
    t.last.cb.onFrame(withSequence(loadFixture('event-two'), 7));
    t.last.cb.onFrame(withSequence(loadFixture('event-two'), 7));
    expect(frames).toEqual(['session-1:7']);
    expect(resends).toEqual([2]);
  });

  it('passes the contract carried over by the frame context', () => {
    const { t, client } = setup();
    const contracts: unknown[] = [];
    client.on('frame', (f) => contracts.push(f.contract?.details?.title));
    client.start();
    t.last.cb.onFrame(frame('on-foot-contract'));
    t.last.cb.onFrame(frame('on-foot-contract-no-details'));
    expect(contracts).toEqual(['Fixture Delivery', 'Fixture Delivery']);
  });

  it('ignores late callbacks from a closed call', () => {
    const { t, client, frames, to } = setup();
    client.start();
    const first = t.last;
    first.cb.onStatus(status.UNAVAILABLE);
    first.cb.onFrame(frame());
    first.cb.onStatus(status.UNAUTHENTICATED);
    expect(to()).toEqual(['connecting', 'waiting_for_game']);
    expect(frames).toEqual([]);
  });

  it.each(['connecting', 'streaming', 'waiting_for_game', 'auth_failed', 'throttled', 'stalled'])(
    'stop() in %s closes the call, clears every timer and emits nothing afterwards',
    async (target) => {
      const { t, client, states } = setup();
      client.start();
      if (target !== 'connecting') {
        if (target === 'streaming' || target === 'stalled') t.last.cb.onFrame(frame());
        if (target === 'waiting_for_game') t.last.cb.onStatus(status.UNAVAILABLE);
        if (target === 'auth_failed') t.last.cb.onStatus(status.UNAUTHENTICATED);
        if (target === 'throttled') t.last.cb.onStatus(status.RESOURCE_EXHAUSTED);
        if (target === 'stalled') jest.advanceTimersByTime(STALL);
      }
      expect(client.state).toBe(target);
      await client.stop();
      expect(client.state).toBe('stopped');
      expect(t.open).toBe(0);
      expect(jest.getTimerCount()).toBe(0);
      const count = states.length;
      jest.advanceTimersByTime(120_000);
      t.last.cb.onFrame(frame());
      expect(states).toHaveLength(count);
      expect(t.calls.filter((c) => !c.closed)).toHaveLength(0);
    },
  );

  it('stop() before start() is harmless; start() twice throws', async () => {
    const a = setup();
    await a.client.stop();
    expect(a.t.calls).toHaveLength(0);
    const b = setup();
    b.client.start();
    expect(() => b.client.start()).toThrow();
    await b.client.stop();
  });

  it('fixedWaitScale shortens the 30 s and 2 s waits for component tests', () => {
    const t = new FakeTransport();
    const client = new TelemetryClient({ streamFactory: t.factory, stallMs: STALL, fixedWaitScale: 0.001 });
    client.start();
    t.last.cb.onStatus(status.UNAUTHENTICATED);
    jest.advanceTimersByTime(30);
    expect(t.calls).toHaveLength(2);
    void client.stop();
  });
});
