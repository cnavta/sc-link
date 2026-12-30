import { createLogger } from '../logging/logger';
import { emptyCounters } from '../logging/status-line';
import { CaptureStream } from '../testing/capture-stream';
import { exampleEnvelope, exampleEnvelopes } from '../testing/example-envelope';
import { fakeSocketFactory } from '../testing/fake-gateway-socket';
import { GatewayRelay, type GatewayRelayOptions } from './gateway-client';
import { attachRelayLogging } from './relay-log';

const TOKEN = 'gw-token-SECRET-log-31';

function setup(level: 'info' | 'debug' = 'info', overrides: Partial<GatewayRelayOptions> = {}) {
  const fake = fakeSocketFactory();
  const out = new CaptureStream();
  const logger = createLogger({ level, secrets: [TOKEN], destination: out });
  const counters = emptyCounters();
  const relay = new GatewayRelay({
    url: 'ws://127.0.0.1:3000/ws/v1',
    token: TOKEN,
    mode: 'inject',
    bufferSize: 500,
    maxEventsPerSec: 1_000,
    socketFactory: fake.factory,
    backoff: { random: () => 0.5 },
    ...overrides,
  });
  attachRelayLogging(relay, logger, counters);
  const msgs = () => out.records().map((r) => `${r.level}:${String(r.msg).split(':')[0]}`);
  return { relay, fake, out, counters, msgs };
}

