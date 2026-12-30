import { MockGateway } from '../testing/mock-gateway';
import { exampleEnvelope, exampleEnvelopes } from '../testing/example-envelope';
import { GatewayRelay, type GatewayRelayOptions, type RelayStateChange } from './gateway-client';

const TOKEN = 'gw-token-SECRET-component-99';

/** Short timings so no test waits more than ~100 ms at a time (technical-architecture 7.4). */
const FAST = { readyTimeoutMs: 80, pingIntervalMs: 40, heartbeatIntervalMs: 30, authRetryMs: 60 };
const FAST_BACKOFF = { initialMs: 10, maxMs: 40, random: () => 0.5 };

let gw: MockGateway;
const relays: GatewayRelay[] = [];

function relay(overrides: Partial<GatewayRelayOptions> = {}) {
  const r = new GatewayRelay({
    url: overrides.url ?? gw.url,
    token: TOKEN,
    mode: 'inject',
    bufferSize: 500,
    maxEventsPerSec: 1_000,
    timings: FAST,
    backoff: FAST_BACKOFF,
    ...overrides,
  });
  relays.push(r);
  const states: RelayStateChange[] = [];
  r.on('state', (s) => states.push(s));
  return { r, states };
}

const until = (pred: () => boolean, what: string, ms = 3_000) => gw.waitFor(pred, ms, what);

beforeEach(async () => {
  gw = new MockGateway({ token: TOKEN });
  await gw.start();
});
afterEach(async () => {
  for (const r of relays.splice(0)) await r.stop();
  await gw.close();
});

