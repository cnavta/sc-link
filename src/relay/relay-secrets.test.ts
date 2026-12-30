import { createLogger } from '../logging/logger';
import { emptyCounters } from '../logging/status-line';
import { CaptureStream } from '../testing/capture-stream';
import { exampleEnvelope } from '../testing/example-envelope';
import { fakeSocketFactory } from '../testing/fake-gateway-socket';
import { GatewayRelay } from './gateway-client';
import { attachRelayLogging } from './relay-log';

// technical-architecture 7.3: the gateway token never appears in a log line or an error from the relay paths.
const TOKEN = 'tok-SECRET-relay-unit-5a90';
const PASS = 'pp-SECRET-relay-unit-c3d1';

describe('relay paths never expose the token (unit)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function setup() {
    const fake = fakeSocketFactory();
    const out = new CaptureStream();
    const logger = createLogger({ level: 'debug', secrets: [PASS, TOKEN], destination: out });
    const relay = new GatewayRelay({
      url: 'ws://127.0.0.1:3000/ws/v1',
      token: TOKEN,
      mode: 'inject',
      bufferSize: 2,
      maxEventsPerSec: 1_000,
      socketFactory: fake.factory,
      backoff: { random: () => 0.5 },
    });
    attachRelayLogging(relay, logger, emptyCounters());
    const emitted: unknown[] = [];
    for (const name of ['state', 'ready', 'sent', 'sendFailed', 'dropped', 'gatewayError', 'inbound', 'fatal'] as const) {
      relay.on(name, (e: unknown) => emitted.push(e));
    }
    return { relay, fake, out, emitted };
  }

  it('every state path at debug level, including errors whose text carries the Authorization header', async () => {
    const { relay, fake, out, emitted } = setup();
    relay.start();
    // A transport error that (hypothetically) echoes the request header: only its code/name is used.
    fake.last().emit('error', new Error(`socket hang up; Authorization: Bearer ${TOKEN}`));
    fake.last().emit('close', 1006);
    jest.advanceTimersByTime(1_000);
    fake.last().rejectUpgrade(401);
    jest.advanceTimersByTime(60_000);
    fake.last().fail();
    jest.advanceTimersByTime(2_000);
    fake.last().open();
    jest.advanceTimersByTime(10_000); // ready timeout
    jest.advanceTimersByTime(4_000);
    fake.last().open();
    fake.last().ready();
    [1, 2, 3, 4].forEach((n) => relay.enqueue(exampleEnvelope({ sequence: n })));
    fake.last().message({ type: 'chat.error', payload: { message: `rejected Bearer ${TOKEN}` }, metadata: { id: 'x' } });
    fake.last().message(`garbage ${TOKEN}`);
    fake.last().sendError = new Error(`EPIPE writing Bearer ${TOKEN}`);
    relay.enqueue(exampleEnvelope({ sequence: 9 }));
    jest.advanceTimersByTime(30_000); // dead socket
    jest.advanceTimersByTime(8_000);
    fake.last().open();
    fake.last().ready([]); // fatal
    await relay.stop();

    const states = out.records().map((r) => (r.gateway as { state?: string } | undefined)?.state);
    expect(states).toEqual(expect.arrayContaining(['connecting', 'waiting_for_gateway', 'auth_failed', 'ready', 'fatal']));
    expect(out.text.length).toBeGreaterThan(0);
    expect(out.text).not.toContain(TOKEN);
    expect(out.text).not.toContain(PASS);
    // Events the relay emits carry no token except where the gateway itself echoed it in a chat.error message,
    // which reaches users only through the scrubbing logger.
    const leaked = emitted.filter((e) => JSON.stringify(e).includes(TOKEN));
    expect(leaked).toEqual([expect.objectContaining({ id: 'x', matched: false })]);
  });

  it('the logger scrubs a token inside an error message or stack', () => {
    const out = new CaptureStream();
    const logger = createLogger({ level: 'debug', secrets: [TOKEN], destination: out });
    logger.error({ err: new Error(`Unexpected server response for Bearer ${TOKEN}`) }, 'ws failure');
    expect(out.text).toContain('ws failure');
    expect(out.text).not.toContain(TOKEN);
  });
});