const LEVEL = { debug: 20, info: 30, warn: 40, error: 50 };

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('relay logging and counters (BL-012)', () => {
  it('logs connecting, ready and each relayed event at info, with type and correlationId only', () => {
    const { relay, fake, out, counters } = setup();
    relay.start();
    fake.last().open();
    fake.last().ready();
    const event = exampleEnvelope();
    relay.enqueue(event);
    const recs = out.records();
    expect(recs.map((r) => String(r.msg).split(':')[0])).toEqual(['gateway state connecting', 'gateway state ready', 'event relayed']);
    expect(recs[2]).toMatchObject({ level: LEVEL.info, event: { type: 'external.sc.actor.dead.v1', correlationId: event.correlationId } });
    expect(Object.keys(recs[2]!.event as object).sort()).toEqual(['correlationId', 'type']);
    expect(counters.relayed).toBe(1);
    void relay.stop();
  });

  it('logs an outage once, not once per retry attempt', () => {
    const { relay, fake, out } = setup();
    relay.start();
    for (const wait of [1_000, 2_000, 4_000, 8_000]) {
      fake.last().fail();
      jest.advanceTimersByTime(wait);
    }
    const waiting = out.records().filter((r) => String(r.msg).startsWith('gateway state waiting_for_gateway'));
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ level: LEVEL.info, gateway: { retryInMs: 1_000, reason: 'connection failed: ECONNREFUSED' } });
    void relay.stop();
  });

  it('logs a 401 at error once, naming BITBRAT_API_TOKEN and the 60 s retry', () => {
    const { relay, fake, out } = setup();
    relay.start();
    for (let i = 0; i < 3; i += 1) {
      fake.last().rejectUpgrade(401);
      jest.advanceTimersByTime(60_000);
    }
    const auth = out.records().filter((r) => String(r.msg).startsWith('gateway state auth_failed'));
    expect(auth).toHaveLength(1);
    expect(auth[0]).toMatchObject({ level: LEVEL.error });
    expect(String(auth[0]!.msg)).toMatch(/BITBRAT_API_TOKEN.*60 s/);
    void relay.stop();
  });

  it('logs a missing event:inject permission at error with exit code 1 and the fix', () => {
    const { relay, fake, out } = setup();
    relay.start();
    fake.last().open();
    fake.last().ready([]);
    const fatal = out.records().filter((r) => String(r.msg).startsWith('gateway state fatal'));
    expect(fatal).toHaveLength(1);
    expect(fatal[0]).toMatchObject({ level: LEVEL.error, gateway: { exitCode: 1 } });
    expect(String(fatal[0]!.msg)).toMatch(/event:inject.*SC_LINK_GATEWAY_MODE=frame/);
  });

  it('counts buffer drops and warns once per outage, then at debug', () => {
    const { relay, fake, out, counters } = setup('debug', { bufferSize: 2 });
    relay.start();
    exampleEnvelopes(5).forEach((e) => relay.enqueue(e));
    expect(counters.droppedByBuffer).toBe(3);
    const drops = out.records().filter((r) => String(r.msg).includes('buffer full') || String(r.msg).includes('dropped'));
    expect(drops.map((r) => r.level)).toEqual([LEVEL.warn, LEVEL.debug, LEVEL.debug]);
    fake.last().open();
    fake.last().ready();
    fake.last().drop();
    exampleEnvelopes(3).forEach((e) => relay.enqueue(e));
    const warns = out.records().filter((r) => r.level === LEVEL.warn && String(r.msg).includes('buffer full'));
    expect(warns).toHaveLength(2);
    void relay.stop();
  });

  it('counts gateway errors: matched at error with the id, unmatched at warn', () => {
    const { relay, fake, out, counters } = setup();
    relay.start();
    fake.last().open();
    fake.last().ready();
    const event = exampleEnvelope();
    relay.enqueue(event);
    fake.last().message({ type: 'chat.error', payload: { message: 'bad' }, metadata: { id: event.correlationId } });
    fake.last().message({ type: 'chat.error', payload: { message: 'other' }, metadata: {} });
    expect(counters.gatewayErrors).toBe(2);
    const errs = out.records().filter((r) => String(r.msg).startsWith('gateway'));
    expect(errs.find((r) => r.msg === 'gateway rejected event (not retried)')).toMatchObject({
      level: LEVEL.error,
      event: { correlationId: event.correlationId, type: 'external.sc.actor.dead.v1' },
      gateway: { message: 'bad' },
    });
    expect(errs.find((r) => r.msg === 'gateway error not matching a sent event')).toMatchObject({ level: LEVEL.warn });
    void relay.stop();
  });

  it('logs inbound frames and connection.ready at debug only', () => {
    const info = setup('info');
    info.relay.start();
    info.fake.last().open();
    info.fake.last().ready();
    info.fake.last().message({ type: 'chat.message' });
    expect(info.out.records().some((r) => String(r.msg).includes('ignored'))).toBe(false);
    void info.relay.stop();

    const debug = setup('debug');
    debug.relay.start();
    debug.fake.last().open();
    debug.fake.last().ready();
    debug.fake.last().message({ type: 'chat.message' });
    expect(debug.out.records().find((r) => r.msg === 'gateway frame ignored')).toMatchObject({
      level: LEVEL.debug,
      gateway: { inbound: 'chat.message', parsed: true },
    });
    expect(debug.out.records().some((r) => r.msg === 'gateway connection.ready')).toBe(true);
    void debug.relay.stop();
  });

  it('logs a lost send at warn and does not count it as relayed', () => {
    const { relay, fake, out, counters } = setup();
    relay.start();
    fake.last().open();
    fake.last().ready();
    fake.last().sendError = Object.assign(new Error('x'), { code: 'EPIPE' });
    relay.enqueue(exampleEnvelope());
    expect(counters.relayed).toBe(0);
    expect(out.records().find((r) => String(r.msg).startsWith('event lost'))).toMatchObject({ level: LEVEL.warn, error: 'EPIPE' });
    void relay.stop();
  });

  it('exposes the current state for the status line', () => {
    const { relay, fake } = setup();
    expect(relay.state).toBeNull();
    relay.start();
    expect(relay.state).toBe('connecting');
    fake.last().open();
    fake.last().ready();
    expect(relay.state).toBe('ready');
    void relay.stop();
  });
});