describe('GatewayRelay against the mock gateway: handshake (BL-007)', () => {
  it('sends the bearer header and no ?userId=, and nothing before connection.ready', async () => {
    gw.withholdReady = true;
    const { r } = relay();
    r.start();
    r.enqueue(exampleEnvelope());
    await until(() => gw.connections === 1, 'a connection');
    expect(gw.upgrades[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(gw.upgrades[0]?.url).toBe('/ws/v1');
    await new Promise((res) => setTimeout(res, 40));
    expect(gw.received).toEqual([]);
    expect(r.state).toBe('connecting');
  });

  it('becomes ready and delivers an inject frame', async () => {
    const { r } = relay();
    const event = exampleEnvelope();
    r.start();
    r.enqueue(event);
    await until(() => gw.dataFrames().length === 1, 'one frame');
    expect(r.state).toBe('ready');
    expect(gw.dataFrames()[0]).toMatchObject({ type: 'event.inject.v2', payload: { event }, metadata: { id: event.correlationId } });
  });

  it('inject mode without event:inject: one fatal with exit code 1 and no further connection', async () => {
    gw.permissions = [];
    const { r, states } = relay();
    const fatal: unknown[] = [];
    r.on('fatal', (f) => fatal.push(f));
    r.start();
    await until(() => r.state === 'fatal', 'fatal');
    expect(fatal).toEqual([{ exitCode: 1, reason: 'token lacks the event:inject permission' }]);
    await new Promise((res) => setTimeout(res, 100));
    expect(gw.connections).toBe(1);
    expect(states.map((s) => s.to)).toEqual(['connecting', 'fatal']);
  });

  it('frame mode works with no special permission', async () => {
    gw.permissions = [];
    const { r } = relay({ mode: 'frame' });
    r.start();
    r.enqueue(exampleEnvelope());
    await until(() => gw.dataFrames().length === 1, 'one frame');
    expect(gw.dataFrames()[0]).toMatchObject({ type: 'external.sc.actor.dead.v1', payload: { playerId: 'player-1' } });
  });

  it('a gateway that never sends connection.ready is abandoned after the ready timeout and retried', async () => {
    gw.withholdReady = true;
    const { r, states } = relay();
    r.start();
    await until(() => gw.connections >= 2, 'a second connection');
    expect(states.find((s) => s.to === 'waiting_for_gateway')?.reason).toBe('no connection.ready within the ready timeout');
  });
});

describe('GatewayRelay against the mock gateway: delivery (BL-008)', () => {
  it('events queued while disconnected arrive after reconnect, in order, each once', async () => {
    const { r } = relay();
    const events = exampleEnvelopes(20);
    r.start();
    r.enqueue(events[0]!);
    await until(() => gw.receivedIds().length === 1, 'the first event');
    gw.dropAll();
    await until(() => r.state !== 'ready', 'the relay to notice the drop');
    events.slice(1).forEach((e) => r.enqueue(e));
    await until(() => gw.receivedIds().length === 20, 'all 20 events');
    expect(gw.receivedIds()).toEqual(events.map((e) => e.correlationId));
    expect(gw.connections).toBeGreaterThanOrEqual(2);
  });

  it('paces a burst at maxEventsPerSec', async () => {
    const { r } = relay({ maxEventsPerSec: 100 });
    const started = Date.now();
    r.start();
    exampleEnvelopes(10).forEach((e) => r.enqueue(e));
    await until(() => gw.receivedIds().length === 10, '10 events');
    // 10 events at 100/s: the last leaves no earlier than ~90 ms after the first.
    expect(Date.now() - started).toBeGreaterThanOrEqual(85);
  });
});

describe('GatewayRelay against the mock gateway: liveness (BL-009)', () => {
  it('sends heartbeats on schedule while ready', async () => {
    const { r } = relay();
    r.start();
    await until(() => gw.received.filter((f) => f.frame?.type === 'heartbeat').length >= 2, 'two heartbeats');
    expect(r.state).toBe('ready');
  });

  it('detects a gateway that stops answering pings and reconnects', async () => {
    const { r, states } = relay();
    r.start();
    await until(() => r.state === 'ready', 'ready');
    gw.answerPings(false);
    await until(() => states.some((s) => s.reason === 'no pong: dead socket'), 'dead-socket detection');
    gw.answerPings(true);
    await until(() => gw.connections >= 2 && r.state === 'ready', 'ready on a new connection');
  });
});

describe('GatewayRelay against the mock gateway: inbound frames (BL-010)', () => {
  it('reports chat.error for a sent id with that id and does not resend it', async () => {
    const { r } = relay();
    const events = exampleEnvelopes(3);
    const errors: unknown[] = [];
    r.on('gatewayError', (e) => errors.push(e));
    gw.failId(events[1]!.correlationId, 'Invalid message frame: bad payload');
    r.start();
    events.forEach((e) => r.enqueue(e));
    await until(() => errors.length === 1, 'the chat.error');
    await new Promise((res) => setTimeout(res, 50));
    expect(errors).toEqual([
      { id: events[1]!.correlationId, type: 'external.sc.actor.dead.v1', message: 'Invalid message frame: bad payload', matched: true },
    ]);
    expect(gw.receivedIds()).toEqual(events.map((e) => e.correlationId));
  });

  it('ignores unknown inbound frames and stays ready', async () => {
    const { r } = relay();
    const inbound: unknown[] = [];
    r.on('inbound', (e) => inbound.push(e));
    r.start();
    await until(() => r.state === 'ready', 'ready');
    gw.sendRaw({ type: 'chat.message', payload: { text: 'a reply routed back' } });
    gw.sendRaw('garbage');
    await until(() => inbound.length === 2, 'two inbound frames');
    expect(r.state).toBe('ready');
    r.enqueue(exampleEnvelope());
    await until(() => gw.receivedIds().length === 1, 'an event after the inbound frames');
  });
});

describe('GatewayRelay against the mock gateway: reconnect, 401 and repeated drops (BL-011)', () => {
  it('a wrong token gets 401 and is retried on the fixed interval until the gateway accepts it', async () => {
    gw.token = 'something-else';
    const { r, states } = relay();
    r.start();
    await until(() => gw.upgrades.length >= 3, 'three rejected upgrades');
    expect(states.filter((s) => s.to === 'auth_failed').every((s) => s.waitMs === FAST.authRetryMs)).toBe(true);
    expect(gw.connections).toBe(0);
    gw.token = TOKEN;
    await until(() => r.state === 'ready', 'ready once the token is accepted');
  });

  it('a gateway that is down is retried with backoff until it comes up', async () => {
    const port = gw.port;
    await gw.close();
    const { r, states } = relay({ url: `ws://127.0.0.1:${port}/ws/v1` });
    r.start();
    await new Promise((res) => setTimeout(res, 120));
    const waits = states.filter((s) => s.to === 'waiting_for_gateway').map((s) => s.waitMs);
    expect(waits.slice(0, 3)).toEqual([10, 20, 40]);
    expect(states.every((s) => s.reason !== 'token rejected (HTTP 401)')).toBe(true);
    gw = new MockGateway({ token: TOKEN });
    await gw.start(port); // the same port, so the relay's URL becomes reachable
    await until(() => r.state === 'ready', 'ready once the gateway is up');
  });

  it('50 forced drops never crash the relay; it ends ready and delivers everything queued', async () => {
    const { r } = relay();
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('uncaughtException', onUnhandled);
    process.on('unhandledRejection', onUnhandled);
    try {
      r.start();
      const events = exampleEnvelopes(50);
      for (let i = 0; i < 50; i += 1) {
        await until(() => gw.connections === i + 1 && r.state === 'ready', `ready on connection ${i + 1}`);
        r.enqueue(events[i]!);
        gw.dropAll();
      }
      await until(() => r.state === 'ready', 'ready after the last drop');
      await until(() => r.queued === 0, 'the queue to drain');
      expect(unhandled).toEqual([]);
      expect(gw.connections).toBeGreaterThanOrEqual(50);
      // At most once across a drop (technical-architecture 5.3): nothing arrives twice, order is kept.
      const ids = gw.receivedIds();
      expect(new Set(ids).size).toBe(ids.length);
      const order = events.map((e) => e.correlationId).filter((id) => ids.includes(id));
      expect(ids).toEqual(order);
    } finally {
      process.off('uncaughtException', onUnhandled);
      process.off('unhandledRejection', onUnhandled);
    }
  }, 20_000);
});
