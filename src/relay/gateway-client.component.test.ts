import { MockGateway } from '../testing/mock-gateway';
import { exampleEnvelope } from '../testing/example-envelope';
import { GatewayRelay, type GatewayRelayOptions, type RelayStateChange } from './gateway-client';

const TOKEN = 'gw-token-SECRET-component-99';

/** Short timings so no test waits more than ~100 ms at a time (technical-architecture 7.4). */
const FAST = { readyTimeoutMs: 80, pingIntervalMs: 40, heartbeatIntervalMs: 30, authRetryMs: 60 };
const FAST_BACKOFF = { initialMs: 10, maxMs: 40, random: () => 0.5 };

let gw: MockGateway;
const relays: GatewayRelay[] = [];

function relay(overrides: Partial<GatewayRelayOptions> = {}) {
  const r = new GatewayRelay({
    url: gw.url,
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
