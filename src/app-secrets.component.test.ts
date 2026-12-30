import { EventEmitter } from 'node:events';
import path from 'node:path';
import { status } from '@grpc/grpc-js';
import { startApp, type AppDeps } from './app';
import { CaptureStream } from './testing/capture-stream';
import { FakeTelemetryTransport } from './testing/fake-telemetry-transport';
import { loadFixture, withSequence } from './testing/fixtures';
import { MockGateway } from './testing/mock-gateway';

// technical-architecture 7.3 "never log secrets" across the wired pipeline (sprint-6-53fdd0 BL-006): startup, a
// telemetry auth failure, gateway 401, ready timeout, relayed events, a gateway error echoing the token, status
// lines, the permission fatal and the final status line. Neither secret reaches any log line or error output.
const PASSPHRASE = 'pp-SECRET-app-secrets-5c1d';
const TOKEN = 'tok-SECRET-app-secrets-9e0a';
const WHITELIST = path.resolve(__dirname, '..', 'config', 'whitelist.yaml');

it('no app log line or error carries the passphrase or the token', async () => {
  const gw = new MockGateway({ token: 'not-the-token' });
  await gw.start();
  const out = new CaptureStream();
  const errors: string[] = [];
  const transport = new FakeTelemetryTransport();
  const signals = new EventEmitter();
  const deps: AppDeps = {
    env: {
      SC_TELEMETRY_PASSPHRASE: PASSPHRASE,
      BITBRAT_GATEWAY_URL: gw.url,
      BITBRAT_API_TOKEN: TOKEN,
      SC_LINK_PLAYER_ID: 'player-1',
      SC_LINK_WHITELIST: WHITELIST,
      LOG_LEVEL: 'debug',
    },
    cwd: '/nonexistent-cwd',
    envFile: null,
    signals: signals as unknown as AppDeps['signals'],
    exit: () => undefined,
    writeError: (t) => errors.push(t),
    logDestination: out,
    telemetryTransport: () => transport.factory,
    relayTimings: { readyTimeoutMs: 40, pingIntervalMs: 1_000, heartbeatIntervalMs: 20, authRetryMs: 20 },
    statusIntervalMs: 25,
  };
  const app = startApp(deps);
  const relayState = () => app.relay?.state;
  try {
    // Gateway: 401 for the wrong token, then a ready timeout, then ready.
    await gw.waitFor(() => out.text.includes('gateway state auth_failed'), 3_000, '401');
    gw.token = TOKEN;
    gw.withholdReady = true;
    await gw.waitFor(() => out.text.includes('no connection.ready within the ready timeout'), 3_000, 'ready timeout');
    gw.withholdReady = false;
    await gw.waitFor(() => relayState() === 'ready', 3_000, 'ready');
    // Events, one of them rejected with an error message that echoes the token.
    const first = withSequence(loadFixture('event-actor-dead'), 1);
    const telemetryCall = transport.last;
    telemetryCall.cb.onFrame(first);
    await gw.waitFor(() => gw.receivedIds().length === 1, 3_000, 'first event');
    gw.failId(gw.receivedIds()[0]!, `bad frame from Bearer ${TOKEN} / ${PASSPHRASE}`);
    gw.sendRaw({ type: 'chat.error', payload: { message: `Bearer ${TOKEN}` }, metadata: { id: gw.receivedIds()[0] } });
    telemetryCall.cb.onFrame(withSequence(loadFixture('event-actor-spawn'), 2));
    await gw.waitFor(() => gw.receivedIds().length === 2, 3_000, 'second event');
    await gw.waitFor(() => out.text.includes('gateway rejected event'), 3_000, 'gateway error logged');
    await gw.waitFor(() => out.records().some((r) => String(r.msg).startsWith('status ')), 3_000, 'status line');
    // Telemetry: the game rejects the passphrase (the player regenerated it).
    telemetryCall.cb.onStatus(status.UNAUTHENTICATED);
    await gw.waitFor(() => out.text.includes('telemetry state auth_failed'), 3_000, 'telemetry auth_failed');
    // The token loses event:inject: fatal, exit 1, final status line.
    gw.permissions = [];
    gw.dropAll();
    await expect(app.stopped).resolves.toBe(1);
  } finally {
    signals.emit('SIGTERM'); // no-op once stopped; ends the app if an assertion failed midway
    await app.stopped;
    await gw.close();
  }
  expect(out.text).toContain('telemetry state auth_failed');
  expect(out.text).toContain('gateway state fatal');
  expect(out.records().filter((r) => String(r.msg).startsWith('final status '))).toHaveLength(1);
  expect(out.text).not.toContain(TOKEN);
  expect(out.text).not.toContain(PASSPHRASE);
  expect(errors.join('')).not.toContain(TOKEN);
  expect(errors.join('')).not.toContain(PASSPHRASE);
}, 15_000); // the reconnect after the final drop waits the default 1 s backoff
