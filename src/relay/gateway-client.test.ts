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
