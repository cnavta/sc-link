import { exampleEnvelope, exampleEnvelopes } from '../testing/example-envelope';
import { fakeSocketFactory } from '../testing/fake-gateway-socket';
import type { GatewayMode } from '../config/schema';
import { GatewayRelay, type GatewayRelayOptions, type RelayStateChange } from './gateway-client';

const TOKEN = 'gw-token-SECRET-unit-77';
const URL = 'ws://127.0.0.1:3000/ws/v1';

function setup(overrides: Partial<GatewayRelayOptions> & { mode?: GatewayMode } = {}) {
  const fake = fakeSocketFactory();
  const relay = new GatewayRelay({
    url: URL,
    token: TOKEN,
    mode: 'inject',
    bufferSize: 500,
    maxEventsPerSec: 10,
    socketFactory: fake.factory,
    backoff: { random: () => 0.5 },
    now: () => Date.now(),
    ...overrides,
  });
  const states: RelayStateChange[] = [];
  const fatal: { exitCode: number; reason: string }[] = [];
  relay.on('state', (s) => states.push(s));
  relay.on('fatal', (f) => fatal.push(f));
  return { relay, fake, states, fatal, to: () => states.map((s) => s.to) };
}

beforeEach(() => jest.useFakeTimers({ now: new Date('2026-12-30T02:00:00Z') }));
afterEach(() => jest.useRealTimers());

