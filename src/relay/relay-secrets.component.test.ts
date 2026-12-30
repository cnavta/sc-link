import { createLogger } from '../logging/logger';
import { emptyCounters } from '../logging/status-line';
import { CaptureStream } from '../testing/capture-stream';
import { exampleEnvelopes } from '../testing/example-envelope';
import { MockGateway } from '../testing/mock-gateway';
import { GatewayRelay, type RelayStateChange } from './gateway-client';
import { attachRelayLogging } from './relay-log';

// technical-architecture 7.3 over real sockets: 401, refused, ready timeout, chat.error, dead socket and a
// missing permission. The token never reaches the captured log output.
const TOKEN = 'tok-SECRET-relay-component-77e2';
const PASS = 'pp-SECRET-relay-component-1b4f';

it('no gateway error path exposes the token', async () => {
  const gw = new MockGateway({ token: 'not-the-token' });
  await gw.start();
  const out = new CaptureStream();
  const logger = createLogger({ level: 'debug', secrets: [PASS, TOKEN], destination: out });
  const relay = new GatewayRelay({
    url: gw.url,
    token: TOKEN,
    mode: 'inject',
    bufferSize: 100,
    maxEventsPerSec: 1_000,
    timings: { readyTimeoutMs: 40, pingIntervalMs: 30, heartbeatIntervalMs: 20, authRetryMs: 20 },
    backoff: { initialMs: 5, maxMs: 20 },
  });
  attachRelayLogging(relay, logger, emptyCounters());
  const seen: RelayStateChange[] = [];
  relay.on('state', (s) => seen.push(s));
  const reasons = () => seen.map((s) => s.reason ?? '');
  try {
    relay.start();
    await gw.waitFor(() => seen.some((s) => s.to === 'auth_failed'), 3_000, '401');
    gw.token = TOKEN;
    gw.withholdReady = true;
    await gw.waitFor(() => reasons().includes('no connection.ready within the ready timeout'), 3_000, 'ready timeout');
    gw.withholdReady = false;
    await gw.waitFor(() => relay.state === 'ready', 3_000, 'ready');
    const events = exampleEnvelopes(3);
    gw.failId(events[0]!.correlationId, `bad frame from Bearer ${TOKEN}`);
    events.forEach((e) => relay.enqueue(e));
    await gw.waitFor(() => gw.receivedIds().length === 3, 3_000, 'three events');
    gw.answerPings(false);
    await gw.waitFor(() => reasons().includes('no pong: dead socket'), 3_000, 'dead socket');
    gw.answerPings(true);
    gw.permissions = [];
    await gw.waitFor(() => relay.state === 'fatal', 3_000, 'fatal');
  } finally {
    await relay.stop();
    await gw.close();
  }
  expect(out.text).toContain('gateway rejected event');
  expect(out.text).not.toContain(TOKEN);
  expect(out.text).not.toContain(PASS);
});