describe('GatewayRelay: connect and handshake (BL-007)', () => {
  it('connects to the configured URL as is with an Authorization bearer header', () => {
    const { relay, fake } = setup();
    relay.start();
    expect(fake.sockets).toHaveLength(1);
    expect(fake.last().url).toBe(URL);
    expect(fake.last().url).not.toContain('userId');
    expect(fake.last().headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
    void relay.stop();
  });

  it('sends nothing before connection.ready, then becomes ready and sends the queue', () => {
    const { relay, fake, to } = setup();
    relay.start();
    relay.enqueue(exampleEnvelope());
    const s = fake.last();
    s.open();
    expect(s.sent).toEqual([]);
    expect(relay.state).toBe('connecting');
    s.ready();
    expect(relay.state).toBe('ready');
    expect(s.frames().map((f) => f.type)).toEqual(['event.inject.v2']);
    expect(to()).toEqual(['connecting', 'ready']);
    void relay.stop();
  });

  it('closes and backs off when connection.ready does not arrive within 10 s (P-5)', () => {
    const { relay, fake, states } = setup();
    relay.start();
    fake.last().open();
    jest.advanceTimersByTime(9_999);
    expect(relay.state).toBe('connecting');
    jest.advanceTimersByTime(1);
    expect(relay.state).toBe('waiting_for_gateway');
    expect(fake.sockets[0]?.terminated).toBe(true);
    expect(states[1]).toMatchObject({ reason: 'no connection.ready within the ready timeout', waitMs: 1_000 });
    jest.advanceTimersByTime(1_000);
    expect(fake.sockets).toHaveLength(2);
    void relay.stop();
  });

  it('inject mode without event:inject: fatal with exit code 1, once, and never reconnects (P-3)', () => {
    const { relay, fake, fatal, states } = setup();
    relay.start();
    fake.last().open();
    fake.last().ready(['chat:send']);
    expect(relay.state).toBe('fatal');
    expect(fatal).toEqual([{ exitCode: 1, reason: 'token lacks the event:inject permission' }]);
    expect(states.filter((s) => s.to === 'fatal')).toHaveLength(1);
    expect(fake.last().terminated).toBe(true);
    jest.advanceTimersByTime(10 * 60_000);
    expect(fake.sockets).toHaveLength(1);
    expect(relay.enqueue(exampleEnvelope())).toBe(false);
  });

  it('inject mode treats a connection.ready without a permissions list as missing event:inject', () => {
    const { relay, fake, fatal } = setup();
    relay.start();
    fake.last().open();
    fake.last().message({ type: 'connection.ready', payload: {} });
    expect(fatal).toHaveLength(1);
  });

  it('frame mode is ready with an empty permission list and sends plain frames', () => {
    const { relay, fake } = setup({ mode: 'frame' });
    relay.start();
    fake.last().open();
    fake.last().ready([]);
    expect(relay.state).toBe('ready');
    relay.enqueue(exampleEnvelope());
    expect(fake.last().frames()[0]).toMatchObject({ type: 'external.sc.actor.dead.v1', payload: { playerId: 'player-1' } });
    void relay.stop();
  });

  it('emits ready with the user id and permissions', () => {
    const { relay, fake } = setup();
    const ready: unknown[] = [];
    relay.on('ready', (r) => ready.push(r));
    relay.start();
    fake.last().open();
    fake.last().ready(['event:inject', 'chat:send']);
    expect(ready).toEqual([{ userId: 'owner', permissions: ['event:inject', 'chat:send'] }]);
    void relay.stop();
  });

  it('start twice throws; stop before start is harmless; stop clears every timer and terminates the socket', async () => {
    const { relay, fake } = setup();
    await new GatewayRelay({ url: URL, token: TOKEN, mode: 'inject', bufferSize: 1, maxEventsPerSec: 1 }).stop();
    relay.start();
    expect(() => relay.start()).toThrow('only be started once');
    fake.last().open();
    fake.last().ready();
    await relay.stop();
    await relay.stop();
    expect(relay.state).toBe('stopped');
    expect(fake.last().terminated).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('enqueue never throws, before start, while connecting and after stop', async () => {
    const { relay } = setup();
    expect(() => relay.enqueue(exampleEnvelope())).not.toThrow();
    relay.start();
    expect(() => exampleEnvelopes(3).forEach((e) => relay.enqueue(e))).not.toThrow();
    expect(relay.queued).toBe(4);
    await relay.stop();
    expect(relay.enqueue(exampleEnvelope())).toBe(false);
  });

  it('a socket factory that throws is treated like a refused connection', async () => {
    const relay = new GatewayRelay({
      url: URL,
      token: TOKEN,
      mode: 'inject',
      bufferSize: 10,
      maxEventsPerSec: 10,
      backoff: { random: () => 0.5 },
      socketFactory: () => {
        throw Object.assign(new TypeError('Invalid URL'), { code: 'ERR_INVALID_URL' });
      },
    });
    const states: RelayStateChange[] = [];
    relay.on('state', (s) => states.push(s));
    relay.start();
    await Promise.resolve();
    expect(states[1]).toMatchObject({ to: 'waiting_for_gateway', reason: 'connection failed: ERR_INVALID_URL' });
    await relay.stop();
  });
});

function readyRelay(overrides: Partial<GatewayRelayOptions> = {}) {
  const ctx = setup(overrides);
  ctx.relay.start();
  ctx.fake.last().open();
  ctx.fake.last().ready();
  return ctx;
}

describe('GatewayRelay: send loop (BL-008)', () => {
  it('sends in enqueue order, paced at maxEventsPerSec (capacity 1, P-4)', () => {
    const { relay, fake } = readyRelay();
    const events = exampleEnvelopes(25);
    const sent: string[] = [];
    relay.on('sent', (e) => sent.push(e.id));
    events.forEach((e) => relay.enqueue(e));
    expect(sent).toHaveLength(1);
    jest.advanceTimersByTime(1_000);
    expect(sent).toHaveLength(11);
    jest.advanceTimersByTime(1_400);
    expect(sent).toEqual(events.map((e) => e.correlationId));
    expect(fake.last().frames().map((f) => f.metadata?.id)).toEqual(sent);
    void relay.stop();
  });

  it('holds events while disconnected and sends them in order on the next connection, each once', () => {
    const { relay, fake } = readyRelay({ maxEventsPerSec: 1_000 });
    const events = exampleEnvelopes(6);
    relay.enqueue(events[0]!);
    fake.last().drop();
    expect(relay.state).toBe('waiting_for_gateway');
    events.slice(1).forEach((e) => relay.enqueue(e));
    expect(relay.queued).toBe(5);
    jest.advanceTimersByTime(1_000);
    const second = fake.last();
    expect(fake.sockets).toHaveLength(2);
    second.open();
    expect(second.sent).toEqual([]);
    second.ready();
    jest.advanceTimersByTime(100);
    expect(fake.sockets[0]!.frames().map((f) => f.metadata?.id)).toEqual([events[0]!.correlationId]);
    expect(second.frames().map((f) => f.metadata?.id)).toEqual(events.slice(1).map((e) => e.correlationId));
    void relay.stop();
  });

  it('drops the oldest event when the FIFO is full and reports it', () => {
    const { relay, fake } = setup({ bufferSize: 3 });
    const dropped: string[] = [];
    relay.on('dropped', (e) => dropped.push(e.id));
    const events = exampleEnvelopes(5);
    relay.start();
    events.forEach((e) => relay.enqueue(e));
    expect(dropped).toEqual([events[0]!.correlationId, events[1]!.correlationId]);
    fake.last().open();
    fake.last().ready();
    jest.advanceTimersByTime(1_000);
    expect(fake.last().frames().map((f) => f.metadata?.id)).toEqual(events.slice(2).map((e) => e.correlationId));
    void relay.stop();
  });

  it('reports a send callback error as sendFailed (lost, at most once) and not as sent', () => {
    const { relay, fake } = readyRelay();
    const sent: string[] = [];
    const failed: string[] = [];
    relay.on('sent', (e) => sent.push(e.id));
    relay.on('sendFailed', (e) => failed.push(`${e.id}:${e.error}`));
    fake.last().sendError = Object.assign(new Error('write after end'), { code: 'EPIPE' });
    const event = exampleEnvelope();
    relay.enqueue(event);
    expect(sent).toEqual([]);
    expect(failed).toEqual([`${event.correlationId}:EPIPE`]);
    void relay.stop();
  });

  it('keeps an event queued when the socket is no longer open at send time', () => {
    const { relay, fake } = readyRelay();
    fake.last().readyState = 3; // closing, close event not yet delivered
    relay.enqueue(exampleEnvelope());
    expect(fake.last().sent).toEqual([]);
    expect(relay.queued).toBe(1);
    void relay.stop();
  });
});

describe('GatewayRelay: heartbeat and dead socket (BL-009)', () => {
  it('sends {type: heartbeat} every 30 s while ready', () => {
    const { relay, fake } = readyRelay();
    const s = fake.last();
    const heartbeats = () => s.frames().filter((f) => f.type === 'heartbeat').length;
    const step = (ms: number) => {
      // Answer every ping so the socket stays alive; advance in 1 s steps.
      for (let t = 0; t < ms; t += 1_000) {
        jest.advanceTimersByTime(Math.min(1_000, ms - t));
        s.pong();
      }
    };
    step(29_000);
    jest.advanceTimersByTime(999);
    expect(heartbeats()).toBe(0);
    jest.advanceTimersByTime(1);
    expect(heartbeats()).toBe(1);
    step(60_000);
    expect(heartbeats()).toBe(3);
    expect(relay.state).toBe('ready');
    expect(fake.last().sent.every((s) => s === '{"type":"heartbeat"}')).toBe(true);
    void relay.stop();
  });

  it('pings every 15 s and keeps the socket while pongs arrive', () => {
    const { relay, fake } = readyRelay();
    const s = fake.last();
    for (let i = 0; i < 4; i += 1) {
      jest.advanceTimersByTime(15_000);
      s.pong();
    }
    expect(s.pings).toBe(4);
    expect(relay.state).toBe('ready');
    void relay.stop();
  });

  it('terminates a socket with no pong by the next ping and reconnects (P-6)', () => {
    const { relay, fake, states } = readyRelay();
    jest.advanceTimersByTime(15_000);
    expect(fake.last().pings).toBe(1);
    jest.advanceTimersByTime(15_000);
    expect(relay.state).toBe('waiting_for_gateway');
    expect(states[states.length - 1]).toMatchObject({ reason: 'no pong: dead socket', waitMs: 1_000 });
    expect(fake.sockets[0]!.terminated).toBe(true);
    jest.advanceTimersByTime(1_000);
    expect(fake.sockets).toHaveLength(2);
    void relay.stop();
  });

  it('sends no heartbeat or ping before ready', () => {
    const { relay, fake } = setup({ timings: { readyTimeoutMs: 120_000 } });
    relay.start();
    fake.last().open();
    jest.advanceTimersByTime(60_000);
    expect(fake.last().sent).toEqual([]);
    expect(fake.last().pings).toBe(0);
    void relay.stop();
  });
});

describe('GatewayRelay: inbound frames (BL-010)', () => {
  it('matches chat.error to a sent event by metadata.id and does not resend it', () => {
    const { relay, fake } = readyRelay();
    const errors: unknown[] = [];
    relay.on('gatewayError', (e) => errors.push(e));
    const event = exampleEnvelope();
    relay.enqueue(event);
    fake.last().message({ type: 'chat.error', payload: { message: 'Invalid frame' }, metadata: { id: event.correlationId } });
    jest.advanceTimersByTime(5_000);
    expect(errors).toEqual([
      { id: event.correlationId, type: 'external.sc.actor.dead.v1', message: 'Invalid frame', matched: true },
    ]);
    expect(fake.last().frames().filter((f) => f.metadata?.id === event.correlationId)).toHaveLength(1);
    expect(relay.state).toBe('ready');
    void relay.stop();
  });

  it('reports chat.error without an id, or with an unknown id, as unmatched (P-7)', () => {
    const { relay, fake } = readyRelay();
    const errors: unknown[] = [];
    relay.on('gatewayError', (e) => errors.push(e));
    fake.last().message({ type: 'chat.error', payload: { message: 'x' }, metadata: {} });
    fake.last().message({ type: 'chat.error', payload: {}, metadata: { id: 'not-ours' } });
    expect(errors).toEqual([
      { message: 'x', matched: false },
      { id: 'not-ours', message: 'unknown gateway error', matched: false },
    ]);
    void relay.stop();
  });

  it('reports other frames and unparsable data as inbound and stays ready', () => {
    const { relay, fake } = readyRelay();
    const inbound: unknown[] = [];
    relay.on('inbound', (e) => inbound.push(e));
    fake.last().message({ type: 'chat.message', payload: { text: 'reply' } });
    fake.last().message({ type: 'connection.ready', payload: { permissions: [] } });
    fake.last().message({ no: 'type' });
    fake.last().message('not json');
    fake.last().message('42');
    expect(inbound).toEqual([
      { type: 'chat.message', parsed: true },
      { type: 'connection.ready', parsed: true },
      { parsed: true },
      { parsed: false },
      { parsed: false },
    ]);
    expect(relay.state).toBe('ready');
    void relay.stop();
  });

  it('remembers at most 1 000 sent ids for matching', () => {
    const { relay, fake } = readyRelay({ maxEventsPerSec: 1_000_000, bufferSize: 2_000 });
    const errors: { matched: boolean }[] = [];
    relay.on('gatewayError', (e) => errors.push(e));
    const events = exampleEnvelopes(1_001);
    events.forEach((e) => relay.enqueue(e));
    jest.advanceTimersByTime(2_000);
    expect(fake.last().frames()).toHaveLength(1_001);
    fake.last().message({ type: 'chat.error', payload: { message: 'x' }, metadata: { id: events[0]!.correlationId } });
    fake.last().message({ type: 'chat.error', payload: { message: 'x' }, metadata: { id: events[1_000]!.correlationId } });
    expect(errors.map((e) => e.matched)).toEqual([false, true]);
    void relay.stop();
  });
});

describe('GatewayRelay: reconnect and 401 policy (BL-011)', () => {
  it('retries a 401 every 60 s without backoff, then recovers', () => {
    const { relay, fake, states } = setup();
    relay.start();
    for (let i = 0; i < 3; i += 1) {
      fake.last().rejectUpgrade(401);
      expect(relay.state).toBe('auth_failed');
      jest.advanceTimersByTime(59_999);
      expect(fake.sockets).toHaveLength(i + 1);
      jest.advanceTimersByTime(1);
      expect(fake.sockets).toHaveLength(i + 2);
    }
    expect(states.filter((s) => s.to === 'auth_failed').map((s) => s.waitMs)).toEqual([60_000, 60_000, 60_000]);
    fake.last().open();
    fake.last().ready();
    expect(relay.state).toBe('ready');
    void relay.stop();
  });

  it('backs off 1 s, 2 s, 4 s ... capped at 30 s on refused connections and other HTTP statuses', () => {
    const { relay, fake, states } = setup();
    relay.start();
    for (let i = 0; i < 8; i += 1) {
      if (i === 3) fake.last().rejectUpgrade(503);
      else fake.last().fail();
      jest.advanceTimersByTime(states[states.length - 1]!.waitMs!);
    }
    const waits = states.filter((s) => s.to === 'waiting_for_gateway').map((s) => s.waitMs);
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000]);
    const reasons = states.filter((s) => s.to === 'waiting_for_gateway').map((s) => s.reason);
    expect(reasons[3]).toBe('connection failed: HTTP 503');
    expect(reasons[0]).toBe('connection failed: ECONNREFUSED');
    void relay.stop();
  });

  it('applies the +/-20% jitter of the shared backoff', () => {
    const { relay, fake, states } = setup({ backoff: { random: () => 1 } });
    relay.start();
    fake.last().fail();
    expect(states[1]?.waitMs).toBe(1_200);
    void relay.stop();
  });

  it('resets the backoff after a successful ready', () => {
    const { relay, fake, states } = setup();
    relay.start();
    fake.last().fail();
    jest.advanceTimersByTime(1_000);
    fake.last().fail();
    jest.advanceTimersByTime(2_000);
    fake.last().open();
    fake.last().ready();
    fake.last().drop(1001);
    expect(states[states.length - 1]).toMatchObject({ to: 'waiting_for_gateway', waitMs: 1_000, reason: 'socket closed (code 1001)' });
    void relay.stop();
  });

  it('a socket that closes before open is a failed connection', () => {
    const { relay, fake, states } = setup();
    relay.start();
    fake.last().drop(1006);
    expect(states[1]).toMatchObject({ to: 'waiting_for_gateway', reason: 'connection failed: closed before open (code 1006)' });
    void relay.stop();
  });

  it('ignores late events from a socket it already closed', () => {
    const { relay, fake, states } = readyRelay();
    const first = fake.last();
    first.drop();
    jest.advanceTimersByTime(1_000);
    const n = states.length;
    first.emit('close', 1006);
    first.message({ type: 'chat.error', payload: { message: 'late' } });
    first.pong();
    expect(states).toHaveLength(n);
    void relay.stop();
  });
});

describe('GatewayRelay: shutdown flush (sprint-6-53fdd0 BL-002)', () => {
  it('resolves at once with nothing queued', async () => {
    const { relay } = readyRelay();
    await expect(relay.flush(2_000)).resolves.toEqual({ sent: 0, left: 0 });
    void relay.stop();
  });

  it('drains the queue in order at the paced rate while ready, then resolves', async () => {
    const { relay, fake } = readyRelay({ maxEventsPerSec: 10 });
    fake.last().readyState = 3; // hold events back so they queue up
    const events = exampleEnvelopes(5);
    events.forEach((e) => relay.enqueue(e));
    expect(relay.queued).toBe(5);
    fake.last().readyState = 1;
    let result: { sent: number; left: number } | undefined;
    void relay.flush(2_000).then((r) => (result = r));
    await Promise.resolve();
    expect(result).toBeUndefined();
    // The held-back attempt used the first token, so five events leave at 100 ms intervals.
    jest.advanceTimersByTime(400);
    await Promise.resolve();
    expect(result).toBeUndefined();
    jest.advanceTimersByTime(100);
    await Promise.resolve();
    expect(result).toEqual({ sent: 5, left: 0 });
    expect(fake.last().frames().map((f) => f.metadata?.id)).toEqual(events.map((e) => e.correlationId));
    void relay.stop();
  });

  it('waits for the send callback of a handed frame before resolving', async () => {
    const { relay, fake } = readyRelay();
    const socket = fake.last();
    let callback: ((err?: Error) => void) | undefined;
    socket.send = (data: string, cb: (err?: Error) => void) => {
      socket.sent.push(data);
      callback = cb;
    };
    relay.enqueue(exampleEnvelope());
    let result: { sent: number; left: number } | undefined;
    void relay.flush(2_000).then((r) => (result = r));
    await Promise.resolve();
    expect(result).toBeUndefined();
    callback!();
    await Promise.resolve();
    expect(result).toEqual({ sent: 1, left: 0 });
    void relay.stop();
  });

  it('does not wait for a reconnect: not ready resolves at once with the queue left', async () => {
    const { relay, fake } = setup();
    relay.start();
    exampleEnvelopes(3).forEach((e) => relay.enqueue(e));
    await expect(relay.flush(2_000)).resolves.toEqual({ sent: 0, left: 3 });
    expect(fake.sockets).toHaveLength(1);
    void relay.stop();
  });

  it('resolves when the socket drops during the flush', async () => {
    const { relay, fake } = readyRelay({ maxEventsPerSec: 1 });
    exampleEnvelopes(3).forEach((e) => relay.enqueue(e));
    let result: { sent: number; left: number } | undefined;
    void relay.flush(2_000).then((r) => (result = r));
    fake.last().drop();
    await Promise.resolve();
    expect(result).toEqual({ sent: 0, left: 2 });
    void relay.stop();
  });

  it('never takes longer than timeoutMs', async () => {
    const { relay } = readyRelay({ maxEventsPerSec: 1 });
    exampleEnvelopes(10).forEach((e) => relay.enqueue(e));
    let result: { sent: number; left: number } | undefined;
    void relay.flush(2_000).then((r) => (result = r));
    jest.advanceTimersByTime(1_999);
    await Promise.resolve();
    expect(result).toBeUndefined();
    jest.advanceTimersByTime(1);
    await Promise.resolve();
    expect(result).toBeDefined();
    expect(result!.left).toBeGreaterThan(0);
    expect(result!.left + result!.sent).toBe(9); // the first event left on enqueue, before the flush
    void relay.stop();
  });
});
